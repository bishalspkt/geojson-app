import type { DataLayer, TimeExtent } from '@/types';
import { useTimeStore } from '@/state/time-store';
import type { RenderTime } from '../layers/temporal-render';
import { isDateOnlyLayer, layerTimeExtent, unionExtents } from './temporal';

/** Timeline state as the renderers need it (null = timeline off). */
export function currentRenderTime(): RenderTime | null {
  const s = useTimeStore.getState();
  if (!s.enabled || !s.extent) return null;
  return { t: s.current, window: s.window, extent: s.extent };
}

interface LayerTimes {
  temporal: DataLayer['temporal'];
  extent: TimeExtent | null;
  dateOnly: boolean;
}

/** What each layer's times are like, cached by its (immutable) features array. */
const timesCache = new WeakMap<DataLayer['features'], LayerTimes>();

function layerTimes(layer: DataLayer): LayerTimes {
  const hit = timesCache.get(layer.features);
  if (hit && hit.temporal === layer.temporal) return hit;
  const times = { temporal: layer.temporal, extent: layerTimeExtent(layer), dateOnly: isDateOnlyLayer(layer) };
  timesCache.set(layer.features, times);
  return times;
}

const visibleTimes = (layers: DataLayer[]) => layers.filter((l) => l.visible && l.temporal).map(layerTimes);

/** The timeline's natural extent: every visible temporal data layer. */
export function derivedTimeExtent(layers: DataLayer[]): TimeExtent | null {
  return unionExtents(visibleTimes(layers).map((times) => times.extent));
}

/**
 * The zone to label times in: the one a story or the SDK set (`timeZone` in
 * the time store); UTC when every visible timed layer has dates without a time
 * of day; else null, the viewer's zone.
 */
export function displayTimeZone(layers: DataLayer[], timeZone: string | null): string | null {
  if (timeZone) return timeZone;
  const timed = visibleTimes(layers).filter((times) => times.extent);
  return timed.length > 0 && timed.every((times) => times.dateOnly) ? 'UTC' : null;
}
