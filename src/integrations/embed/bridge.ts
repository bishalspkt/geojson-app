import type { Feature } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import type { DataLayer, FeatureId } from '@/types';
import { findFeature, useLayersStore } from '@/state/layers-store';
import { useSettingsStore } from '@/state/settings-store';
import { useStoryStore } from '@/state/story-store';
import { useUiStore } from '@/state/ui-store';
import { whenMapReady } from '@/state/map-store';
import { queryDataFeatures } from '@/core/layers/interactions';
import { executeCommand } from '../executor';
import { externalFeature } from '@/lib/external-feature';
import { isCommandName } from '../commands';
import {
  PROTOCOL_SOURCE,
  PROTOCOL_VERSION,
  ProtocolCommand,
  ProtocolEvent,
  ProtocolResponse,
  EmbedEventName,
  isProtocolMessage,
} from './protocol';

type LngLat = [number, number];
type Bounds = [LngLat, LngLat];

/**
 * Once the host page sends its first valid command we know its origin and
 * target all subsequent messages at it. Until then (the initial `load`/`move`
 * events), fall back to '*' — those payloads contain no host data.
 */
let hostOrigin = '*';

function send(target: Window, message: ProtocolResponse | ProtocolEvent, origin = hostOrigin) {
  try {
    target.postMessage(message, origin);
  } catch (err) {
    // Most likely the parent went away. Nothing useful to do.
    console.warn('[geojson.app embed] postMessage failed:', err);
  }
}

function respondOk(target: Window, replyTo: string, result: unknown, origin: string) {
  send(target, { source: PROTOCOL_SOURCE, v: PROTOCOL_VERSION, replyTo, ok: true, result }, origin);
}

function respondErr(target: Window, replyTo: string, code: string, message: string, origin: string) {
  send(
    target,
    {
      source: PROTOCOL_SOURCE,
      v: PROTOCOL_VERSION,
      replyTo,
      ok: false,
      error: { code, message },
    },
    origin,
  );
}

function emit(target: Window, event: EmbedEventName, payload?: unknown) {
  send(target, { source: PROTOCOL_SOURCE, v: PROTOCOL_VERSION, event, payload });
}

/**
 * The features behind a click, each once and as it was loaded. MapLibre
 * answers with what it drew: clipped to tiles, rounded, without altitude, and
 * repeated where tiles overlap.
 */
export function clickedFeatures(layers: DataLayer[], hits: { properties: Record<string, unknown> | null }[]): Feature[] {
  const ids = new Set(hits.map((h) => h.properties?._fid as FeatureId));
  return [...ids].flatMap((fid) => {
    const hit = findFeature(layers, fid);
    return hit ? externalFeature(hit.feature) : [];
  });
}

/**
 * The in-iframe half of the embed protocol: receives commands from the host
 * page, executes them via the shared command executor, and pushes events back.
 * Framework-agnostic — started once from the app shell when embed mode is on.
 */
export function startEmbedBridge(): () => void {
  const parent = window.parent !== window ? window.parent : null;
  if (!parent) return () => {};

  const cleanups: (() => void)[] = [];

  // ---- Settings change events ----
  cleanups.push(
    useSettingsStore.subscribe(
      (s) => s.theme,
      (theme) => emit(parent, 'theme:change', { theme }),
    ),
  );
  cleanups.push(
    useSettingsStore.subscribe(
      (s) => s.projection,
      (projection) => emit(parent, 'projection:change', { projection }),
    ),
  );

  // ---- Story navigation ----
  cleanups.push(
    useStoryStore.subscribe(
      (s) => (s.status === 'ready' ? s.chapterIndex : -1),
      (index) => {
        const chapter = useStoryStore.getState().story?.chapters[index];
        if (chapter) emit(parent, 'story:chapter', { index, id: chapter.id, title: chapter.title });
      },
    ),
  );

  // ---- Map-driven events: load, move, moveend, click ----
  cleanups.push(
    whenMapReady((m) => {
      emit(parent, 'load');

      let moveScheduled = false;
      const onMove = () => {
        if (moveScheduled) return;
        moveScheduled = true;
        requestAnimationFrame(() => {
          moveScheduled = false;
          const c = m.getCenter();
          emit(parent, 'move', {
            center: [c.lng, c.lat] as LngLat,
            zoom: m.getZoom(),
            bearing: m.getBearing(),
            pitch: m.getPitch(),
          });
        });
      };

      const onMoveEnd = () => {
        const c = m.getCenter();
        const b = m.getBounds();
        emit(parent, 'moveend', {
          center: [c.lng, c.lat] as LngLat,
          zoom: m.getZoom(),
          bearing: m.getBearing(),
          pitch: m.getPitch(),
          bounds: [
            [b.getWest(), b.getSouth()],
            [b.getEast(), b.getNorth()],
          ] as Bounds,
        });
      };

      const onClick = (e: maplibregl.MapMouseEvent) => {
        // Only surface data-layer features, never the basemap.
        const layers = useLayersStore.getState().layers;
        const features = clickedFeatures(layers, queryDataFeatures(m, layers, e.point));
        emit(parent, 'click', { lngLat: [e.lngLat.lng, e.lngLat.lat] as LngLat, features });
      };

      m.on('move', onMove);
      m.on('moveend', onMoveEnd);
      m.on('click', onClick);
      // The camera may already have moved to the page's own data, before anyone could hear it.
      if (useUiStore.getState().focusRequest && !m.isMoving()) onMoveEnd();
      cleanups.push(() => {
        m.off('move', onMove);
        m.off('moveend', onMoveEnd);
        m.off('click', onClick);
      });
    }),
  );

  // ---- Command handling ----
  const onMessage = (ev: MessageEvent) => {
    // Only the embedding window may drive this map.
    if (ev.source !== parent) return;
    if (!isProtocolMessage(ev.data)) return;
    const msg = ev.data as ProtocolCommand;
    if (typeof msg.id !== 'string' || typeof msg.method !== 'string') return;

    // Pin replies (and future events) to the host page's origin.
    const origin = ev.origin && ev.origin !== 'null' ? ev.origin : '*';
    hostOrigin = origin;

    const fail = (message: string) => {
      respondErr(parent, msg.id, 'method_failed', message, origin);
      emit(parent, 'error', { code: 'method_failed', message, where: msg.method });
    };

    if (!isCommandName(msg.method)) {
      fail(`Unknown method "${msg.method}"`);
      return;
    }

    executeCommand(msg.method, msg.args)
      .then((value) => respondOk(parent, msg.id, value, origin))
      .catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
  };

  window.addEventListener('message', onMessage);
  cleanups.push(() => window.removeEventListener('message', onMessage));

  return () => {
    for (const cleanup of cleanups.reverse()) cleanup();
  };
}
