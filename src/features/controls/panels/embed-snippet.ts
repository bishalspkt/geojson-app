const ORIGIN = 'https://geojson.app';

/** What the generated embed code reproduces. */
export interface EmbedView {
  center: [number, number];
  zoom: number;
  theme: string;
  projection: string;
  /** A story slug, site path or URL. It can come from a link someone else wrote, so it is never trusted as code. */
  story: string | null;
}

/** A JavaScript string literal that can't end the `<script>` it is written in. */
const literal = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c');

/** Embed code using the JavaScript SDK. */
export function scriptSnippet({ center, zoom, theme, projection, story }: EmbedView): string {
  return `<div id="map" style="width:100%;height:480px"></div>
<script src="${ORIGIN}/embed.js"></script>
<script>
  GeoJSONApp("create", {
    element: "#map",
    ${story ? `story: ${literal(story)}` : 'geojson: "https://example.com/data.geojson"'},
    center: [${center.join(', ')}],
    zoom: ${zoom},
    theme: ${literal(theme)},
    projection: ${literal(projection)},
    chrome: "minimal",
  });
</script>`;
}

/** Embed code as a plain iframe. */
export function iframeSnippet({ center, zoom, theme, projection, story }: EmbedView): string {
  const params = new URLSearchParams({ embed: '1', center: center.join(','), zoom: String(zoom), theme, projection });
  if (story) params.set('story', story);
  return `<iframe src="${ORIGIN}/?${params.toString()}"
  width="100%" height="480" style="border:0;border-radius:12px"
  loading="lazy" allow="fullscreen; clipboard-write" title="Map"></iframe>`;
}
