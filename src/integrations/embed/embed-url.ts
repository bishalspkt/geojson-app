import { isStorySlug } from '@/stories/ref';
import type { EmbedOptions } from './sdk';

/** Pure URL helpers for the host-page SDK (sdk.ts), kept apart so they can be tested without a page. */

const DEFAULT_ORIGIN = 'https://geojson.app';

/** Origin of a script that is served as `…/embed.js`, else null. */
function embedScriptOrigin(src: string): string | null {
  try {
    const url = new URL(src);
    return url.pathname.endsWith('/embed.js') ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Where the SDK was loaded from, which is where its iframes live.
 * `currentSrc` is the running script (classic scripts, async included). Other
 * vendors ship an `embed.js` too, so the page's script tags are only searched
 * when the browser doesn't say which one is running (module scripts).
 */
export function pickOrigin(currentSrc: string | null | undefined, scriptSrcs: string[]): string {
  if (currentSrc) return embedScriptOrigin(currentSrc) ?? DEFAULT_ORIGIN;
  const origins = scriptSrcs.map(embedScriptOrigin).filter((o) => o !== null);
  return origins.includes(DEFAULT_ORIGIN) ? DEFAULT_ORIGIN : (origins.pop() ?? DEFAULT_ORIGIN);
}

/** The iframe lives on another origin, so relative URLs have to be resolved on the host page. */
function resolveOnHost(url: string, hostUrl: string): string {
  try {
    return new URL(url, hostUrl).href;
  } catch {
    return url;
  }
}

/**
 * Built-in stories go by name or by their `/stories/…` path on geojson.app
 * (the app's Embed panel has handed out both); anything else is the host's.
 */
export function resolveStoryOnHost(ref: string, hostUrl: string): string {
  return isStorySlug(ref) || ref.startsWith('/stories/') ? ref : resolveOnHost(ref, hostUrl);
}

export function buildEmbedUrl(options: EmbedOptions, origin: string, hostUrl: string): string {
  const params = new URLSearchParams();
  params.set('embed', '1');

  if (options.center) params.set('center', options.center.join(','));
  if (options.zoom != null) params.set('zoom', String(options.zoom));
  if (options.theme) params.set('theme', options.theme);
  if (options.projection) params.set('projection', options.projection);
  if (options.geojson) params.set('geojson', resolveOnHost(options.geojson, hostUrl));
  if (options.interactive === false) params.set('interactive', 'false');

  if (options.chrome) {
    params.set('chrome', options.chrome);
  } else if (options.controls) {
    // Legacy back-compat: controls=true → chrome=full
    params.set('controls', 'true');
  }
  if (options.attribution) params.set('attribution', options.attribution);
  if (options.story) params.set('story', resolveStoryOnHost(options.story, hostUrl));
  if (options.chapter != null) params.set('chapter', String(options.chapter));

  return `${origin}/?${params.toString()}`;
}
