import { length } from '@turf/length';
import { area } from '@turf/area';
import type { GeometryCategory, IdentifiedFeature } from '@/types';
import { featureName, LABEL_KEYS } from '@/features/context-menu/feature-details';

export type SortOrder = 'original' | 'alpha' | 'size';

/** Area (km²) or length (km) per feature — computed once per (immutable) feature. */
const sizeCache = new WeakMap<IdentifiedFeature, number>();
export function featureSize(f: IdentifiedFeature, cat: GeometryCategory): number {
  let v = sizeCache.get(f);
  if (v === undefined) {
    v = cat === 'polygon' ? area(f) / 1e6 : cat === 'line' ? length(f) : 0;
    sizeCache.set(f, v);
  }
  return v;
}

/** The feature's own name, or '' when it has none. */
export const rowName = (f: IdentifiedFeature) => featureName(f.properties, LABEL_KEYS) ?? '';

export function sortFeatures(features: IdentifiedFeature[], cat: GeometryCategory, order: SortOrder): IdentifiedFeature[] {
  if (order === 'original') return features;
  if (order === 'alpha' || cat === 'point') {
    return [...features].sort((a, b) => rowName(a).localeCompare(rowName(b)));
  }
  return [...features].sort((a, b) => featureSize(b, cat) - featureSize(a, cat));
}
