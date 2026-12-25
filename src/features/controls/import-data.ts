import { ingest, loadSource, toFeatureCollection, type IngestResult, type LoadedData, type SourceInput } from '@/extensions/sources/registry';
import type { LayerOrigin } from '@/types';
import { useMapStore } from '@/state/map-store';
import { useStoryStore } from '@/state/story-store';
import { closeStory } from '@/stories';
import { track } from '@/lib/analytics';
import { setPanelWithPolicy } from './panel-policy';

export type ImportSource = 'file_upload' | 'drag_and_drop' | 'url' | 'sample';

const ORIGIN: Record<ImportSource, LayerOrigin> = {
  file_upload: 'upload',
  drag_and_drop: 'upload',
  url: 'url',
  sample: 'sample',
};

let started = 0;
/** The newest import that reached the map: older ones still loading must not replace it. */
let applied = 0;

/**
 * The user importing data from the UI (file picker, drop, link, demo):
 * replaces what's on the map — an open story included — shows the layers
 * panel, and records the import. The map is only touched once the data has
 * loaded and proved valid. Resolves to null when a newer import or story took
 * its place in the meantime, even if it failed: nobody is waiting for it.
 */
export async function importData(
  input: SourceInput,
  { source, name, props = {} }: { source: ImportSource; name?: string; props?: Record<string, unknown> },
): Promise<IngestResult | null> {
  const seq = ++started;
  const before = useStoryStore.getState();
  const superseded = () => {
    const now = useStoryStore.getState();
    // One that failed to open doesn't count: the story that was open is still there.
    const storyTookOver = now.loadsStarted !== before.loadsStarted && (now.status === 'loading' || (now.status === 'ready' && now.story !== before.story));
    return seq < applied || storyTookOver;
  };

  let data: LoadedData;
  try {
    const loaded = await loadSource(input);
    data = { ...loaded, collection: toFeatureCollection(loaded.collection) };
  } catch (err) {
    if (superseded()) return null;
    throw err;
  }
  if (superseded()) return null;
  applied = seq;

  if (useStoryStore.getState().status !== 'idle') await closeStory();
  const result = await ingest({ kind: 'data', data: data.collection }, { replace: true, origin: ORIGIN[source], name: name ?? data.name });
  setPanelWithPolicy('layers');
  const center = useMapStore.getState().map?.getCenter();
  track('geojson_uploaded', {
    source,
    feature_count: result.featureCount,
    map_center_lat: center?.lat ?? null,
    map_center_lng: center?.lng ?? null,
    ...props,
  });
  return result;
}

/** A readable message for a failed import of `what` ("the link", `"file.json"`). */
export function importErrorMessage(err: unknown, what: string): string {
  const detail = err instanceof Error ? err.message : String(err);
  if (detail.includes('No source provider')) return `Couldn't load ${what} — use a .json or .geojson file under 25 MB.`;
  if (err instanceof SyntaxError) return `Couldn't load ${what}: it isn't valid JSON.`;
  return `Couldn't load ${what}: ${detail}`;
}

export function fileProps(file: File): Record<string, unknown> {
  return { file_name: file.name, file_size_bytes: file.size };
}
