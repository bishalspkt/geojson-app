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
  Array.from(document.querySelectorAll<HTMLScriptElement>('script[type=module]'), (s) => s.src),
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

/** A command without an answer yet, sent or still waiting for the map. */
interface Pending {
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

function createController(iframe: HTMLIFrameElement, expectedOrigin: string) {
  const pending = new Map<string, Pending>();
  const listeners = new Map<EmbedEventName, Set<(payload: unknown) => void>>();
  const preReadyQueue: (() => void)[] = [];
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
        for (const send of preReadyQueue.splice(0)) send();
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

    const id = uuid();
    const entry = {} as Pending;
    const promise = new Promise<T>((resolve, reject) => {
      entry.resolve = (v) => resolve(v as T);
      entry.reject = reject;
    });
    entry.promise = promise;
    pending.set(id, entry);

    const fail = (code: string, message: string) => {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(makeEmbedError(code, message));
    };
    const send = () => {
      const target = iframe.contentWindow;
      if (!target) return fail('detached', 'iframe is detached');
      entry.timer = setTimeout(() => fail('timeout', `${method} timed out after ${timeoutMs}ms`), timeoutMs);
      const cmd: ProtocolCommand = { source: PROTOCOL_SOURCE, v: PROTOCOL_VERSION, id, method, args };
      try {
        target.postMessage(cmd, expectedOrigin === '*' ? '*' : expectedOrigin);
      } catch (err) {
        fail('postmessage_failed', err instanceof Error ? err.message : String(err));
      }
    };

    // Commands issued before the map fires `load` wait for it. Their timeout starts
    // when they are sent: a lazy iframe may not load until it is scrolled to.
    if (isReady) send();
    else preReadyQueue.push(send);
    return promise;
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
    preReadyQueue.length = 0;
    for (const { promise, reject, timer } of pending.values()) {
      clearTimeout(timer);
      // The host removed the map itself, so commands it didn't wait for are not "Uncaught" errors.
      promise.catch(() => {});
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
  // `auto` would be the browser's 300×150 for iframes; it means "fill the container" here.
  if (options.width && options.width !== 'auto') iframe.style.width = options.width;
  if (options.height && options.height !== 'auto') iframe.style.height = options.height;
  // Never larger than a container that has a size of its own: it would be cropped.
  iframe.style.maxWidth = iframe.style.maxHeight = '100%';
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

    flyTo: (args) => controller.call<void>('flyTo', args),
    jumpTo: (args) => controller.call<void>('jumpTo', args),
    fitBounds: (bounds, opts) =>
      controller.call<void>('fitBounds', { bounds, ...(opts ?? {}) }),

    setTheme: (theme) => controller.call<void>('setTheme', { theme }),
    setProjection: (projection) =>
      controller.call<void>('setProjection', { projection }),

    setGeoJSON: (data) => controller.call<void>('setGeoJSON', { data }),
    addLayer: (spec) => controller.call<void>('addLayer', spec),
    removeLayer: (id) => controller.call<void>('removeLayer', { id }),
    clearLayers: () => controller.call<void>('clearLayers'),
    listLayers: () => controller.call<LayerInfo[]>('listLayers'),
    setLayerVisibility: (id, visible) =>
      controller.call<void>('setLayerVisibility', { id, visible }),

    getCenter: () => controller.call<LngLat>('getCenter'),
    getZoom: () => controller.call<number>('getZoom'),
    getBearing: () => controller.call<number>('getBearing'),
    getBounds: () => controller.call<Bounds>('getBounds'),

    addImagery: (spec) => controller.call<void>('addImagery', spec),
    removeImagery: (id) => controller.call<void>('removeImagery', { id }),
    listImagery: () => controller.call<ImageryInfo[]>('listImagery'),
    setTerrain: (enabled, opts) =>
      controller.call<void>('setTerrain', { enabled, ...(opts ?? {}) }),
    setTime: (opts) => controller.call<void>('setTime', opts),
    setCompare: (opts) => controller.call<void>('setCompare', opts),
    // Stories fetch several layers — allow longer than the default timeout.
    loadStory: (url, chapter) =>
      controller.call<StoryInfo>('loadStory', { url: resolveStoryOnHost(url, document.baseURI), chapter }, 60_000),
    setStoryChapter: (chapter) => controller.call<void>('setStoryChapter', { chapter }),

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
