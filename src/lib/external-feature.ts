import type { Feature } from 'geojson';

/**
 * Invariant 7: internal bookkeeping (every `_`-prefixed property: `_fid`,
 * `_sourceId`, `_t0`/`_t1`, `_search_result`, …) never leaves the app — not in copies,
 * exports, or protocol events.
 */
export function withoutInternalProperties(properties: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(properties ?? {})) if (!k.startsWith('_')) out[k] = v;
  return out;
}

/** A feature safe to hand to the outside world, with the id it was loaded with (if any). */
export function externalFeature(f: { geometry: unknown; properties: unknown }): Feature {
  const properties = f.properties as Record<string, unknown> | null;
  const id = properties?._sourceId;
  return {
    type: 'Feature',
    ...(id === undefined ? {} : { id }),
    geometry: f.geometry,
    properties: withoutInternalProperties(properties),
  } as Feature;
}
