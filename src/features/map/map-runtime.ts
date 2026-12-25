import * as maplibregl from 'maplibre-gl';
import { buildBasemapStyle } from '@/core/basemap/style';
import { startMapEngine } from '@/core/engine';
import { configureMapLibre } from '@/core/maplibre-setup';
import { useMapStore } from '@/state/map-store';
import { useSettingsStore } from '@/state/settings-store';
import { notify } from '@/state/notify-store';
import { getTool } from '@/extensions/tools/registry';
import type { EmbedConfig } from '@/integrations/embed/params';
import { DEFAULT_CENTER, DEFAULT_ZOOM } from '@/integrations/embed/params';

/** How long `ready` (the embed `load` event) waits for a slow basemap to finish its first view. */
const READY_WAIT_MS = 3000;

/**
 * Everything that needs MapLibre, loaded as its own chunk: the page shell
 * (logo, search, toolbar) renders while MapLibre and the engine download
 * (index.html preloads MapLibre so they arrive as early as before).
 */
export function mountMap(
  container: HTMLElement,
  embed: EmbedConfig,
  { onMove }: { onMove: (map: maplibregl.Map) => void },
): () => void {
  configureMapLibre();
  const { theme } = useSettingsStore.getState();
  const map = new maplibregl.Map({
    container,
    style: buildBasemapStyle(theme),
    center: embed.enabled ? embed.center : DEFAULT_CENTER,
    zoom: embed.enabled ? embed.zoom : DEFAULT_ZOOM,
    interactive: embed.interactive,
    attributionControl: false,
    // Oblique views of 3D terrain (stories, valley fly-throughs).
    maxPitch: 85,
    // Reduced motion: no label cross-fades (MapLibre already skips non-essential camera animation).
    ...(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? { fadeDuration: 0 } : {}),
  });
  map.addControl(
    new maplibregl.AttributionControl({
      compact: embed.enabled ? embed.attribution === 'compact' : true,
      customAttribution: '',
    }),
  );
  // A lost WebGL context (GPU reset, backgrounded tab on mobile) is recoverable by reloading.
  map.on('webglcontextlost', () => notify('The map lost its graphics context. Reload the page if it stays blank.'));

  const { setMap, setReady } = useMapStore.getState();
  setMap(map);

  const move = () => onMove(map);
  map.on('move', move);

  let stopEngine: (() => void) | undefined;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  const ready = () => {
    clearTimeout(readyTimer);
    setReady(true);
  };
  // Not 'load': that waits for every basemap tile in view, and a slow tile server
  // would hold back the user's own data. Once: theme swaps fire 'style.load' again.
  map.once('style.load', () => {
    try {
      stopEngine = startMapEngine(map, {
        theme,
        embedEnabled: embed.enabled,
        contextMenu: !embed.enabled || (embed.interactive && embed.chrome !== 'none'),
        clickOpensContextMenu: embed.enabled && embed.interactive,
        resolveTool: getTool,
      });
    } catch (err) {
      reportError(err); // MapLibre swallows what a 'style.load' listener throws
      return;
    }
    map.once('load', ready);
    readyTimer = setTimeout(ready, READY_WAIT_MS);
  });

  return () => {
    clearTimeout(readyTimer);
    stopEngine?.();
    map.off('move', move);
    setMap(null);
    map.remove();
  };
}
