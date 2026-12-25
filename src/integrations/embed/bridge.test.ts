import { beforeEach, describe, expect, it } from 'vitest';
import type { Feature } from 'geojson';
import { resetLayerIdCounter, useLayersStore } from '@/state/layers-store';
import { clickedFeatures } from './bridge';

const region: Feature = {
  type: 'Feature',
  id: 'host-42',
  geometry: { type: 'Polygon', coordinates: [[[-40, -30], [40, -30], [40, 30], [-40, 30], [-40, -30]]] },
  properties: { name: 'Region', note: null },
};
const peak: Feature = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [3.123456789, 3.123456789, 120] },
  properties: { name: 'Peak' },
};

beforeEach(() => {
  resetLayerIdCounter();
  useLayersStore.setState({ layers: [], selection: null, hiddenFeatureIds: new Set() });
});

describe('clickedFeatures', () => {
  it('reports each feature once, topmost first, exactly as it was loaded', () => {
    useLayersStore.getState().addLayer([region, peak]);
    const { layers } = useLayersStore.getState();
    // What MapLibre returns: one hit per tile the feature is drawn in.
    const hits = ['L1/1', 'L1/1', 'L1/0', 'L1/0', 'L1/0'].map((_fid) => ({ properties: { _fid, _t0: 5 } }));
    expect(clickedFeatures(layers, hits)).toEqual([peak, region]);
  });

  it('skips a feature that was removed while it was still on screen', () => {
    expect(clickedFeatures([], [{ properties: { _fid: 'L1/0' } }, { properties: null }])).toEqual([]);
  });
});
