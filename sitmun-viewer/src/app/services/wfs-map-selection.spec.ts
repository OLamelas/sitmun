import { showWfsMapCandidates } from './wfs-map-selection';
import type { MapPickerRequest } from './wfs-map-selection';

describe('isolated WFS query map selection', () => {
  function fixture() {
    let active = true;
    let sessionCurrent = true;
    const interaction = {getActive: () => active, setActive: (value: boolean) => { active = value; }};
    const listeners = new Map<string, (event: any) => void>();
    let layer: any;
    const host = document.createElement('div');
    const map = {
      addLayer: jest.fn((value: any) => { layer = value; }),
      removeLayer: jest.fn(),
      on: jest.fn((name: string, listener: (event: any) => void) => listeners.set(name, listener)),
      un: jest.fn((name: string) => listeners.delete(name)),
      getFeaturesAtPixel: jest.fn(() => layer?.getSource().getFeatures() ?? []),
      getTargetElement: () => host
    };
    const selected: number[] = [];
    const request: MapPickerRequest = {
      bindingId: 'map-query',
      manual: false,
      candidates: [{label: 'Main Street', geometry: {type: 'Point', coordinates: [2, 41]},
        values: [{targetField: '{}street', value: 'C001'}]}],
      choose: (index) => selected.push(index),
      cancel: jest.fn()
    };
    const current = () => sessionCurrent;
    const invalidate = () => { sessionCurrent = false; };
    return {map, host, interaction, listeners, request, selected, current, invalidate, layer: () => layer};
  }

  it('highlights and chooses same feature, then removes overlay and restores valid native interaction', () => {
    const f = fixture();
    f.request.pickEditableFeature = jest.fn(() => ({id: 'editable'}));
    f.request.selectEditableFeature = jest.fn(() => Promise.resolve(true));
    const cleanup = showWfsMapCandidates({wrap: {map: f.map}, div: f.host, getCRS: () => 'EPSG:4326'},
      f.request, f.current, [f.interaction]);
    const feature = f.layer().getSource().getFeatures()[0];
    f.map.getFeaturesAtPixel.mockReturnValue([feature]);
    f.listeners.get('pointermove')!({pixel: [1, 1], dragging: false});
    expect(f.host.querySelector('[role="status"]')?.textContent).toBe('Main Street');
    const stopPropagation = jest.fn();
    f.listeners.get('singleclick')!({pixel: [1, 1], originalEvent: {pointerType: 'mouse'}, stopPropagation});
    expect(f.selected).toEqual([0]);
    expect(f.request.pickEditableFeature).not.toHaveBeenCalled();
    expect(stopPropagation).toHaveBeenCalled();
    cleanup();
    expect(f.map.removeLayer).toHaveBeenCalledWith(f.layer());
    expect(f.map.un).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(f.host.querySelector('[role="status"]')).toBeNull();
    expect(f.interaction.getActive()).toBe(true);
  });

  it('consumes clicks outside candidates while the picker is active', () => {
    const f = fixture();
    const cleanup = showWfsMapCandidates({wrap: {map: f.map}, div: f.host, getCRS: () => 'EPSG:4326'},
      f.request, f.current, [f.interaction]);
    f.map.getFeaturesAtPixel.mockReturnValue([]);
    const stopPropagation = jest.fn();
    f.listeners.get('singleclick')!({pixel: [1, 1], stopPropagation});
    expect(stopPropagation).toHaveBeenCalled();
    expect(f.selected).toEqual([]);
    expect(f.interaction.getActive()).toBe(false);
    cleanup();
  });

  it('selects editable feature only when click did not hit a query candidate', async () => {
    const f = fixture();
    const feature = {id: 'editable'};
    f.request.pickEditableFeature = jest.fn(() => feature);
    f.request.selectEditableFeature = jest.fn().mockResolvedValue(false);
    const cleanup = showWfsMapCandidates({wrap: {map: f.map}, div: f.host, getCRS: () => 'EPSG:4326'},
      f.request, f.current, [f.interaction]);
    f.map.getFeaturesAtPixel.mockReturnValue([]);
    const stopPropagation = jest.fn();
    f.listeners.get('singleclick')!({pixel: [2, 2], stopPropagation});
    await Promise.resolve();
    expect(f.request.pickEditableFeature).toHaveBeenCalledWith([2, 2]);
    expect(f.request.selectEditableFeature).toHaveBeenCalledWith(feature);
    expect(f.selected).toEqual([]);
    expect(stopPropagation).toHaveBeenCalled();
    cleanup();
  });

  it('stops the choosing click before restoring the native interaction', () => {
    const f = fixture();
    let stopped = false;
    let cleanup: () => void;
    f.request.choose = () => {
      expect(stopped).toBe(true);
      cleanup();
    };
    cleanup = showWfsMapCandidates({wrap: {map: f.map}, div: f.host, getCRS: () => 'EPSG:4326'},
      f.request, f.current, [f.interaction]);
    f.listeners.get('singleclick')!({
      pixel: [1, 1], stopPropagation: () => { stopped = true; }, originalEvent: {pointerType: 'mouse'}
    });
    expect(f.interaction.getActive()).toBe(true);
  });

  it('does not restore native interactions after the original session becomes invalid', () => {
    const f = fixture();
    const cleanup = showWfsMapCandidates({wrap: {map: f.map}, div: f.host, getCRS: () => 'EPSG:4326'},
      f.request, f.current, [f.interaction]);
    expect(f.interaction.getActive()).toBe(false);
    f.invalidate();
    cleanup();
    expect(f.interaction.getActive()).toBe(false);
    expect(f.map.removeLayer).toHaveBeenCalled();
  });

  it('does not change native interactions when the session is already invalid', () => {
    const f = fixture();
    f.invalidate();
    const cleanup = showWfsMapCandidates({wrap: {map: f.map}, div: f.host, getCRS: () => 'EPSG:4326'},
      f.request, f.current, [f.interaction]);
    cleanup();
    expect(f.interaction.getActive()).toBe(true);
    expect(f.request.cancel).toHaveBeenCalled();
    expect(f.map.addLayer).not.toHaveBeenCalled();
  });
});
