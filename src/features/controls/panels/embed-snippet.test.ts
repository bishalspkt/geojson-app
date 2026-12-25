import { describe, expect, it } from 'vitest';
import { iframeSnippet, scriptSnippet, type EmbedView } from './embed-snippet';

const VIEW: EmbedView = { center: [85.3, 27.7], zoom: 9, theme: 'dark', projection: 'globe', story: null };

describe('scriptSnippet', () => {
  it('writes the current view and an example data URL', () => {
    expect(scriptSnippet(VIEW)).toBe(`<div id="map" style="width:100%;height:480px"></div>
<script src="https://geojson.app/embed.js"></script>
<script>
  GeoJSONApp("create", {
    element: "#map",
    geojson: "https://example.com/data.geojson",
    center: [85.3, 27.7],
    zoom: 9,
    theme: "dark",
    projection: "globe",
    chrome: "minimal",
  });
</script>`);
  });

  it('writes the open story as a readable string', () => {
    expect(scriptSnippet({ ...VIEW, story: 'https://example.org/s/story.json?a=1&b=2' })).toContain(
      '    story: "https://example.org/s/story.json?a=1&b=2",\n',
    );
  });

  it('never lets a story address end the string or the script', () => {
    const story = `x"</script><script src="https://host.example/evil.js"></script><!--\\`;
    const code = scriptSnippet({ ...VIEW, story });
    expect(code.match(/<script/g)).toHaveLength(2);
    expect(code.match(/<\/script>/g)).toHaveLength(2);
    expect(code).not.toContain('<!--');
    const literal = /^ {4}story: (.*),$/m.exec(code)?.[1] ?? '';
    expect(JSON.parse(literal)).toBe(story);
  });
});

describe('iframeSnippet', () => {
  it('keeps a hostile story address inside the src attribute', () => {
    const story = `x"><script>alert(1)</script>`;
    const code = iframeSnippet({ ...VIEW, story });
    expect(code).not.toContain('<script');
    const src = /src="([^"]*)"/.exec(code)?.[1] ?? '';
    expect(Object.fromEntries(new URL(src).searchParams)).toEqual({
      embed: '1',
      center: '85.3,27.7',
      zoom: '9',
      theme: 'dark',
      projection: 'globe',
      story,
    });
  });
});
