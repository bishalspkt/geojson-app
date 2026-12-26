/**
 * Product analytics, kept off the critical path: it loads once the map has
 * finished its first render, and events fired before then are queued.
 *
 * What is sent: page views, web vitals and the explicit `track()` events. What
 * must never be sent: anything about a visitor's data — file contents, file,
 * feature and dataset names, search text, exact coordinates — or the page's
 * query string (a `?geojson=` link can carry a signed URL). So PostHog's
 * recording and autocapture are off, URLs are cut down before they leave, and
 * Google Analytics sees the page view with a fixed title and address.
 *
 * PostHog needs a token at build time. Google Analytics runs on geojson.app, or
 * wherever `VITE_PUBLIC_GA_ID` is set, and never inside embeds.
 *
 *   track('timeline_played', { span_ms })   // event names: <noun>_<verb>
 */

import type { CaptureResult, PostHog, PostHogConfig } from 'posthog-js';
import { afterMapIdle } from './after-map-idle';

type Props = Record<string, unknown>;
interface Client {
  capture(event: string, props?: Props): void;
}

const POSTHOG_TOKEN: string | undefined = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN;
const POSTHOG_HOST: string | undefined = import.meta.env.VITE_PUBLIC_POSTHOG_HOST;

const MAX_QUEUE = 50;
let client: Client | null = null;
let queue: [string, Props | undefined][] = [];
let started = false;

export function track(event: string, props?: Props): void {
  if (client) client.capture(event, props);
  else if (POSTHOG_TOKEN && queue.length < MAX_QUEUE) queue.push([event, props]);
}

/** Roughly where the map is, as event properties: whole degrees (~100 km), never an exact position. */
export function mapRegion(center: { lng: number; lat: number } | undefined): Props {
  return {
    map_center_lat: center ? Math.round(center.lat) : null,
    map_center_lng: center ? Math.round(center.lng) : null,
  };
}

/** What may be sent of a URL: ours without query and hash, only the origin of anyone else's. */
export function publicUrl(raw: string, appOrigin: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return url.protocol;
  return url.origin === appOrigin ? url.origin + url.pathname : url.origin;
}

/** The parts of the entry URL and referrer PostHog may repeat on later events; its other `$session_entry_*` are query parameters. */
const ENTRY_PROPS = new Set(['url', 'current_url', 'host', 'pathname', 'referrer', 'referring_domain', 'search_engine']);

/** `utm_term`, `gclid`, `msclkid` and the like: a tab opened before `save_campaign_params` was off still has them. */
const CAMPAIGN_KEY = /^(?:utm_\w+|\w*clk?id|gclsrc|gad_source|[gw]braid|li_fat_id|igshid|rdt_cid|epik|_kx|mc_cid)$/;

/** The document title names the dataset or story; `ph_keyword` is a search engine query. */
function isPrivateKey(key: string): boolean {
  const entry = /^\$(?:session_entry|initial)_(.+)$/.exec(key);
  return entry ? !ENTRY_PROPS.has(entry[1]) : key === 'title' || key === 'ph_keyword' || CAMPAIGN_KEY.test(key);
}

function redact(value: unknown, appOrigin: string): unknown {
  const text = (s: string) => (/^(?:https?|blob|data|file):/i.test(s) ? publicUrl(s, appOrigin) : s);
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, appOrigin));
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isPrivateKey(key))
      .map(([key, v]) => [text(key), redact(v, appOrigin)]),
  );
}

/** A PostHog event without the page's query string, title or campaign parameters. */
export function redactEvent(event: CaptureResult, appOrigin: string): CaptureResult {
  const out = { ...event };
  for (const part of ['properties', '$set', '$set_once'] as const) {
    if (event[part]) out[part] = redact(event[part], appOrigin) as CaptureResult['properties'];
  }
  return out;
}

/**
 * Everything PostHog can record by itself is off here rather than in the
 * project's settings: those are fetched at run time, remembered in the
 * visitor's browser, and nobody reviewing this code can see them. For the same
 * reason the settings and feature flags are not requested at all (the flags
 * request would also carry the entry URL, past `before_send`).
 */
export const POSTHOG_OPTIONS: Partial<PostHogConfig> = {
  defaults: '2026-01-30',
  autocapture: false,
  rageclick: false,
  capture_dead_clicks: false,
  capture_heatmaps: false,
  capture_exceptions: false,
  disable_session_recording: true,
  disable_surveys: true,
  disable_product_tours: true,
  disable_conversations: true,
  save_campaign_params: false,
  advanced_disable_flags: true,
  disable_external_dependency_loading: true,
  // Attribution would add the URLs and selectors of the elements involved.
  capture_performance: { web_vitals: true, web_vitals_attribution: false, network_timing: false },
  before_send: (event) => event && redactEvent(event, window.location.origin),
};

/**
 * PostHog also keeps the entry URL and referrer in the browser, in a cookie for
 * a year. Cut those down like the events, including what older versions left.
 */
function redactStored(posthog: PostHog) {
  for (const store of [posthog.persistence, posthog.sessionPersistence]) {
    for (const [key, value] of Object.entries(store?.props ?? {})) {
      const clean = redact({ [key]: value }, window.location.origin) as Props;
      if (!(key in clean)) store?.unregister(key);
      else if (JSON.stringify(clean[key]) !== JSON.stringify(value)) store?.register(clean);
    }
  }
}

async function loadPostHog(token: string) {
  // The second import registers the web vitals observers, which PostHog would otherwise fetch as a remote script.
  const [{ default: posthog }] = await Promise.all([import('posthog-js'), import('posthog-js/dist/web-vitals')]);
  posthog.init(token, { ...POSTHOG_OPTIONS, api_host: POSTHOG_HOST });
  // Older versions left some; it stores more when a session starts and when it captures an event.
  redactStored(posthog);
  posthog.onSessionId(() => redactStored(posthog));
  posthog.on('eventCaptured', () => redactStored(posthog));
  client = posthog;
  for (const [event, props] of queue) posthog.capture(event, props);
  queue = [];
}

/** The site's own property only on the site itself, so forks, previews and local builds don't report to it. */
export function googleAnalyticsId(hostname: string, configured: string | undefined): string | undefined {
  return configured ?? (hostname === 'geojson.app' ? 'G-KVWM508D61' : undefined);
}

function loadGoogleAnalytics(id: string) {
  const w = window as unknown as Record<string, unknown> & { dataLayer: unknown[]; gtag: (...args: unknown[]) => void };
  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag() {
    // gtag.js reads the `arguments` object, not an array.
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer.push(arguments);
  };
  const { href, origin } = window.location;
  w.gtag('js', new Date());
  w.gtag('config', id, {
    send_page_view: false,
    page_location: publicUrl(href, origin),
    page_referrer: publicUrl(document.referrer, origin),
    page_title: 'geojson.app',
  });
  // Then opt out: the property's "enhanced measurement" would go on to report the
  // links people click (which can come from their data), the forms they fill in and
  // the full address on every history change, whatever `config` says.
  const optOut = () => {
    w[`ga-disable-${id}`] = true;
  };
  w.gtag('event', 'page_view', { send_to: id, event_callback: optOut, event_timeout: 2000 });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
}

/** Start analytics once the app has rendered. Idempotent. */
export function startAnalytics({ embed }: { embed: boolean }): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  // After the first complete map render, so analytics never competes with it for bandwidth.
  afterMapIdle(() => {
    const gaId = googleAnalyticsId(window.location.hostname, import.meta.env.VITE_PUBLIC_GA_ID);
    if (gaId && !embed) loadGoogleAnalytics(gaId);
    if (!POSTHOG_TOKEN) return;
    loadPostHog(POSTHOG_TOKEN).catch(() => {
      queue = []; // blocked by an extension or offline — analytics is best-effort
    });
  });
}
