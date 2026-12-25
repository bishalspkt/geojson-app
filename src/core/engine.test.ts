import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as maplibregl from 'maplibre-gl';
import { resetLayerIdCounter, useLayersStore } from '@/state/layers-store';
import { useSettingsStore } from '@/state/settings-store';
import { NO_INSETS, useUiStore } from '@/state/ui-store';
import type { MapTheme } from '@/types';
import { buildBasemapStyle } from './basemap/style';
import { startMapEngine } from './engine';

/** A loaded map whose `setStyle` drops everything the app added, as a basemap swap does. */
function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, unknown>();
  const onStyleLoad = new Set<() => void>();
  const canvas = { style: {} };
  const map = {
    style: {},
    setMissingStyleImageResolver: () => {},
    setProjection: () => {},
    addSource: (id: string) => sources.set(id, { setData: () => {} }),
    getSource: (id: string) => sources.get(id),
    removeSource: (id: string) => sources.delete(id),
    addLayer: (spec: { id: string }) => layers.set(spec.id, spec),
    getLayer: (id: string) => layers.get(id),
    removeLayer: (id: string) => layers.delete(id),
    moveLayer: () => {},
    setFilter: () => {},
    setLayoutProperty: () => {},
    getPadding: () => NO_INSETS,
    getCanvas: () => canvas,
    on: () => {},
    once: (type: string, fn: () => void) => type === 'style.load' && onStyleLoad.add(fn),
    off: (_type: string, fn: () => void) => onStyleLoad.delete(fn),
    setStyle: vi.fn(() => {
      sources.clear();
      layers.clear();
      const fns = [...onStyleLoad];
      onStyleLoad.clear();
      for (const fn of fns) fn();
    }),
  };
  return { map: map as unknown as maplibregl.Map, setStyle: map.setStyle, sources };
}

const start = (map: maplibregl.Map, theme: MapTheme) =>
  startMapEngine(map, { theme, embedEnabled: false, contextMenu: false, clickOpensContextMenu: false });

describe('startMapEngine', () => {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    resetLayerIdCounter();
    useUiStore.setState({ focusRequest: null, viewInsets: NO_INSETS });
    useLayersStore.setState({ layers: [], selection: null, hiddenFeatureIds: new Set() });
    useLayersStore.getState().addLayer({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } });
  });
  afterEach(() => {
    stop?.();
    useSettingsStore.getState().setTheme('light');
  });

  it('switches the basemap when the theme changed while the map was loading', () => {
    useSettingsStore.getState().setTheme('dark'); // e.g. an opening story, after the map was created
    const { map, setStyle, sources } = fakeMap();
    stop = start(map, 'light');
    expect(setStyle).toHaveBeenCalledTimes(1);
    expect(setStyle).toHaveBeenCalledWith(buildBasemapStyle('dark'));
    expect([...sources.keys()]).toContain('gj:L1:point'); // put back on the new style
  });

  it('keeps the style the map was built with when the theme is still the same', () => {
    const { map, setStyle } = fakeMap();
    stop = start(map, 'light');
    expect(setStyle).not.toHaveBeenCalled();
    useSettingsStore.getState().setTheme('dark');
    expect(setStyle).toHaveBeenCalledTimes(1);
  });
});
