import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSourceProvider } from '@/extensions/sources/registry';
import { geojsonDataProvider, geojsonTextProvider, geojsonUrlProvider } from '@/extensions/sources/builtin/geojson';
import { useLayersStore } from '@/state/layers-store';
import { useStoryStore } from '@/state/story-store';
import { closeStory, loadStory } from '@/stories';
import { importData } from './import-data';

for (const p of [geojsonDataProvider, geojsonTextProvider, geojsonUrlProvider]) registerSourceProvider(p);

const point = { type: 'Feature', geometry: { type: 'Point', coordinates: [85, 27] }, properties: {} };
const STORY = {
  version: 1,
  title: 'Demo',
  layers: [{ id: 'places', type: 'geojson', name: 'Places', url: 'places.geojson' }],
  chapters: [{ id: 'intro', title: 'Intro', body: '', camera: { center: [85, 27], zoom: 7 }, layers: ['places'] }],
};
const files: Record<string, unknown> = {
  'https://geojson.app/s/story.json': STORY,
  'https://geojson.app/s/places.geojson': point,
};

/** Links whose response the test sends itself: `answer.get(url)!(body)`. */
let answer: Map<string, (body: unknown, status?: number) => void>;
const link = (name: string) => importData({ kind: 'url', url: `https://slow.example/${name}.geojson` }, { source: 'url' });
const reply = (name: string, body: unknown = point, status = 200) => answer.get(`https://slow.example/${name}.geojson`)!(body, status);
const layerNames = () => useLayersStore.getState().layers.map((l) => l.name);
const openStory = () => loadStory('https://geojson.app/s/story.json');

beforeEach(() => {
  answer = new Map();
  vi.stubGlobal('fetch', vi.fn((url: string) =>
    url in files
      ? Promise.resolve(new Response(JSON.stringify(files[url])))
      : new Promise((resolve) =>
          answer.set(url, (body, status = 200) => resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))),
        ),
  ));
});

afterEach(async () => {
  await closeStory();
  useLayersStore.getState().clearLayers();
  vi.unstubAllGlobals();
});

describe('overlapping imports', () => {
  it('drops an older import that finishes after a newer one', async () => {
    const a = link('a');
    const b = link('b');
    reply('b');
    await expect(b).resolves.toMatchObject({ name: 'b' });
    reply('a');
    await expect(a).resolves.toBeNull();
    expect(layerNames()).toEqual(['b']);
  });

  it('does not report the failure of an import that was already replaced', async () => {
    const a = link('a');
    const b = link('b');
    reply('b');
    await b;
    reply('a', {}, 404);
    await expect(a).resolves.toBeNull();
  });

  it('still applies the older import when the newer one failed', async () => {
    const a = link('a');
    const b = link('b');
    reply('b', '{ not json');
    await expect(b).rejects.toThrow(SyntaxError);
    reply('a');
    await a;
    expect(layerNames()).toEqual(['a']);
  });

  it('drops an import when a story was opened after it started', async () => {
    const a = link('a');
    await openStory();
    reply('a');
    await expect(a).resolves.toBeNull();
    expect(useStoryStore.getState().status).toBe('ready');
    expect(layerNames()).toEqual(['Places']);
  });
});

describe('an import that finishes while a story is opening', () => {
  /** A story whose document the test answers; `false` once it has failed. */
  const slowStory = async () => {
    const opened = loadStory('https://slow.example/story.geojson').then(() => true, () => false);
    await vi.waitFor(() => expect(answer.has('https://slow.example/story.geojson')).toBe(true));
    return opened;
  };
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each([['an empty map', false], ['an open story', true]])('is applied over %s when that story fails', async (_, storyOpen) => {
    if (storyOpen) await openStory();
    const a = link('a');
    const opening = Promise.resolve().then(slowStory);
    await vi.waitFor(() => expect(useStoryStore.getState().status).toBe('loading'));
    reply('a');
    await turn();
    expect(layerNames()).toEqual(storyOpen ? ['Places'] : []); // not before the story's fate is known
    reply('story', 'gone', 404);
    await expect(opening).resolves.toBe(false);
    await expect(a).resolves.toMatchObject({ name: 'a' });
    expect(layerNames()).toEqual(['a']);
  });

  it('is dropped when that story opens', async () => {
    const a = link('a');
    const opening = Promise.resolve().then(slowStory);
    await vi.waitFor(() => expect(useStoryStore.getState().status).toBe('loading'));
    reply('a');
    await turn();
    reply('story', { ...STORY, layers: [], chapters: [{ ...STORY.chapters[0], layers: [] }] });
    await expect(opening).resolves.toBe(true);
    await expect(a).resolves.toBeNull();
    expect(useStoryStore.getState().status).toBe('ready');
    expect(layerNames()).toEqual([]);
  });

  it('is reported when both fail', async () => {
    const a = link('a').catch((err: unknown) => err);
    const opening = Promise.resolve().then(slowStory);
    await vi.waitFor(() => expect(useStoryStore.getState().status).toBe('loading'));
    reply('a', '{ not json');
    await turn();
    reply('story', 'gone', 404);
    await opening;
    await expect(a).resolves.toBeInstanceOf(SyntaxError);
  });
});

describe('importing over an open story', () => {
  it('is applied when another story was tried but failed to open', async () => {
    await openStory();
    const a = link('a');
    const other = loadStory('https://slow.example/broken.geojson').catch(() => 'failed');
    await vi.waitFor(() => reply('broken', 'gone', 404));
    await expect(other).resolves.toBe('failed');
    reply('a');
    await expect(a).resolves.toMatchObject({ name: 'a' });
    expect(layerNames()).toEqual(['a']);
  });

  it('closes the story once the data is there', async () => {
    await openStory();
    const a = link('a');
    expect(useStoryStore.getState().status).toBe('ready');
    reply('a');
    await a;
    expect(useStoryStore.getState().status).toBe('idle');
    expect(layerNames()).toEqual(['a']);
  });

  it.each([
    ['invalid JSON', '{ not json'],
    ['another JSON document', { hello: 'world' }],
    ['a collection without features', { type: 'FeatureCollection' }],
  ])('keeps the story when the file is %s', async (_, body) => {
    await openStory();
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    await expect(importData({ kind: 'text', text }, { source: 'file_upload' })).rejects.toThrow();
    expect(useStoryStore.getState()).toMatchObject({ status: 'ready', story: { title: 'Demo' } });
    expect(layerNames()).toEqual(['Places']);
  });
});
