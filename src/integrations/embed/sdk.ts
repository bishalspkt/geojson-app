/**
 * geojson.app Embed SDK — the host-page side of the embed protocol.
 * Built standalone as `/embed.js` (IIFE, no dependencies).
 *
 * Usage — one-shot:
 *   <script src="https://geojson.app/embed.js"></script>
 *   <script>
 *     GeoJSONApp("create", {
 *       element: "#my-map",
 *       geojson: "https://example.com/data.geojson",
 *       theme: "dark",
 *     });
 *   </script>
 *
 * Usage — imperative:
 *   const map = GeoJSONApp("create", { element: "#my-map", chrome: "none" });
 *   await map.ready();
 *   await map.flyTo({ center: [85.32, 27.71], zoom: 11, duration: 800 });
 *   const off = map.on("click", ({ lngLat, features }) => console.log(lngLat));
 *
 * Full reference: docs/developers-api.md
 */

import {
  PROTOCOL_SOURCE,
  PROTOCOL_VERSION,
  ProtocolCommand,
  ProtocolEvent,
  ProtocolResponse,
  EmbedEventName,
  EmbedMethod,
  isProtocolMessage,
} from './protocol';
import type {
  AddImageryArgs,
  AddLayerArgs as AddLayerCommandArgs,
  Bounds,
  FitBoundsArgs as FitBoundsCommandArgs,
  FlyToArgs,
  ImageryInfo,
  JumpToArgs,
  LayerInfo,
  LngLat,
  SetCompareArgs,
  SetTerrainArgs,
  SetTimeArgs,
  StoryInfo,
} from '../commands';
import { buildEmbedUrl, pickOrigin, resolveStoryOnHost } from './embed-url';

// ---------- Public types ----------

// `unknown`-typed GeoJSON. Embedders pass MapLibre/GeoJSON objects; we don't
// pull in @types/geojson here to keep the bundle small.
type GeoJSONInput = string | Record<string, unknown>;

export interface EmbedOptions {
  element: string | HTMLElement;
  /** Story to open on load: a built-in story's name or a story document URL (relative to the host page). */
  story?: string;
  /** Initial story chapter (index or id). */
  chapter?: number | string;
  center?: LngLat;
  zoom?: number;
  theme?: 'light' | 'dark' | 'white' | 'grayscale' | 'black';
  projection?: 'mercator' | 'globe';
  /** URL of a GeoJSON file; relative URLs resolve against the host page. */
  geojson?: string;
  interactive?: boolean;
  /** @deprecated use `chrome` instead. `true` ≡ `chrome: 'full'`. */
  controls?: boolean;
  chrome?: 'full' | 'minimal' | 'none';
  attribution?: 'visible' | 'compact';
  width?: string;
  height?: string;
}

// Argument and result shapes are the canonical ones from ../commands (types
// only, so nothing is added to the bundle).
export type { FlyToArgs, JumpToArgs, LayerInfo, AddImageryArgs, ImageryInfo, SetTimeArgs, SetCompareArgs, StoryInfo };
export type FitBoundsArgs = Omit<FitBoundsCommandArgs, 'bounds'>;
export type AddLayerArgs = AddLayerCommandArgs & { data: GeoJSONInput };

export type EmbedInstance = {
  iframe: HTMLIFrameElement;
  destroy(): void;

  ready(): Promise<void>;

  flyTo(opts: FlyToArgs): Promise<void>;
  jumpTo(opts: JumpToArgs): Promise<void>;
  fitBounds(bounds: Bounds, opts?: FitBoundsArgs): Promise<void>;

  setTheme(theme: NonNullable<EmbedOptions['theme']>): Promise<void>;
  setProjection(projection: NonNullable<EmbedOptions['projection']>): Promise<void>;

  setGeoJSON(data: GeoJSONInput): Promise<void>;
  addLayer(spec: AddLayerArgs): Promise<void>;
  removeLayer(id: string): Promise<void>;
  clearLayers(): Promise<void>;
  listLayers(): Promise<LayerInfo[]>;
  setLayerVisibility(id: string, visible: boolean): Promise<void>;

  getCenter(): Promise<LngLat>;
  getZoom(): Promise<number>;
  getBearing(): Promise<number>;
  getBounds(): Promise<Bounds>;

  addImagery(spec: AddImageryArgs): Promise<void>;
  removeImagery(id: string): Promise<void>;
  listImagery(): Promise<ImageryInfo[]>;
  setTerrain(enabled: boolean, opts?: Omit<SetTerrainArgs, 'enabled'>): Promise<void>;
  setTime(opts: SetTimeArgs): Promise<void>;
  setCompare(opts: SetCompareArgs): Promise<void>;
  loadStory(url: string, chapter?: number | string): Promise<StoryInfo>;
  setStoryChapter(chapter: number | string): Promise<void>;

  on(event: EmbedEventName, cb: (payload: unknown) => void): () => void;
  off(event: EmbedEventName, cb: (payload: unknown) => void): void;
};

// ---------- Internal helpers ----------

const ORIGIN = pickOrigin(
  (document.currentScript as HTMLScriptElement | null)?.src,
  Array.from(document.getElementsByTagName('script'), (s) => s.src),
);

const DEFAULT_TIMEOUT_MS = 5000;

function uuid(): string {
  // RFC4122-ish v4. Good enough for correlation; not security-sensitive.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function resolveElement(el: string | HTMLElement): HTMLElement | null {
  return typeof el === 'string' ? document.querySelector(el) : el;
}

// ---------- Per-iframe controller ----------

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function createController(iframe: HTMLIFrameElement, expectedOrigin: string) {
  const pending = new Map<string, Pending>();
  const listeners = new Map<EmbedEventName, Set<(payload: unknown) => void>>();
  const preReadyQueue: { run: () => void; reject: (err: Error) => void }[] = [];
  let isReady = false;
  let destroyed = false;

  let readyResolve!: () => void;
  let readyReject!: (err: Error) => void;
  const readyPromise = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  // Swallow unhandled rejection if no caller awaits ready() before destroy.
  readyPromise.catch(() => {});

  function onMessage(ev: MessageEvent) {
    // Only accept messages from our iframe's window.
    if (ev.source !== iframe.contentWindow) return;
    if (!isProtocolMessage(ev.data)) return;
    // Loose origin check — strict equality fails for some sandboxed cases. We
    // already verified the source window above, which is the strong guarantee.
    if (expectedOrigin !== '*' && ev.origin && ev.origin !== expectedOrigin) return;

    const data = ev.data as ProtocolResponse | ProtocolEvent;

    if ('replyTo' in data && typeof data.replyTo === 'string') {
      const entry = pending.get(data.replyTo);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(data.replyTo);
      if (data.ok) {
        entry.resolve(data.result);
      } else {
        const err = data.error ?? { code: 'unknown', message: 'Unknown error' };
        entry.reject(makeEmbedError(err.code, err.message));
      }
      return;
    }

    if ('event' in data && typeof data.event === 'string') {
      const name = data.event as EmbedEventName;
      if (name === 'load' && !isReady) {
        isReady = true;
        readyResolve();
        const queued = preReadyQueue.splice(0);
        for (const { run } of queued) run();
      }
      const set = listeners.get(name);
      if (set) {
        for (const cb of Array.from(set)) {
          try {
            cb(data.payload);
          } catch (err) {
            console.error('[geojson.app embed] listener threw:', err);
          }
        }
      }
    }
  }

  window.addEventListener('message', onMessage);

  function call<T = unknown>(method: EmbedMethod, args?: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    if (destroyed) {
      return Promise.reject(makeEmbedError('destroyed', 'Embed instance has been destroyed'));
    }

    const dispatch = (): Promise<T> => {
      const target = iframe.contentWindow;
      if (!target) {
        return Promise.reject(makeEmbedError('detached', 'iframe is detached'));
      }
      return new Promise<T>((resolve, reject) => {
        const id = uuid();
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(makeEmbedError('timeout', `${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (v) => resolve(v as T),
          reject,
          timer,
        });
        const cmd: ProtocolCommand = {
          source: PROTOCOL_SOURCE,
          v: PROTOCOL_VERSION,
          id,
          method,
          args,
        };
        try {
          target.postMessage(cmd, expectedOrigin === '*' ? '*' : expectedOrigin);
        } catch (err) {
          clearTimeout(timer);
          pending.delete(id);
          reject(makeEmbedError('postmessage_failed', err instanceof Error ? err.message : String(err)));
        }
      });
    };

    if (isReady) return dispatch();

    // Buffer commands issued before the map fires `load`. Their timeout starts
    // when they are sent: a lazy iframe may not load until it is scrolled to.
    return new Promise<T>((resolve, reject) => {
      preReadyQueue.push({ run: () => dispatch().then(resolve, reject), reject });
    });
  }

  function on(event: EmbedEventName, cb: (payload: unknown) => void): () => void {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(cb);
    return () => off(event, cb);
  }

  function off(event: EmbedEventName, cb: (payload: unknown) => void): void {
    listeners.get(event)?.delete(cb);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    window.removeEventListener('message', onMessage);
    for (const entry of pending.values()) clearTimeout(entry.timer);
    for (const { reject } of [...pending.values(), ...preReadyQueue.splice(0)]) {
      reject(makeEmbedError('destroyed', 'Embed instance has been destroyed'));
    }
    pending.clear();
    listeners.clear();
    if (!isReady) readyReject(makeEmbedError('destroyed', 'Embed destroyed before ready'));
  }

  return { call, on, off, ready: () => readyPromise, destroy };
}

function makeEmbedError(code: string, message: string): Error & { code: string } {
  const err = new Error(`[geojson.app embed] ${message}`) as Error & { code: string };
  err.code = code;
  return err;
}

// ---------- create() ----------

function createEmbed(options: EmbedOptions): EmbedInstance {
  const container = resolveElement(options.element);
  if (!container) {
    throw new Error(`[geojson.app] Element not found: ${String(options.element)}`);
  }

  if (options.center && Math.abs(options.center[1]) > 90) {
    console.warn(`[geojson.app] Ignored center [${options.center.join(', ')}]: the order is [lng, lat] and lat must be within ±90`);
  }

  const iframe = document.createElement('iframe');
  iframe.src = buildEmbedUrl(options, ORIGIN, document.baseURI);
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  // Set separately: a value CSS rejects (a number, no unit) then leaves the default.
  if (options.width) iframe.style.width = options.width;
  if (options.height) iframe.style.height = options.height;
  iframe.style.border = 'none';
  iframe.style.display = 'block';
  iframe.setAttribute('allowfullscreen', '');
  iframe.setAttribute('allow', 'geolocation; clipboard-write');
  iframe.setAttribute('loading', 'lazy');
  iframe.title = 'GeoJSON.app Map';

  if (iframe.style.height.endsWith('%') && !container.style.minHeight && container.offsetHeight === 0) {
    container.style.minHeight = '400px';
  }

  container.appendChild(iframe);

  const controller = createController(iframe, ORIGIN);

  const instance: EmbedInstance = {
    iframe,
    destroy() {
      controller.destroy();
      iframe.remove();
    },
    ready: () => controller.ready(),

    flyTo: (args) => controller.call('flyTo', args).then(() => undefined),
    jumpTo: (args) => controller.call('jumpTo', args).then(() => undefined),
    fitBounds: (bounds, opts) =>
      controller.call('fitBounds', { bounds, ...(opts ?? {}) }).then(() => undefined),

    setTheme: (theme) => controller.call('setTheme', { theme }).then(() => undefined),
    setProjection: (projection) =>
      controller.call('setProjection', { projection }).then(() => undefined),

    setGeoJSON: (data) => controller.call('setGeoJSON', { data }).then(() => undefined),
    addLayer: (spec) => controller.call('addLayer', spec).then(() => undefined),
    removeLayer: (id) => controller.call('removeLayer', { id }).then(() => undefined),
    clearLayers: () => controller.call('clearLayers').then(() => undefined),
    listLayers: () => controller.call<LayerInfo[]>('listLayers'),
    setLayerVisibility: (id, visible) =>
      controller.call('setLayerVisibility', { id, visible }).then(() => undefined),

    getCenter: () => controller.call<LngLat>('getCenter'),
    getZoom: () => controller.call<number>('getZoom'),
    getBearing: () => controller.call<number>('getBearing'),
    getBounds: () => controller.call<Bounds>('getBounds'),

    addImagery: (spec) => controller.call('addImagery', spec).then(() => undefined),
    removeImagery: (id) => controller.call('removeImagery', { id }).then(() => undefined),
    listImagery: () => controller.call<ImageryInfo[]>('listImagery'),
    setTerrain: (enabled, opts) =>
      controller.call('setTerrain', { enabled, ...(opts ?? {}) }).then(() => undefined),
    setTime: (opts) => controller.call('setTime', opts).then(() => undefined),
    setCompare: (opts) => controller.call('setCompare', opts).then(() => undefined),
    // Stories fetch several layers — allow longer than the default timeout.
    loadStory: (url, chapter) =>
      controller.call<StoryInfo>('loadStory', { url: resolveStoryOnHost(url, document.baseURI), chapter }, 60_000),
    setStoryChapter: (chapter) => controller.call('setStoryChapter', { chapter }).then(() => undefined),

    on: (event, cb) => controller.on(event, cb),
    off: (event, cb) => controller.off(event, cb),
  };

  return instance;
}

// ---------- Public API — queued command + return-value pattern ----------

type Command = ['create', EmbedOptions];
type QueuedFn = {
  // The runtime function can be called as a command tag OR return an
  // EmbedInstance when invoked synchronously with ("create", opts).
  (...args: Command): EmbedInstance;
  q?: Command[];
  _instances?: Map<string | HTMLElement, EmbedInstance>;
};

function processCommand(args: Command): EmbedInstance | undefined {
  const [action, options] = args;
  if (action === 'create') {
    const instance = createEmbed(options);
    const api = (window as unknown as Record<string, unknown>).GeoJSONApp as QueuedFn;
    if (!api._instances) api._instances = new Map();
    api._instances.set(options.element, instance);
    return instance;
  }
  return undefined;
}

function init() {
  const existing = (window as unknown as Record<string, unknown>).GeoJSONApp as QueuedFn | undefined;
  const queue = existing?.q || [];

  const api: QueuedFn = function (...args: Command) {
    return processCommand(args) as EmbedInstance;
  };
  api.q = [];
  api._instances = existing?._instances || new Map();
  (window as unknown as Record<string, unknown>).GeoJSONApp = api;

  for (const cmd of queue) {
    processCommand(cmd);
  }
}

init();
