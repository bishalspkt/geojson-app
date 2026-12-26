# Embedding geojson.app Maps

geojson.app provides a lightweight JavaScript SDK (`embed.js`) that lets you add interactive maps with GeoJSON data to any website. It also has an **imperative API** for driving the map after it's mounted — fly to new locations, switch themes, swap data — without re-mounting the iframe.

This is the guide. The complete reference is [developers-api.md](developers-api.md).

## Quick Start

```html
<div id="my-map" style="width: 100%; height: 450px; border-radius: 12px; overflow: hidden;"></div>
<script src="https://geojson.app/embed.js"></script>
<script>
  GeoJSONApp("create", {
    element: "#my-map",
    geojson: "https://example.com/data.geojson",
  });
</script>
```

The SDK creates a managed iframe inside the target element, handling sizing, responsive behavior, and cleanup automatically.

## Installation

Add the SDK script to your page, before your `GeoJSONApp()` calls. To call it before the script has loaded, use the queue below.

```html
<script src="https://geojson.app/embed.js"></script>
```

### Async Loading

For non-blocking loading, queue commands before the SDK loads. Note that the queued form cannot return the imperative `EmbedInstance` — if you need to control the map after creation, load the SDK synchronously.

```html
<script>
  window.GeoJSONApp = window.GeoJSONApp || function() {
    (window.GeoJSONApp.q = window.GeoJSONApp.q || []).push(arguments);
  };
</script>
<script src="https://geojson.app/embed.js" async></script>
<script>
  GeoJSONApp("create", {
    element: "#my-map",
    geojson: "https://example.com/data.geojson",
  });
</script>
```

## Create Options

### `GeoJSONApp("create", options)`

Creates a new map instance inside the specified element and returns an `EmbedInstance`.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `element` | `string \| HTMLElement` | _(required)_ | CSS selector or DOM element to mount the map into. |
| `geojson` | `string` | — | URL to a GeoJSON file (`FeatureCollection` or `Feature`). Relative URLs resolve against your page, except `/samples/…` and `/stories/…`, which are geojson.app's own folders. The file needs a [CORS header](#cors-requirements), also on your own site. |
| `story` | `string` | — | A [story](stories.md) to open: a built-in story's name or a story document URL. Relative URLs resolve against your page, except `/stories/…`. |
| `chapter` | `number \| string` | `0` | Initial story chapter (index or id). |
| `center` | `[lng, lat]` | `[105, -5]` | Initial map center as `[longitude, latitude]`. |
| `zoom` | `number` | `2.8` | Initial zoom level (0–22). |
| `theme` | `string` | `"light"` | `"light"`, `"dark"`, `"white"`, `"grayscale"`, `"black"`. |
| `projection` | `string` | `"mercator"` | `"mercator"` or `"globe"`. |
| `interactive` | `boolean` | `true` | `false` turns off pan, zoom, rotation, the context menu and hover cards. Clicks still select features and emit `click`. |
| `chrome` | `string` | `"minimal"` | `"full"`, `"minimal"`, or `"none"`. See below. |
| `attribution` | `string` | (see below) | `"visible"` or `"compact"`. Default `"visible"`; `"compact"` when `chrome: "none"`. |
| `controls` | `boolean` | `false` | **Deprecated** — `true` is equivalent to `chrome: "full"`. |
| `width` | `string` | `"100%"` | CSS width for the iframe. |
| `height` | `string` | `"100%"` | CSS height for the iframe. |

### Chrome Modes

| `chrome` | Toolbar, panels, timeline | Context menu | Attribution |
|----------|---------------------------|--------------|-------------|
| `"full"` | ✓ | ✓ (when `interactive`) | full |
| `"minimal"` _(default)_ | ✗ | ✓ (when `interactive`) | full |
| `"none"` | ✗ | ✗ | compact pill |

Use `"none"` when your host page provides its own UI and only wants a basemap canvas to drive programmatically. Attribution always renders in some form to keep OSM compliance.

## Imperative API

`GeoJSONApp("create", ...)` returns an `EmbedInstance`. All methods are async — they round-trip through `postMessage` and reject with a typed error if the iframe doesn't ack within **5 seconds** (60 for `loadStory`) of being sent the command. Commands issued before `ready()` resolves are queued and dispatched once the map's `load` event fires; they wait as long as that takes (a map below the fold loads when the reader scrolls near it), or until `destroy()` rejects them. See [Timeouts](developers-api.md#timeouts).

Every method, with arguments and examples: [`EmbedInstance` reference](developers-api.md#embedinstance-reference). TypeScript types to copy: [TypeScript Types](developers-api.md#typescript-types).

### Events

`map.on(event, callback)` listens to the map (`load`, `click`, `moveend`, `story:chapter`, …) and returns a function that stops listening. All events and their payloads: [Events](developers-api.md#events).

A failed command rejects its own Promise and also fires `error`. A map that can't start is reported only by `error` (code `load_failed`).

## Examples

### Headless map driven from your app

```html
<div id="map" style="width: 100%; height: 500px;"></div>
<script src="https://geojson.app/embed.js"></script>
<script>
  const map = GeoJSONApp("create", {
    element: "#map",
    center: [85.32, 27.71],
    zoom: 11,
    theme: "dark",
    projection: "globe",
    chrome: "none",
  });

  (async () => {
    await map.ready();

    // Fly somewhere new without re-mounting.
    await map.flyTo({ center: [83.99, 28.21], zoom: 11, duration: 800 });

    // Switch themes; camera state is preserved.
    await map.setTheme("light");

    // Drop your own data on the map.
    await map.setGeoJSON({
      type: "FeatureCollection",
      features: [
        { type: "Feature",
          geometry: { type: "Point", coordinates: [83.99, 28.21] },
          properties: { name: "Pokhara" } },
      ],
    });

    // React to user interactions.
    const off = map.on("click", ({ lngLat, features }) => {
      console.log("Clicked", lngLat, features);
    });
    // Later: off();
  })();
</script>
```

### Static one-shot embed

```html
<div id="map" style="width: 100%; height: 400px;"></div>
<script src="https://geojson.app/embed.js"></script>
<script>
  GeoJSONApp("create", {
    element: "#map",
    geojson: "https://example.com/regions.geojson",
    theme: "dark",
    projection: "globe",
  });
</script>
```

### Dashboard updating in real time

```js
const map = GeoJSONApp("create", { element: "#map", chrome: "none" });
await map.ready();

setInterval(async () => {
  const fc = await fetchLatestSnapshot();
  await map.setGeoJSON(fc);
}, 5000);
```

### Multiple maps on one page

```js
// Files on your site; their responses need Access-Control-Allow-Origin.
const a = GeoJSONApp("create", { element: "#map-a", geojson: "/a.geojson" });
const b = GeoJSONApp("create", { element: "#map-b", geojson: "/b.geojson", theme: "dark" });
```

## postMessage Protocol (v1)

The SDK is a thin wrapper around a postMessage protocol. If you can't or don't want to use `embed.js`, you can target the protocol directly.

Message formats, method names and a minimal client: [postMessage Protocol (v1)](developers-api.md#postmessage-protocol-v1).

## Embed Behavior

When a map is embedded:

- **Top bar**: The geojson.app logo and search bar are always hidden in embed mode.
- **Toolbar, panels & timeline**: Shown only when `chrome: "full"`.
- **Context menu**: Available when `interactive: true` and `chrome` is `"full"` or `"minimal"`.
- **Auto-load**: A `geojson` URL or a `story` is fetched and shown automatically.
- **Imperative updates**: `flyTo`, `setTheme`, `setGeoJSON`, etc. take effect in place — no iframe re-mount, no flicker.

## CORS Requirements

The GeoJSON URL is fetched client-side by the iframe, which runs on geojson.app. The server hosting the file — your own included — must send a CORS header:

```
Access-Control-Allow-Origin: *
```

If the GeoJSON file is hosted on GitHub, use the raw URL:
```
https://raw.githubusercontent.com/user/repo/main/data.geojson
```

## Supported GeoJSON Formats

- **FeatureCollection** — standard GeoJSON with multiple features
- **Feature** — a single Feature, automatically wrapped in a FeatureCollection
- **Geometry** — a bare geometry (`Point`, `Polygon`, …), automatically wrapped in a Feature

## Feature Styling

GeoJSON features support [simplestyle-spec](https://github.com/mapbox/simplestyle-spec) properties:

| Property | Description |
|----------|-------------|
| `marker-color` | Marker fill color (Point geometries) |
| `marker-size` | `"small"`, `"medium"` or `"large"` |
| `marker-symbol` | [Maki](https://labs.mapbox.com/maki-icons/) icon name, or a letter or number up to 99 |
| `stroke` | Line/polygon outline color |
| `stroke-width` | Line/polygon outline width |
| `stroke-opacity` | Line/polygon outline opacity |
| `fill` | Polygon fill color |
| `fill-opacity` | Polygon fill opacity |

### Example

```json
{
  "type": "Feature",
  "properties": {
    "name": "Central Park",
    "fill": "#2ecc71",
    "fill-opacity": 0.4,
    "stroke": "#27ae60",
    "stroke-width": 2
  },
  "geometry": {
    "type": "Polygon",
    "coordinates": [[[-73.981, 40.768], [-73.958, 40.800], [-73.949, 40.797], [-73.973, 40.764], [-73.981, 40.768]]]
  }
}
```

## Themes

| Theme | Name | Description |
|-------|------|-------------|
| `light` | Light | Default light map with blue tones |
| `dark` | Dark | Dark map with muted colors |
| `white` | Clean | Minimal white/light gray map |
| `grayscale` | Mono | Grayscale map |
| `black` | Midnight | Very dark map |
