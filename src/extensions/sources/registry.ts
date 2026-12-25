import { Feature, FeatureCollection } from 'geojson';
import { LayerDisplay, LayerId, LayerOrigin, LegendSpec, TemporalConfig } from '@/types';
import { useLayersStore } from '@/state/layers-store';
import { useUiStore } from '@/state/ui-store';
import { boundsToFit } from '@/core/camera/focus';
import { detectTemporalConfig } from '@/core/time/temporal';

/** The ways data can enter the app. Providers declare which they understand. */
export type SourceInput =
  | { kind: 'file'; file: File }
  | { kind: 'url'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'data'; data: unknown; name?: string };

export interface LoadedData {
  collection: FeatureCollection;
  name: string;
}

export interface SourceProvider {
  id: string;
  label: string;
  canHandle(input: SourceInput): boolean;
  load(input: SourceInput): Promise<LoadedData>;
}

const providers: SourceProvider[] = [];

export function registerSourceProvider(provider: SourceProvider): void {
  providers.push(provider);
}

export function listSourceProviders(): SourceProvider[] {
  return [...providers];
}

/** Normalize arbitrary parsed JSON into a FeatureCollection, or throw. */
export function toFeatureCollection(data: unknown): FeatureCollection {
  if (!data || typeof data !== 'object') {
    throw new Error('Not a GeoJSON object');
  }
  const g = data as { type?: string };
  if (g.type === 'FeatureCollection') return data as FeatureCollection;
  if (g.type === 'Feature') {
    return { type: 'FeatureCollection', features: [data as Feature] };
  }
  throw new Error(`Unsupported GeoJSON type: ${g.type ?? 'unknown'}`);
}

export interface IngestOptions {
  /** Replace all existing layers (classic file-load) instead of adding a layer. */
  replace?: boolean;
  origin?: LayerOrigin;
  name?: string;
  layerId?: LayerId;
  /** Raw MapLibre paint overrides for the new layer (see DataLayer.paint). */
  paint?: Record<string, unknown>;
  /** Fit the camera to the new data (default true). */
  fit?: boolean;
  /** Timeline config; `false` disables auto-detection. Default: auto-detect from property names. */
  temporal?: TemporalConfig | false;
  display?: LayerDisplay;
  legend?: LegendSpec;
  attribution?: string;
  visible?: boolean;
}

export interface IngestResult {
  layerId: LayerId;
  name: string;
  featureCount: number;
}

/** Find a provider and load input into a FeatureCollection, without adding a layer. */
export async function loadSource(input: SourceInput): Promise<LoadedData> {
  const provider = providers.find((p) => p.canHandle(input));
  if (!provider) throw new Error('No source provider can handle this input');
  return provider.load(input);
}

/**
 * The one entry point for data ingestion: find a provider, load, add the
 * layer, and focus the camera. UI surfaces (panels, drag-drop, URL loader,
 * embed bridge) all call this.
 */
export async function ingest(input: SourceInput, opts: IngestOptions = {}): Promise<IngestResult> {
  const { collection, name } = await loadSource(input);
  const layers = useLayersStore.getState();

  const layerName = opts.name ?? name;
  const layerOpts = {
    name: layerName,
    origin: opts.origin,
    layerId: opts.layerId,
    paint: opts.paint,
    temporal:
      opts.temporal === false ? undefined : (opts.temporal ?? detectTemporalConfig(collection.features)),
    display: opts.display,
    legend: opts.legend,
    attribution: opts.attribution,
    visible: opts.visible,
  };
  const layerId = opts.replace
    ? layers.replaceLayers(collection, layerOpts)
    : layers.addLayer(collection, layerOpts);

  if (opts.fit !== false && collection.features.length > 0) {
    try {
      const bounds = boundsToFit(collection);
      if (bounds) useUiStore.getState().requestFocus({ kind: 'bounds', bounds });
    } catch {
      // Unfittable geometry (e.g. empty coords) — leave the camera alone.
    }
  }

  return { layerId, name: layerName, featureCount: collection.features.length };
}
