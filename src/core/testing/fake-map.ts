import type * as maplibregl from 'maplibre-gl';
import { NO_INSETS } from '@/state/ui-store';

interface FakeSource {
  data: unknown;
  setData(data: unknown): void;
}

/**
 * For tests: a loaded MapLibre map that records the sources and layers put on
 * it. `setStyle` drops them and fires 'style.load', as a basemap swap does.
 */
export function fakeMap(overrides: Record<string, unknown> = {}) {
  const sources = new Map<string, FakeSource>();
  const layers = new Map<string, { id: string }>();
  const listeners = new Map<string, Set<() => void>>();
  const canvas = { style: {} };
  const map = {
    style: {},
    setMissingStyleImageResolver: () => {},
    setProjection: () => {},
    addSource: (id: string, spec: { data?: unknown }) => {
      const source: FakeSource = { data: spec.data, setData: (data) => (source.data = data) };
      sources.set(id, source);
    },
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
    isMoving: () => true,
    flyTo: () => {},
    on: () => {},
    once: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    setStyle: () => {
      sources.clear();
      layers.clear();
      const fns = [...(listeners.get('style.load') ?? [])];
      listeners.delete('style.load');
      for (const fn of fns) fn();
    },
    ...overrides,
  };
  return { map: map as unknown as maplibregl.Map, sources, layers };
}
