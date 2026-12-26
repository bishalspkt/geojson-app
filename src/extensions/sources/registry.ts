import { Feature, FeatureCollection, Geometry } from 'geojson';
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

const COORDINATES_TYPE = /^(Multi)?(Point|LineString|Polygon)$/;

/** The simple geometries in a (nested) geometry; files can have holes where the types don't. */
function flattenGeometry(geometry: Geometry | null): Geometry[] {
  if (!geometry) return [];
  return geometry.type === 'GeometryCollection' ? (geometry.geometries ?? []).flatMap(flattenGeometry) : [geometry];
}

/**
 * One feature per member of a GeometryCollection, with the same properties: a
 * feature is drawn, listed and measured as either points, lines or polygons.
 */
function splitGeometryCollection(feature: Feature): Feature[] {
  if (feature.geometry?.type !== 'GeometryCollection') return [feature];
  const part = { ...feature };
  delete part.bbox; // the whole collection's
  const geometries = flattenGeometry(feature.geometry);
  return geometries.length > 0 ? geometries.map((geometry) => ({ ...part, geometry })) : [{ ...part, geometry: null } as unknown as Feature];
}

/** Normalize arbitrary parsed JSON into a FeatureCollection without geometry collections, or throw. */
export function toFeatureCollection(data: unknown): FeatureCollection {
  if (!data || typeof data !== 'object') {
    throw new Error('Not a GeoJSON object');
  }
  const g = data as { type?: string; features?: unknown; coordinates?: unknown; geometries?: unknown };
  if (g.type === 'FeatureCollection') {
    if (!Array.isArray(g.features)) throw new Error('the FeatureCollection has no list of features');
    const features = g.features.filter((f): f is Feature => !!f && typeof f === 'object');
    return { ...(data as FeatureCollection), features: features.flatMap(splitGeometryCollection) };
  }
  if (g.type === 'Feature') {
    return { type: 'FeatureCollection', features: splitGeometryCollection(data as Feature) };
  }
  const isGeometry = g.type === 'GeometryCollection' ? Array.isArray(g.geometries) : COORDINATES_TYPE.test(g.type ?? '') && Array.isArray(g.coordinates);
  if (isGeometry) {
    return toFeatureCollection({ type: 'Feature', geometry: data, properties: {} });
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
