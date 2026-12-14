import Feature from 'ol/Feature';
import GeoJSON from 'ol/format/GeoJSON';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import { intersects } from 'ol/extent';
import { Circle as CircleStyle, Fill, Stroke, Style } from 'ol/style';
import type { MapQueryCandidate } from '../utils/wfs-field-query-draft';

const normalStyle = new Style({
  stroke: new Stroke({color: '#057f28', width: 4}),
  fill: new Fill({color: 'rgba(24, 150, 65, .24)'}),
  image: new CircleStyle({radius: 8, fill: new Fill({color: '#057f28'}), stroke: new Stroke({color: '#fff', width: 2})})
});
const activeStyle = new Style({
  stroke: new Stroke({color: '#ff7f27', width: 6}),
  fill: new Fill({color: 'rgba(255, 127, 39, .38)'}),
  image: new CircleStyle({radius: 10, fill: new Fill({color: '#ff7f27'}), stroke: new Stroke({color: '#fff', width: 2})})
});

export interface MapPickerRequest {
  bindingId: string;
  candidates: readonly MapQueryCandidate[];
  manual: boolean;
  choose(index: number): void;
  pickEditableFeature?(pixel: number[]): any;
  selectEditableFeature?(feature: any): boolean | Promise<boolean>;
  cancel(): void;
}

/** Isolated OpenLayers overlay; never attaches features to SITNA's editable WFS layer. */
export function showWfsMapCandidates(
  sitnaMap: any,
  request: MapPickerRequest,
  isCurrent: () => boolean,
  interactions: readonly any[] = []
): () => void {
  const map = sitnaMap?.wrap?.map;
  if (!map || !isCurrent()) {
    request.cancel();
    return () => undefined;
  }
  const format = new GeoJSON();
  const features = request.candidates.map((candidate, index) => {
    const feature = format.readFeature({type: 'Feature', geometry: candidate.geometry, properties: {}},
      {dataProjection: sitnaMap.getCRS?.() ?? sitnaMap.getCrs?.() ?? sitnaMap.crs,
        featureProjection: sitnaMap.getCRS?.() ?? sitnaMap.getCrs?.() ?? sitnaMap.crs}) as Feature;
    feature.setId(index);
    feature.set('pickIndex', index);
    feature.setStyle(normalStyle);
    return feature;
  });
  const source = new VectorSource({features});
  const layer = new VectorLayer({source, style: normalStyle});
  layer.set('sitmunWfsQuerySelection', true);
  layer.setZIndex(10000);
  const host = sitnaMap.div instanceof HTMLElement ? sitnaMap.div : document.getElementById(sitnaMap.div);
  const label = document.createElement('div');
  label.className = 'sitmun-wfs-query-map-label';
  label.setAttribute('role', 'status');
  label.setAttribute('aria-live', 'polite');
  Object.assign(label.style, {
    position: 'absolute', zIndex: '10001', left: '12px', top: '12px', padding: '8px 12px',
    color: '#222', background: '#fff', border: '2px solid #ff7f27', borderRadius: '4px',
    pointerEvents: 'none', maxWidth: 'min(28rem, 80%)'
  });
  host?.appendChild(label);

  const originals = [...new Set(interactions)].map((interaction: any) => [interaction, interaction.getActive?.() !== false] as const);
  originals.forEach(([interaction]) => interaction.setActive?.(false));

  let highlighted = -1;
  let touchCandidate = -1;
  let lastHits: number[] = [];
  let switchingFeature = false;
  const candidatesAt = (pixel: number[]) => {
    const hits = map.getFeaturesAtPixel?.(pixel, {layerFilter: (candidate: any) => candidate === layer, hitTolerance: 8}) ?? [];
    return [...new Set(hits)].map((feature: any) => Number(feature.get('pickIndex'))).filter(Number.isInteger).reverse();
  };
  const highlight = (index: number) => {
    if (!isCurrent() || index < 0 || !request.candidates[index]) return;
    highlighted = index;
    features.forEach((feature, featureIndex) => feature.setStyle(featureIndex === index ? activeStyle : normalStyle));
    label.textContent = request.candidates[index].label;
    label.style.display = 'block';
  };
  const pointerMove = (event: any) => {
    if (!event.dragging) {
      const hits = candidatesAt(event.pixel);
      if (hits.length) {
        lastHits = hits;
        highlight(hits[0]);
      }
      else if (highlighted >= 0) {
        lastHits = [];
        highlighted = -1;
        features.forEach((feature) => feature.setStyle(normalStyle));
        label.textContent = '';
      }
    }
  };
  const click = (event: any) => {
    if (!isCurrent()) return;
    // Choosing can synchronously restore the native Select interaction. Keep
    // this same click from reaching it after the map listeners have finished.
    event.stopPropagation();
    if (switchingFeature) return;
    const hits = candidatesAt(event.pixel);
    if (hits.length) {
      lastHits = hits;
      const index = hits.includes(highlighted) ? highlighted : hits[0];
      highlight(index);
      const touch = event.originalEvent?.pointerType === 'touch';
      if (touch && touchCandidate !== index) {
        touchCandidate = index;
        return;
      }
      request.choose(index);
      return;
    }

    const feature = request.pickEditableFeature?.(event.pixel);
    if (!feature || !request.selectEditableFeature) return;
    switchingFeature = true;
    void Promise.resolve(request.selectEditableFeature(feature))
      .then((selected) => {
        if (!selected) switchingFeature = false;
      })
      .catch(() => { switchingFeature = false; });
  };
  const keydown = (event: KeyboardEvent) => {
    if (!isCurrent()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      request.cancel();
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown' ||
               event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      const options = lastHits.length ? lastHits : features.map((_feature, index) => index);
      const position = options.indexOf(highlighted);
      highlight(options[(position + direction + options.length) % options.length]);
    } else if (event.key === 'Enter' && highlighted >= 0) {
      event.preventDefault();
      request.choose(highlighted);
    }
  };

  map.addLayer(layer);
  map.on('pointermove', pointerMove);
  map.on('singleclick', click);
  const target = map.getTargetElement?.();
  const previousTabIndex = target?.getAttribute('tabindex');
  if (target && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '0');
  target?.addEventListener('keydown', keydown);
  target?.focus?.({preventScroll: true});
  const view = map.getView?.();
  const extent = source.getExtent();
  const size = map.getSize?.();
  const viewExtent = view && size ? view.calculateExtent(size) : undefined;
  const visible = viewExtent && features.some((feature) => {
    const geometryExtent = feature.getGeometry()?.getExtent?.();
    return geometryExtent && intersects(geometryExtent, viewExtent);
  });
  if (!visible && view && size) {
    const pointsOnly = features.every((feature) => feature.getGeometry()?.getType() === 'Point' ||
      feature.getGeometry()?.getType() === 'MultiPoint');
    view.fit(extent, {size, padding: [48, 48, 48, 48], maxZoom: pointsOnly ? 16 : 18, duration: 0});
  }
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    map.un?.('pointermove', pointerMove);
    map.un?.('singleclick', click);
    target?.removeEventListener('keydown', keydown);
    if (target && previousTabIndex === null) target.removeAttribute('tabindex');
    map.removeLayer(layer);
    label.remove();
    if (isCurrent()) originals.forEach(([interaction, active]) => interaction.setActive?.(active));
  };
}
