const SITNA_WFS_GEOMETRY_TYPES = new Set([
  'point',
  'multipoint',
  'polyline',
  'polygon',
  'multipolyline',
  'multipolygon'
]);

const GML32_GEOMETRY_KINDS = new Set([
  'Curve',
  'MultiCurve',
  'Surface',
  'MultiSurface'
]);

const FEATURES_ADD = 'featuresadd.tc';

export type WfsLayerGeometrySource = {
  geometryName?: string | null;
  geometryKind?: string | null;
  preferredGeometryType?: string | null;
};

/**
 * Options SITNA reads when a WFS layer is added.
 * `geometryName` is passed only to `ol.format.GeoJSON`. `outputFormat` is `GML32` for curve and surface kinds.
 * `geometryType` is a `SITNA.Consts.geom` id, passed only for an explicit override.
 */
export function wfsLayerGeometryOptions(layer: WfsLayerGeometrySource): {
  geometryName?: string;
  geometryType?: string;
  outputFormat?: string;
} {
  const options: {
    geometryName?: string;
    geometryType?: string;
    outputFormat?: string;
  } = {};
  const name = layer.geometryName?.trim();
  if (name) {
    options.geometryName = name;
  }
  const type = layer.preferredGeometryType?.trim();
  if (type && SITNA_WFS_GEOMETRY_TYPES.has(type)) {
    options.geometryType = type;
  }
  const kind = layer.geometryKind?.trim();
  if (kind && GML32_GEOMETRY_KINDS.has(kind)) {
    options.outputFormat = 'GML32';
  }
  return options;
}

type ChosenGeometryFeature = {
  get: (name: string) => unknown;
  getKeys?: () => string[];
  setGeometryName: (name: string) => void;
};

/** Without a chosen name, the first geometry property is drawn, as the admin and profile default (#138). */
export function applyChosenGeometryName(
  features: readonly ChosenGeometryFeature[],
  geometryName: string | null | undefined
): void {
  const name = geometryName?.trim();
  for (const feature of features) {
    const drawn = name
      ? name
      : feature.getKeys?.().find((key) => isOpenLayersGeometry(feature.get(key)));
    if (drawn && isOpenLayersGeometry(feature.get(drawn))) {
      feature.setGeometryName(drawn);
    }
  }
}

type ChosenGeometryMap = {
  on?: (type: string, listener: (event: unknown) => void) => void;
};

export function attachChosenGeometry(
  map: ChosenGeometryMap | null | undefined,
  layer: object | null | undefined,
  geometryName: string | null | undefined,
  eventName: string | null | undefined = FEATURES_ADD
): void {
  if (!layer || typeof map?.on !== 'function') {
    return;
  }
  map.on(eventName || FEATURES_ADD, (event) => {
    const record = event as { layer?: unknown; features?: unknown } | null;
    if (!record || record.layer !== layer) {
      return;
    }
    applyChosenGeometryName(openLayersFeatures(record.features), geometryName);
  });
}

function isOpenLayersGeometry(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { getType?: unknown }).getType === 'function'
  );
}

function openLayersFeatures(value: unknown): ChosenGeometryFeature[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const feature = openLayersFeature(item);
    return feature ? [feature] : [];
  });
}

function openLayersFeature(feature: unknown): ChosenGeometryFeature | null {
  if (!feature || typeof feature !== 'object') {
    return null;
  }
  const record = feature as {
    get?: unknown;
    setGeometryName?: unknown;
    wrap?: { feature?: unknown };
  };
  if (
    typeof record.get === 'function' &&
    typeof record.setGeometryName === 'function'
  ) {
    return record as ChosenGeometryFeature;
  }
  const wrapped = record.wrap?.feature;
  if (!wrapped || typeof wrapped !== 'object') {
    return null;
  }
  const inner = wrapped as { get?: unknown; setGeometryName?: unknown };
  return typeof inner.get === 'function' &&
    typeof inner.setGeometryName === 'function'
    ? (inner as ChosenGeometryFeature)
    : null;
}
