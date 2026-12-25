import { beforeEach, describe, expect, it } from 'vitest';
import { resetLayerIdCounter, useLayersStore } from '@/state/layers-store';
import { useSettingsStore, DEFAULT_SETTINGS } from '@/state/settings-store';
import { useUiStore } from '@/state/ui-store';
import { useImageryStore } from '@/state/imagery-store';
import { useCompareStore } from '@/state/compare-store';
import { useTimeStore } from '@/state/time-store';
import { registerSourceProvider } from '@/extensions/sources/registry';
import { geojsonDataProvider } from '@/extensions/sources/builtin/geojson';
import { executeCommand, resetExecutorState, PRIMARY_LAYER_ID } from './executor';
import { isCommandName, COMMAND_NAMES } from './commands';

registerSourceProvider(geojsonDataProvider);

const FC = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [85.32, 27.71] }, properties: { name: 'KTM' } },
  ],
};

beforeEach(() => {
  resetLayerIdCounter();
  resetExecutorState();
  useLayersStore.setState({ layers: [], selection: null, hiddenFeatureIds: new Set() });
  useSettingsStore.setState({ ...DEFAULT_SETTINGS });
  useUiStore.setState({ focusRequest: null });
});

describe('command schema', () => {
  it('isCommandName accepts every declared command and rejects others', () => {
    for (const name of COMMAND_NAMES) expect(isCommandName(name)).toBe(true);
    expect(isCommandName('destroyEverything')).toBe(false);
  });
});

describe('appearance commands', () => {
  it('setTheme validates against the theme list', async () => {
    await executeCommand('setTheme', { theme: 'dark' });
    expect(useSettingsStore.getState().theme).toBe('dark');
    await expect(executeCommand('setTheme', { theme: 'chartreuse' })).rejects.toThrow(
      'setTheme: invalid theme "chartreuse"',
    );
  });

  it('setProjection validates', async () => {
    await executeCommand('setProjection', { projection: 'globe' });
    expect(useSettingsStore.getState().projection).toBe('globe');
    await expect(executeCommand('setProjection', { projection: 'flat-earth' })).rejects.toThrow();
  });
});

describe('camera commands without a live map', () => {
  it('reject with "Map not ready"', async () => {
    await expect(executeCommand('flyTo', { center: [0, 0] })).rejects.toThrow('Map not ready');
    await expect(executeCommand('getZoom', {})).rejects.toThrow('Map not ready');
  });
});

describe('data commands', () => {
  it('setGeoJSON creates the reserved primary layer and auto-fits', async () => {
    await executeCommand('setGeoJSON', { data: FC });
    const layers = useLayersStore.getState().layers;
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe(PRIMARY_LAYER_ID);
    expect(useUiStore.getState().focusRequest?.target.kind).toBe('bounds');

    // Calling again replaces the primary in place.
    await executeCommand('setGeoJSON', { data: FC });
    expect(useLayersStore.getState().layers).toHaveLength(1);
  });

  it('addLayer with id "primary" can never collide with the reserved primary layer', async () => {
    await executeCommand('setGeoJSON', { data: FC });
    await executeCommand('addLayer', { id: 'primary', data: FC });
    const layers = useLayersStore.getState().layers;
    expect(layers).toHaveLength(2);
    expect(layers.map((l) => l.id)).toContain(PRIMARY_LAYER_ID);
    expect(layers.map((l) => l.id)).toContain('sdk-primary');

    // clearLayers removes only caller layers, never the primary dataset.
    await executeCommand('clearLayers', {});
    const after = useLayersStore.getState().layers;
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(PRIMARY_LAYER_ID);
  });

  it('addLayer applies paint overrides and listLayers reports caller ids', async () => {
    await executeCommand('addLayer', {
      id: 'route',
      data: FC,
      paint: { 'circle-color': '#ff5722' },
      name: 'My Route',
    });
    const layer = useLayersStore.getState().layers[0];
    expect(layer.paint).toEqual({ 'circle-color': '#ff5722' });

    const listed = (await executeCommand('listLayers', {})) as { id: string; name: string }[];
    expect(listed).toEqual([
      expect.objectContaining({ id: 'route', name: 'My Route', origin: 'sdk', featureCount: 1, visible: true }),
    ]);
  });

  it('addLayer validates required args', async () => {
    await expect(executeCommand('addLayer', { data: FC })).rejects.toThrow('addLayer: id is required');
    await expect(executeCommand('addLayer', { id: 'x' })).rejects.toThrow('addLayer: data is required');
  });

  it('removeLayer removes by caller id', async () => {
    await executeCommand('addLayer', { id: 'route', data: FC });
    await executeCommand('removeLayer', { id: 'route' });
    expect(useLayersStore.getState().layers).toHaveLength(0);
  });

  it('keeps layers apart whatever characters their ids use', async () => {
    const ids = ['東京', '大阪', 'a.b', 'a b', 'a_b'];
    for (const id of ids) await executeCommand('addLayer', { id, data: FC });
    const listed = (await executeCommand('listLayers', {})) as { id: string }[];
    expect(listed.map((l) => l.id)).toEqual(ids);

    await executeCommand('removeLayer', { id: '東京' });
    const after = (await executeCommand('listLayers', {})) as { id: string }[];
    expect(after.map((l) => l.id)).toEqual(ids.slice(1));
  });

  it('removeLayer accepts every id listLayers reports, and ignores unknown ones', async () => {
    await executeCommand('setGeoJSON', { data: FC });
    await executeCommand('removeLayer', { id: 'ghost' });
    const [{ id }] = (await executeCommand('listLayers', {})) as { id: string }[];
    expect(id).toBe(PRIMARY_LAYER_ID);
    await executeCommand('removeLayer', { id });
    expect(useLayersStore.getState().layers).toHaveLength(0);
  });

  it('setLayerVisibility resolves caller ids and rejects unknown layers', async () => {
    await executeCommand('addLayer', { id: 'route', data: FC });
    await executeCommand('setLayerVisibility', { id: 'route', visible: false });
    expect(useLayersStore.getState().layers[0].visible).toBe(false);

    await expect(executeCommand('setLayerVisibility', { id: 'ghost', visible: true })).rejects.toThrow(
      'unknown layer',
    );
    await expect(executeCommand('setLayerVisibility', { id: 'route', visible: 'yes' })).rejects.toThrow(
      'visible must be boolean',
    );
  });
});

describe('imagery, terrain, time and compare commands', () => {
  beforeEach(() => {
    useImageryStore.setState({ layers: [] });
    useCompareStore.getState().stop();
    useTimeStore.setState({ enabled: false, extent: null, extentLocked: false, playing: false, window: null });
  });

  it('addImagery validates and namespaces caller ids; listImagery reports them back', async () => {
    await executeCommand('addImagery', {
      id: 'sat',
      tiles: ['https://tiles.example/{time}/{z}/{x}/{y}.jpg'],
      opacity: 0.6,
      time: { format: 'date', default: '2024-10-05' },
    });
    const layer = useImageryStore.getState().layers[0];
    expect(layer).toMatchObject({ id: 'sdk-sat', origin: 'sdk', opacity: 0.6 });
    expect(layer.time).toEqual({ format: 'date', default: '2024-10-05' });
    expect(await executeCommand('listImagery', {})).toEqual([
      { id: 'sat', name: 'sat', origin: 'sdk', visible: true, opacity: 0.6 },
    ]);
    await expect(executeCommand('addImagery', { id: 'x', tiles: ['javascript:alert(1)'] })).rejects.toThrow(
      'http(s)',
    );
    await expect(executeCommand('addImagery', { id: 'x', url: 'https://a/b.png' })).rejects.toThrow('corners');
    await executeCommand('removeImagery', { id: 'sat' });
    expect(useImageryStore.getState().layers).toHaveLength(0);
  });

  it('imagery ids round-trip through listImagery, whatever characters they use', async () => {
    const tiles = ['https://t.example/{z}/{x}/{y}.png'];
    const ids = ['my.layer', 'my layer', 'my_layer', '東京', '大阪'];
    for (const id of ids) await executeCommand('addImagery', { id, tiles });
    const list = async () => ((await executeCommand('listImagery', {})) as { id: string }[]).map((l) => l.id);
    expect(await list()).toEqual(ids);

    await executeCommand('setCompare', { left: ['my.layer', '東京'] });
    expect(useCompareStore.getState().left).toEqual([0, 3].map((i) => useImageryStore.getState().layers[i].id));

    // Imagery added inside the app is listed under its own id, which works too.
    useImageryStore.getState().addImagery({ id: 'R9', name: 'Preset', source: { type: 'xyz', tiles } });
    for (const id of await list()) await executeCommand('removeImagery', { id });
    expect(await list()).toEqual([]);
  });

  it('setTerrain toggles terrain with hillshade following by default', async () => {
    await executeCommand('setTerrain', { enabled: true, exaggeration: 2 });
    expect(useSettingsStore.getState()).toMatchObject({ terrain: true, terrainExaggeration: 2, hillshade: true });
    await executeCommand('setTerrain', { enabled: false });
    expect(useSettingsStore.getState()).toMatchObject({ terrain: false, hillshade: false });
    await expect(executeCommand('setTerrain', { enabled: 'yes' })).rejects.toThrow();
  });

  it('setTime configures, locks the extent, and plays', async () => {
    await executeCommand('setTime', {
      start: '2024-09-27',
      end: '2024-09-29',
      current: '2024-09-28',
      window: 3_600_000,
      timeZone: 'Asia/Kathmandu',
      playing: true,
    });
    const t = useTimeStore.getState();
    expect(t).toMatchObject({ enabled: true, extentLocked: true, window: 3_600_000, playing: true });
    expect(t.extent).toEqual([Date.UTC(2024, 8, 27), Date.UTC(2024, 8, 29)]);
    expect(t.current).toBe(Date.UTC(2024, 8, 28));
    await expect(executeCommand('setTime', { start: '2024-09-29', end: '2024-09-27' })).rejects.toThrow(
      'start < end',
    );
    await executeCommand('setTime', { enabled: false });
    expect(useTimeStore.getState().enabled).toBe(false);
  });

  it('setTime keeps captions until new ones are given or the timeline is turned off', async () => {
    const captions = [{ time: '2024-01-15', text: 'Peak' }];
    const texts = () => useTimeStore.getState().captions.map((c) => c.text);
    await executeCommand('setTime', { start: '2024-01-01', end: '2024-02-01', captions });
    await executeCommand('setTime', { playing: true });
    expect(texts()).toEqual(['Peak']);
    expect(useTimeStore.getState().playing).toBe(true);

    await executeCommand('setTime', { captions: [{ time: '2024-01-20', text: 'After' }] });
    expect(texts()).toEqual(['After']);
    await executeCommand('setTime', { captions: [] });
    expect(texts()).toEqual([]);

    // Captions belong to their range: the same one keeps them, another one drops them.
    await executeCommand('setTime', { captions });
    await executeCommand('setTime', { start: '2024-01-01', end: '2024-02-01', playing: false });
    expect(texts()).toEqual(['Peak']);
    await executeCommand('setTime', { start: '2024-01-01', end: '2024-06-01' });
    expect(texts()).toEqual([]);

    await executeCommand('setTime', { captions });
    await executeCommand('setTime', { enabled: false });
    await executeCommand('setTime', { enabled: true });
    expect(texts()).toEqual([]);
  });

  it('setTime keeps its range while hidden, and start/end null hands it back to the data', async () => {
    const jan: [number, number] = [Date.UTC(2024, 0, 1), Date.UTC(2024, 1, 1)];
    const later: [number, number] = [Date.UTC(2030, 0, 1), Date.UTC(2031, 0, 1)];
    const dated = (time: string) => ({ ...FC.features[0], properties: { time } });
    const lockAndLoad = async () => {
      await executeCommand('setTime', { start: '2024-01-01', end: '2024-02-01' });
      // Arrives while the range is locked, so nothing derives it later.
      await executeCommand('addLayer', { id: 'new', data: { type: 'FeatureCollection', features: [dated('2030-01-01'), dated('2031-01-01')] } });
    };
    const range = () => useTimeStore.getState().extent;

    await lockAndLoad();
    await executeCommand('setTime', { enabled: false });
    await executeCommand('setTime', { enabled: true });
    expect(range()).toEqual(jan);

    await executeCommand('setTime', { start: null, end: null });
    expect(range()).toEqual(later);
    expect(useTimeStore.getState()).toMatchObject({ enabled: true, extentLocked: false });

    await lockAndLoad();
    await executeCommand('setTime', { enabled: false, start: null });
    expect(range()).toEqual(later);
    expect(useTimeStore.getState()).toMatchObject({ enabled: false, extentLocked: false });

    await expect(executeCommand('setTime', { start: null, end: '2024-02-01' })).rejects.toThrow('null releases');
    await expect(executeCommand('setTime', { current: null })).rejects.toThrow('not a valid time');
  });

  it('setCompare resolves caller imagery ids and rejects unknown ones', async () => {
    await executeCommand('addImagery', { id: 'before', tiles: ['https://t.example/{z}/{x}/{y}.png'] });
    await executeCommand('setCompare', { left: 'before', leftLabel: '2023', position: 0.3 });
    expect(useCompareStore.getState()).toMatchObject({ active: true, left: ['sdk-before'], leftLabel: '2023', position: 0.3 });
    await expect(executeCommand('setCompare', { left: 'ghost' })).rejects.toThrow('unknown imagery');
    await executeCommand('setCompare', { enabled: false });
    expect(useCompareStore.getState().active).toBe(false);
  });

  it('story commands validate input', async () => {
    await expect(executeCommand('loadStory', { url: 'javascript:1' })).rejects.toThrow('http(s)');
    await expect(executeCommand('setStoryChapter', { chapter: 1 })).rejects.toThrow('is a story open');
  });
});
