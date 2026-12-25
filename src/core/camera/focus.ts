import type * as maplibregl from 'maplibre-gl';
import { bbox } from '@turf/bbox';
import { Feature, GeoJSON } from 'geojson';
import { MapFocusTarget } from '@/types';
import { notify } from '@/state/notify-store';
import { showLocateDot } from '../overlays/locate';
import { easeInOutQuad, flightDurationMs } from './flight';

export type LngLatBounds = [[number, number], [number, number]];

/** Infinite when there are no coordinates. A `bbox` member may be 3D (west, south, bottom, east, …) or out of date. */
const measure = (geoJson: GeoJSON | Feature) => bbox(geoJson as Parameters<typeof bbox>[0], { recompute: true });

/**
 * The box around the data's coordinates, or null when there is none to show:
 * no geometry, or coordinates that aren't degrees (projected data).
 * MapLibre throws on both.
 */
export function getBoundingBox(geoJson: GeoJSON | Feature): LngLatBounds | null {
  const [west, south, east, north] = measure(geoJson);
  if (![west, south, east, north].every(Number.isFinite) || south < -90 || north > 90) return null;
  return [
    [west, south],
    [east, north],
  ];
}

/** `getBoundingBox` for moving the camera there: when the coordinates are the reason it can't, the user is told. */
export function boundsToFit(geoJson: GeoJSON | Feature): LngLatBounds | null {
  const bounds = getBoundingBox(geoJson);
  if (!bounds && measure(geoJson)[0] !== Infinity) {
    notify("The map can't zoom to this data: some coordinates aren't longitude and latitude in degrees.");
  }
  return bounds;
}

export type FocusPadding = number | { top: number; right: number; bottom: number; left: number };

export interface FocusOptions {
  /** Room around fitted features/bounds, on top of the map's own padding. */
  padding?: FocusPadding;
  maxZoom?: number;
  maxDuration?: number;
  /**
   * The map's padding (UI covering its edges) to animate to during the move, so
   * the target lands in the middle of what's visible. Fits use the current one.
   */
  viewPadding?: maplibregl.PaddingOptions;
}

/** Execute a one-shot focus request. `resolveFeature` maps a FeatureId to its feature. */
export function executeFocus(
  map: maplibregl.Map,
  target: MapFocusTarget,
  resolveFeature: (featureId: string) => Feature | null,
  options: FocusOptions = {},
) {
  const { padding = 60, maxZoom = 15, maxDuration = 5000 } = options;

  switch (target.kind) {
    case 'feature': {
      const feature = resolveFeature(target.featureId);
      const bounds = feature && boundsToFit(feature);
      if (!bounds) return;
      map.fitBounds(bounds, { padding, maxZoom, maxDuration });
      return;
    }
    case 'bounds': {
      map.fitBounds(target.bounds, { padding, maxZoom: target.maxZoom ?? maxZoom, maxDuration });
      return;
    }
    case 'location': {
      map.flyTo({ center: [target.longitude, target.latitude], zoom: 15, maxDuration, padding: options.viewPadding });
      if (target.showDot !== false) {
        showLocateDot(map, target);
      }
      return;
    }
    case 'camera': {
      // Constant perceived speed: long flights take longer instead of rushing;
      // `duration` is the shortest a flight may take.
      const from = map.getCenter();
      const canvas = map.getCanvas();
      const duration = flightDurationMs(
        {
          from: { lng: from.lng, lat: from.lat, zoom: map.getZoom() },
          to: { lng: target.center[0], lat: target.center[1], zoom: target.zoom },
          width: canvas.clientWidth || 800,
          height: canvas.clientHeight || 600,
        },
        { minMs: target.duration ?? 1800 },
      );
      map.flyTo({
        center: target.center,
        zoom: target.zoom,
        pitch: target.pitch ?? 0,
        bearing: target.bearing ?? 0,
        padding: options.viewPadding,
        essential: true,
        duration,
        easing: easeInOutQuad,
      });
      return;
    }
  }
}

export async function getCurrentPosition(): Promise<GeolocationCoordinates> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(position.coords),
      (error) => reject(error),
    );
  });
}
