import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as maplibregl from 'maplibre-gl';
import { resetLayerIdCounter, useLayersStore } from '@/state/layers-store';
import { useSettingsStore } from '@/state/settings-store';
import { NO_INSETS, useUiStore } from '@/state/ui-store';
import type { MapTheme } from '@/types';
import { buildBasemapStyle } from './basemap/style';
import { startMapEngine } from './engine';
import { fakeMap } from './testing/fake-map';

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
    const { map, sources } = fakeMap();
    const setStyle = vi.spyOn(map, 'setStyle');
    stop = start(map, 'light');
    expect(setStyle).toHaveBeenCalledTimes(1);
    expect(setStyle).toHaveBeenCalledWith(buildBasemapStyle('dark'));
    expect([...sources.keys()]).toContain('gj:L1:point'); // put back on the new style
  });

  it('keeps the style the map was built with when the theme is still the same', () => {
    const { map } = fakeMap();
    const setStyle = vi.spyOn(map, 'setStyle');
    stop = start(map, 'light');
    expect(setStyle).not.toHaveBeenCalled();
    useSettingsStore.getState().setTheme('dark');
    expect(setStyle).toHaveBeenCalledTimes(1);
  });

  it('keeps the "my location" dot across a theme change, even after the camera went elsewhere', () => {
    const { map, sources, layers } = fakeMap();
    stop = start(map, 'light');
    const ui = useUiStore.getState();
    ui.requestFocus({ kind: 'location', longitude: 85.3, latitude: 27.7 });
    ui.requestFocus({ kind: 'location', longitude: 2.35, latitude: 48.86, showDot: false });
    useSettingsStore.getState().setTheme('dark');
    expect(sources.get('sys:locate')?.data).toMatchObject({ features: [{ geometry: { coordinates: [85.3, 27.7] } }] });
    expect([...layers.keys()].pop()).toBe('sys:locate-dot'); // above the data
  });
});
