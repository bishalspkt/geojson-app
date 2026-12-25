import { beforeEach, describe, expect, it } from 'vitest';
import { Feature } from 'geojson';
import { nameFromFile } from './builtin/geojson';
import { resetLayerIdCounter, useLayersStore } from '@/state/layers-store';
import { useNotifyStore } from '@/state/notify-store';
import { useUiStore } from '@/state/ui-store';
import {
  geojsonDataProvider,
  geojsonTextProvider,
} from './builtin/geojson';
import { ingest, registerSourceProvider, toFeatureCollection } from './registry';

const point = (name: string): Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [10, 20] },
  properties: { name },
});

// Module-level provider registry persists across tests; the built-ins we
// register here are exactly what main.tsx registers in the app.
registerSourceProvider(geojsonDataProvider);
registerSourceProvider(geojsonTextProvider);

beforeEach(() => {
  resetLayerIdCounter();
  useLayersStore.setState({ layers: [], selection: null, hiddenFeatureIds: new Set() });
  useUiStore.setState({ focusRequest: null });
  useNotifyStore.setState({ notices: [] });
});

describe('toFeatureCollection', () => {
  it('passes FeatureCollections through and wraps single Features', () => {
    const f = point('a');
    expect(toFeatureCollection({ type: 'FeatureCollection', features: [f] }).features).toHaveLength(1);
    expect(toFeatureCollection(f)).toEqual({ type: 'FeatureCollection', features: [f] });
  });

  it('rejects non-GeoJSON input with a readable error', () => {
    expect(() => toFeatureCollection(null)).toThrow('Not a GeoJSON object');
    expect(() => toFeatureCollection({ type: 'Polygon' })).toThrow('Unsupported GeoJSON type');
    expect(() => toFeatureCollection({ type: 'Circle', coordinates: [10, 20] })).toThrow('Unsupported GeoJSON type: Circle');
  });

  it('wraps bare geometries in a Feature', () => {
    const geometry = { type: 'Point', coordinates: [10, 20] };
    expect(toFeatureCollection(geometry)).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry, properties: {} }],
    });
  });

  it('splits geometry collections, nested ones too, into one feature per geometry', () => {
    const at = { type: 'Point', coordinates: [10, 20] };
    const path = { type: 'LineString', coordinates: [[10, 20], [11, 21]] };
    const nested = { type: 'GeometryCollection', geometries: [at, { type: 'GeometryCollection', geometries: [path] }] };
    const feature = { type: 'Feature', id: 7, bbox: [10, 20, 11, 21], geometry: nested, properties: { name: 'Site' } };
    const part = { type: 'Feature', id: 7, properties: { name: 'Site' } };

    const { features } = toFeatureCollection({ type: 'FeatureCollection', features: [point('a'), feature] });
    expect(features).toEqual([point('a'), { ...part, geometry: at }, { ...part, geometry: path }]);
    expect(toFeatureCollection(feature).features).toHaveLength(2);
    expect(toFeatureCollection(nested).features.map((f) => f.geometry)).toEqual([at, path]);
  });

  it('keeps a feature whose geometry collection is empty, without a geometry', () => {
    const empty = { type: 'Feature', geometry: { type: 'GeometryCollection', geometries: [] }, properties: { name: 'x' } };
    expect(toFeatureCollection(empty).features).toEqual([{ ...empty, geometry: null }]);
    for (const geometries of [undefined, [null]]) {
      const malformed = { ...empty, geometry: { type: 'GeometryCollection', geometries } };
      expect(toFeatureCollection(malformed).features).toEqual([{ ...empty, geometry: null }]);
    }
  });

  it('says what is wrong with a collection without features, and skips entries that are not objects', () => {
    expect(() => toFeatureCollection({ type: 'FeatureCollection' })).toThrow('the FeatureCollection has no list of features');
    expect(toFeatureCollection({ type: 'FeatureCollection', features: [null, point('a'), 'x'] }).features).toEqual([point('a')]);
  });
});

describe('ingest', () => {
  it('adds a layer from parsed data and requests a camera fit', async () => {
    const result = await ingest(
      { kind: 'data', data: { type: 'FeatureCollection', features: [point('a')] }, name: 'Set' },
      { origin: 'sdk' },
    );
    expect(result.featureCount).toBe(1);
    const state = useLayersStore.getState();
    expect(state.layers).toHaveLength(1);
    expect(state.layers[0].origin).toBe('sdk');
    const focus = useUiStore.getState().focusRequest;
    expect(focus?.target.kind).toBe('bounds');
  });

  it('replace mode drops previous layers; fit:false leaves the camera alone', async () => {
    await ingest({ kind: 'data', data: point('old') }, {});
    useUiStore.setState({ focusRequest: null });
    await ingest({ kind: 'data', data: point('new'), name: 'Only' }, { replace: true, fit: false });
    const state = useLayersStore.getState();
    expect(state.layers).toHaveLength(1);
    expect(state.layers[0].name).toBe('Only');
    expect(useUiStore.getState().focusRequest).toBeNull();
  });

  it('parses JSON strings through the text provider', async () => {
    const raw = JSON.stringify({ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] }, properties: {} });
    const result = await ingest({ kind: 'text', text: raw }, {});
    expect(result.featureCount).toBe(1);
  });

  it('throws when no provider can handle the input', async () => {
    await expect(ingest({ kind: 'url', url: 'https://example.com/x.geojson' })).rejects.toThrow(
      /no source provider/i,
    );
  });

  it('surfaces provider parse errors', async () => {
    await expect(ingest({ kind: 'text', text: '{not json' })).rejects.toThrow();
  });

  it('does not emit a focus request for empty collections', async () => {
    await ingest({ kind: 'data', data: { type: 'FeatureCollection', features: [] } }, {});
    expect(useUiStore.getState().focusRequest).toBeNull();
  });

  it('puts every part of a geometry collection in the layer, under its own id', async () => {
    const geometry = { type: 'GeometryCollection', geometries: [point('').geometry, { type: 'LineString', coordinates: [[1, 2], [3, 4]] }] };
    const result = await ingest({ kind: 'data', data: { type: 'Feature', geometry, properties: { name: 'Site' } } });
    expect(result.featureCount).toBe(2);
    expect(useLayersStore.getState().layers[0].features.map((f) => [f.id, f.geometry.type, f.properties.name])).toEqual([
      ['L1/0', 'Point', 'Site'],
      ['L1/1', 'LineString', 'Site'],
    ]);
  });

  it('adds features without geometry and leaves the camera alone', async () => {
    const result = await ingest({ kind: 'data', data: { type: 'Feature', geometry: null, properties: {} } });
    expect(result.featureCount).toBe(1);
    expect(useUiStore.getState().focusRequest).toBeNull();
    expect(useNotifyStore.getState().notices).toEqual([]);
  });

  it('says so when the coordinates are not longitude and latitude', async () => {
    const utm: Feature = { type: 'Feature', geometry: { type: 'Point', coordinates: [334873, 6252266] }, properties: {} };
    expect((await ingest({ kind: 'data', data: utm })).featureCount).toBe(1);
    expect(useUiStore.getState().focusRequest).toBeNull();
    expect(useNotifyStore.getState().notices).toMatchObject([{ message: expect.stringContaining('longitude and latitude') }]);
  });
});

describe('nameFromFile', () => {
  it('strips .geojson / .json', () => {
    expect(nameFromFile('national-parks.geojson')).toBe('national-parks');
    expect(nameFromFile('Data.JSON')).toBe('Data');
    expect(nameFromFile('notes.txt')).toBe('notes.txt');
  });
});
