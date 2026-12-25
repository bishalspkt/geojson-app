import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import { useNotifyStore } from '@/state/notify-store';
import { executeFocus, getBoundingBox } from './focus';

const collection = (geometries: (Geometry | null)[], extra: object = {}): FeatureCollection =>
  ({
    type: 'FeatureCollection',
    ...extra,
    features: geometries.map((geometry) => ({ type: 'Feature', properties: {}, geometry })),
  }) as FeatureCollection;
const points = (...coordinates: number[][]) =>
  collection(coordinates.map((c) => ({ type: 'Point', coordinates: c })));

describe('getBoundingBox', () => {
  it('measures the coordinates', () => {
    expect(getBoundingBox(points([10, 20], [30, 5]))).toEqual([[10, 5], [30, 20]]);
  });

  it('ignores a bbox member, which may be 3D (USGS feeds) or wrong', () => {
    const quakes = points([10, 20, 7.4], [30, 5, 649.7]);
    expect(getBoundingBox({ ...quakes, bbox: [10, 5, 7.4, 30, 20, 649.7] })).toEqual([[10, 5], [30, 20]]);
  });

  it('has no box for coordinates that are not degrees (UTM, web mercator)', () => {
    expect(getBoundingBox(points([334873, 6252266], [335000, 6252400]))).toBeNull();
  });

  it('has no box when nothing has coordinates', () => {
    expect(getBoundingBox(collection([null, null]))).toBeNull();
    expect(getBoundingBox(collection([{ type: 'MultiPoint', coordinates: [] }]))).toBeNull();
    expect(getBoundingBox(collection([]))).toBeNull();
  });
});

describe('zooming to a feature', () => {
  beforeEach(() => useNotifyStore.setState({ notices: [] }));

  const zoomTo = (feature: Feature) => {
    const fitBounds = vi.fn();
    executeFocus({ fitBounds } as unknown as maplibregl.Map, { kind: 'feature', featureId: 'L1/0' }, () => feature);
    return fitBounds;
  };
  const at = (coordinates: number[]): Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates } });

  it('ignores the bbox a feature carries', () => {
    const fitBounds = zoomTo({ ...at([10, 20, 5]), bbox: [10, 20, 5, 10, 20, 5] });
    expect(fitBounds).toHaveBeenCalledWith([[10, 20], [10, 20]], expect.anything());
  });

  it('says why when its coordinates are not degrees', () => {
    expect(zoomTo(at([334873, 6252266]))).not.toHaveBeenCalled();
    expect(useNotifyStore.getState().notices).toMatchObject([{ message: expect.stringContaining('longitude and latitude') }]);
  });
});
