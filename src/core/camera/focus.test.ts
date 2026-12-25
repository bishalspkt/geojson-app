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

describe('data across the 180° meridian', () => {
  it('is framed there, not as the whole world', () => {
    const suva = [178.44, -18.14];
    const vanuaBalavu = [-178.95, -17.25];
    expect(getBoundingBox(points(suva, vanuaBalavu))).toEqual([[178.44, -18.14], [expect.closeTo(181.05, 6), -17.25]]);
  });

  it('works for shapes split at the meridian and nested geometries', () => {
    const ring = (w: number, e: number) => [[[w, 65], [e, 65], [e, 70], [w, 70], [w, 65]]];
    const chukotka: Geometry = { type: 'MultiPolygon', coordinates: [ring(170, 180), ring(-180, -170)] };
    const box = [[170, 65], [190, 70]];
    expect(getBoundingBox(collection([chukotka, null]))).toEqual(box);
    expect(getBoundingBox({ type: 'GeometryCollection', geometries: [chukotka] })).toEqual(box);
  });

  it('leaves data around the world alone', () => {
    const everywhere = points([-179, -40], [-70, 10], [-8, 50], [12, 40], [100, 0], [179.9, 60]);
    expect(getBoundingBox(everywhere)).toEqual([[-179, -40], [179.9, 60]]);
    // Two far-apart places stay on the map the way it is usually drawn.
    expect(getBoundingBox(points([-74, 40], [140, 35]))).toEqual([[-74, 35], [140, 40]]);
  });

  it('leaves shapes drawn across the prime meridian alone, however far apart their corners', () => {
    const corners = [[-120, -40], [120, -40], [120, 40], [-120, 40], [-120, -40]];
    const box = [[-120, -40], [120, 40]];
    expect(getBoundingBox(collection([{ type: 'Polygon', coordinates: [corners] }]))).toEqual(box);
    expect(getBoundingBox(collection([{ type: 'LineString', coordinates: corners }]))).toEqual(box);
    expect(getBoundingBox(collection([{ type: 'MultiPoint', coordinates: corners }]))).toEqual([[120, -40], [240, 40]]);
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
