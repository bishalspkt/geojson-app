import { PROTOCOL_SOURCE, PROTOCOL_VERSION, type ProtocolEvent } from '@/integrations/embed/protocol';
import { isChunkLoadError } from '@/lib/chunk-error';

/** What to tell someone whose map didn't start: only blame the connection when a download failed. */
export function startFailureMessage(err: unknown): string {
  const error = err instanceof Error ? err : new Error(String(err));
  if (isChunkLoadError(error)) return "The map couldn't load. Check your connection and reload the page.";
  // MapLibre's GPUInitializationError (this module must not import MapLibre to test for it).
  if (/webgl/i.test(error.message)) return "The map couldn't start: WebGL 2 is turned off or not supported in this browser.";
  return `The map couldn't start: ${error.message}`;
}

/**
 * Tell the page that embeds us why the map won't answer: without the map or the
 * command bridge, the `load` event it waits for never comes.
 */
export function reportStartFailure(message: string, where: 'map' | 'bridge'): void {
  if (window.parent === window) return;
  const event: ProtocolEvent = {
    source: PROTOCOL_SOURCE,
    v: PROTOCOL_VERSION,
    event: 'error',
    payload: { code: 'load_failed', message, where },
  };
  // The host's origin is unknown until its first command; nothing here is private.
  window.parent.postMessage(event, '*');
}
