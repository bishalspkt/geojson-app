import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSource } from '@/extensions/sources/registry';
import { registerBuiltinExtensions } from '@/extensions';
import { loadStory } from '@/stories/loader';
import { readTextLimited } from './read-text';

const MB = 1024 * 1024;

/** A response that never ends, like a stream or a small gzip file that unpacks to gigabytes. */
function endless() {
  const state = { sent: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.sent += MB;
      controller.enqueue(new Uint8Array(MB).fill(32));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { response: new Response(body), state };
}

describe('readTextLimited', () => {
  it('returns the text, with characters split across chunks intact and no byte order mark', async () => {
    const bytes = new TextEncoder().encode('\uFEFF{"name":"काठमाडौं"}');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    await expect(readTextLimited(new Response(body), MB, 'the file')).resolves.toBe('{"name":"काठमाडौं"}');
    await expect(readTextLimited(new Response(null), MB, 'the file')).resolves.toBe('');
  });

  it('stops an endless download just past the limit', async () => {
    const { response, state } = endless();
    await expect(readTextLimited(response, 5 * MB, 'the file')).rejects.toThrow('the file is larger than 5 MB');
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThanOrEqual(8 * MB);
  });

  it('counts bytes, up to and including the limit', async () => {
    await expect(readTextLimited(new Response('x'.repeat(MB)), MB, 'the file')).resolves.toHaveLength(MB);
    await expect(readTextLimited(new Response('é'.repeat(MB / 2 + 1)), MB, 'the file')).rejects.toThrow('larger than 1 MB');
  });

  it('refuses a declared size over the limit without reading', async () => {
    const { response, state } = endless();
    const declared = new Response(response.body, { headers: { 'content-length': String(6 * MB) } });
    await expect(readTextLimited(declared, 5 * MB, 'the file')).rejects.toThrow('larger than 5 MB');
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThanOrEqual(MB);
  });
});

describe('downloads from links', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cut off data after 25 MB and story documents after 5 MB', async () => {
    registerBuiltinExtensions();
    for (const [load, message] of [
      [() => loadSource({ kind: 'url', url: 'https://host.example/endless.geojson' }), 'the file is larger than 25 MB'],
      [() => loadStory('https://host.example/story.json'), 'the story is larger than 5 MB'],
    ] as const) {
      const { response, state } = endless();
      vi.stubGlobal('fetch', async () => response);
      await expect(load()).rejects.toThrow(message);
      expect(state.cancelled).toBe(true);
    }
  });
});
