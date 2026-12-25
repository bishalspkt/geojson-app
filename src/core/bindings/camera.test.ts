import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as maplibregl from 'maplibre-gl';
import { NO_INSETS, useUiStore } from '@/state/ui-store';
import type { MapFocusTarget } from '@/types';
import { bindCamera } from './camera';

const offTheGlobe: MapFocusTarget = { kind: 'bounds', bounds: [[0, 100], [10, 200]] };

/** A still map that rejects every fit, as MapLibre does for latitudes off the globe. */
function rejectingMap() {
  const jumpTo = vi.fn();
  const map = {
    getPadding: () => NO_INSETS,
    getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
    unproject: (at: [number, number]) => at,
    project: (at: [number, number]) => ({ x: at[0], y: at[1] }),
    setPadding: vi.fn(),
    jumpTo,
    fitBounds: () => {
      throw new Error('Invalid LngLat latitude value: must be between -90 and 90');
    },
  };
  return { map: map as unknown as maplibregl.Map, jumpTo };
}

describe('a camera request the map rejects', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useUiStore.setState({ focusRequest: null, focusSettled: 0, viewInsets: NO_INSETS });
  });

  it('does not throw into whoever asked, and counts as finished', () => {
    const { map } = rejectingMap();
    const binding = bindCamera(map);
    let seq = 0;
    expect(() => (seq = useUiStore.getState().requestFocus(offTheGlobe))).not.toThrow();
    expect(useUiStore.getState().focusSettled).toBe(seq);
    binding.destroy();
  });

  it('is not retried when a panel opens', () => {
    const { map, jumpTo } = rejectingMap();
    const binding = bindCamera(map);
    try {
      useUiStore.getState().requestFocus(offTheGlobe);
    } catch {
      /* the first test covers this */
    }
    const insets = { ...NO_INSETS, left: 400 };
    expect(() => useUiStore.getState().setViewInsets(insets)).not.toThrow();
    expect(jumpTo).toHaveBeenCalledWith(expect.objectContaining({ padding: insets }));
    binding.destroy();
  });

  it('does not stop the engine from starting', () => {
    const { map } = rejectingMap();
    useUiStore.getState().requestFocus(offTheGlobe);
    expect(() => bindCamera(map).destroy()).not.toThrow();
  });
});
