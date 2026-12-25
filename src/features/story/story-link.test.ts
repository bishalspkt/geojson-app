import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoryDocument } from '@/types';
import { useStoryStore } from '@/state/story-store';
import { storyLink, syncStoryLink } from './story-link';

const story = { title: 'Demo', chapters: [{ id: 'intro' }, { id: 'flow' }] } as unknown as StoryDocument;
const url = 'https://geojson.app/stories/demo/story.json';

describe('storyLink', () => {
  const open = { status: 'ready', url, story, chapterIndex: 1 } as const;
  const none = { url: null, story: null, chapterIndex: 0 };

  it('names the open story and chapter, keeping other parameters', () => {
    expect(storyLink('https://geojson.app/', open)).toBe('https://geojson.app/?story=demo&chapter=flow');
    expect(storyLink('https://geojson.app/?geojson=/a.json&story=x&chapter=y', open)).toBe(
      'https://geojson.app/?geojson=/a.json&story=demo&chapter=flow',
    );
  });

  it('drops the story once it is closed, and only then', () => {
    const href = 'https://geojson.app/?story=demo&chapter=flow';
    expect(storyLink(href, { status: 'idle', ...none })).toBe('https://geojson.app/');
    expect(storyLink(href, { status: 'loading', ...none })).toBe(href);
    expect(storyLink(href, { status: 'error', ...none })).toBe(href);
  });
});

describe('syncStoryLink', () => {
  let href: string;
  let stop: () => void;

  beforeEach(() => {
    useStoryStore.getState().close();
    href = 'https://geojson.app/?story=demo&chapter=flow';
    vi.stubGlobal('window', {
      location: { get href() { return href; } },
      history: { state: null, replaceState: (_: unknown, __: string, next: string) => (href = next) },
    });
    stop = syncStoryLink();
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
  });

  it('keeps the link the page was opened with until its story closes', () => {
    const link = href;
    useStoryStore.getState().setLoading();
    expect(href).toBe(link);
    useStoryStore.getState().setChapterIndex(1);
    useStoryStore.getState().setReady(story, url);
    expect(href).toBe(link);
    useStoryStore.getState().setChapterIndex(0);
    expect(href).toBe('https://geojson.app/?story=demo&chapter=intro');
    useStoryStore.getState().close();
    expect(href).toBe('https://geojson.app/');
  });
});
