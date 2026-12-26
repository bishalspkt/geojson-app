import { describe, expect, it } from 'vitest';
import { buildEmbedUrl, pickOrigin, resolveStoryOnHost } from './embed-url';

const SDK = 'https://geojson.app/embed.js';
const INSTAGRAM = 'https://www.instagram.com/embed.js';

describe('pickOrigin', () => {
  it("is the running script's origin, whatever other embed.js files are on the page", () => {
    expect(pickOrigin(SDK, [SDK, INSTAGRAM])).toBe('https://geojson.app');
    expect(pickOrigin('http://localhost:5173/embed.js?v=2', [SDK, INSTAGRAM])).toBe('http://localhost:5173');
  });

  it('uses the default origin when the SDK runs from a bundle', () => {
    expect(pickOrigin('https://host.example/assets/app.js', [INSTAGRAM])).toBe('https://geojson.app');
    expect(pickOrigin(null, ['https://host.example/assets/app.js'])).toBe('https://geojson.app');
  });

  it('without a current script, prefers geojson.app over other embed.js files', () => {
    expect(pickOrigin(null, [SDK, INSTAGRAM])).toBe('https://geojson.app');
    expect(pickOrigin('', ['', SDK, INSTAGRAM])).toBe('https://geojson.app');
  });

  it('without a current script, still finds a self-hosted copy', () => {
    expect(pickOrigin(null, ['http://localhost:5173/embed.js', 'https://host.example/my-embed.js.map'])).toBe('http://localhost:5173');
    expect(pickOrigin(null, ['https://host.example/app.js'])).toBe('https://geojson.app');
  });
});

describe('buildEmbedUrl', () => {
  const geojsonParam = (geojson: string, hostUrl = 'https://host.example/blog/post.html') =>
    new URL(buildEmbedUrl({ element: '#map', geojson }, 'https://geojson.app', hostUrl)).searchParams.get('geojson');

  it('resolves a relative geojson URL against the host page', () => {
    expect(geojsonParam('/data.geojson')).toBe('https://host.example/data.geojson');
    expect(geojsonParam('data.geojson')).toBe('https://host.example/blog/data.geojson');
    expect(geojsonParam('//cdn.example/data.geojson')).toBe('https://cdn.example/data.geojson');
  });

  it('leaves absolute URLs, and anything that cannot be resolved, as given', () => {
    const url = 'https://assets.example/a/b.geojson?token=x&y=1#frag';
    expect(geojsonParam(url)).toBe(url);
    expect(geojsonParam('/data.geojson', 'about:blank')).toBe('/data.geojson');
  });

  it("keeps paths to the app's own files, which hosts have always been able to use", () => {
    expect(geojsonParam('/samples/cities.geojson')).toBe('/samples/cities.geojson');
    expect(geojsonParam('/stories/bhotekoshi-2026/data/river.geojson')).toBe('/stories/bhotekoshi-2026/data/river.geojson');
  });

  it('takes URL objects, as before', () => {
    const url = new URL('https://cdn.example/story.json') as unknown as string;
    const params = new URL(buildEmbedUrl({ element: '#map', geojson: url, story: url }, 'https://geojson.app', 'https://host.example/')).searchParams;
    expect([params.get('geojson'), params.get('story')]).toEqual(['https://cdn.example/story.json', 'https://cdn.example/story.json']);
    expect(resolveStoryOnHost(url, 'https://host.example/')).toBe('https://cdn.example/story.json');
    expect(resolveStoryOnHost(undefined as unknown as string, 'https://host.example/')).toBeUndefined();
  });

  it('leaves built-in stories alone and resolves other relative story URLs against the host page', () => {
    const story = (ref: string) =>
      new URL(buildEmbedUrl({ element: '#map', story: ref }, 'https://geojson.app', 'https://host.example/blog/')).searchParams.get('story');
    expect(story('bhotekoshi-2026')).toBe('bhotekoshi-2026');
    // What the app's Embed panel generated before stories had short names.
    expect(story('/stories/bhotekoshi-2026/story.json')).toBe('/stories/bhotekoshi-2026/story.json');
    expect(story('/trip/story.json')).toBe('https://host.example/trip/story.json');
    expect(story('trip/story.json')).toBe('https://host.example/blog/trip/story.json');
    expect(story('https://cdn.example/story.json')).toBe('https://cdn.example/story.json');
  });
});
