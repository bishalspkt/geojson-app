import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetLayerIdCounter, useLayersStore } from '@/state/layers-store';
import { fakeMap } from '../testing/fake-map';
import { bindDataLayers } from './data-layers';

describe('the selection highlight', () => {
  let binding: ReturnType<typeof bindDataLayers> | undefined;
  beforeEach(() => {
    resetLayerIdCounter();
    useLayersStore.setState({ layers: [], selection: null, hiddenFeatureIds: new Set() });
  });
  afterEach(() => binding?.destroy());

  it('disappears while its feature or the whole layer is hidden', () => {
    const { map, sources } = fakeMap();
    binding = bindDataLayers(map, { isDark: () => false });
    const highlighted = () => (sources.get('sys:highlight')!.data as GeoJSON.FeatureCollection).features.length;
    const store = useLayersStore.getState();
    store.addLayer({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } });
    store.selectFeature('L1/0');
    expect(highlighted()).toBe(1);

    store.setLayerVisible('L1', false);
    expect(highlighted()).toBe(0);
    store.setLayerVisible('L1', true);
    expect(highlighted()).toBe(1);

    store.toggleFeatureVisibility('L1/0');
    expect(highlighted()).toBe(0);
  });
});
