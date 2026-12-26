---
name: add-source-format
description: Add support for a new geo data format (CSV, GPX, KML, TopoJSON, WKT, …) to geojson.app via a source provider. Use when asked to support importing/loading a new file type or data format.
---

# Add a data-source format

Source providers convert input into a `FeatureCollection`. A provider covers the input kinds its `canHandle` accepts: `file` (file picker, drag & drop), `url` (pasted links, `?geojson=`, the SDK's `geojson` option), `text`, and `data` (`setGeoJSON`, `addLayer`).

## Steps

1. **Create the provider** at `src/extensions/sources/builtin/<format>.ts`:

```ts
import { SourceProvider } from '../registry';

export const <format>FileProvider: SourceProvider = {
  id: '<format>-file',
  label: '<Format> file',
  canHandle: (input) =>
    input.kind === 'file' && input.file.name.toLowerCase().endsWith('.<ext>'),
  async load(input) {
    if (input.kind !== 'file') throw new Error('expected file input');
    const text = await input.file.text();
    return { collection: parse<Format>(text), name: input.file.name };
  },
};
```

- Implement each kind the format sensibly supports (a URL variant usually mirrors the file variant).
- The parser must return a spec-valid `FeatureCollection`; throw `Error` with a human-readable message on bad input (surfaced to the caller / SDK error event).
- Keep parsers dependency-light. If a parsing library is genuinely needed, prefer small, tree-shakeable ones and note the bundle impact in the PR.

2. **Register** in `src/extensions/index.ts` → `registerBuiltinExtensions()`:

```ts
registerSourceProvider(<format>FileProvider);
```

Order matters: providers are matched first-`canHandle`-wins. File-extension matchers are safe anywhere, but `url`, `text` and `data` matchers must be registered BEFORE the GeoJSON ones (which accept any input of that kind) and check that the input is theirs.

3. **File picker**: add the extension to `accept` in `src/features/controls/panels/UploadPanel.tsx` and to the "use a … file" message in `importErrorMessage` (`src/features/controls/import-data.ts`).

4. **Constraints**: respect the 25 MB file cap (`MAX_FILE_SIZE_BYTES` in `builtin/geojson.ts`) unless there's a reason not to.

5. **Analytics**: `importData()` (`src/features/controls/import-data.ts`) records `geojson_uploaded`; a new UI surface calls it with its own `source` value (`ImportSource`).

6. **Tests**: parsing and `canHandle` go in a `*.test.ts` next to the provider.

## Verify

- `npm run lint && npm test && npm run build`.
- Dev server: drag-drop a sample file of the new format → features render, camera fits, layer named after the file, Layers panel lists it.
- Malformed file → a readable message (a toast after a drop, inline in the Import panel), no crash.
