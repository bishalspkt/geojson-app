# Checks
- Same as CI: `npm run lint && npm test && npm run build && npm run size && npm run test:e2e` (`size` and `test:e2e` read `dist/`, so build first; `build` includes the type-check)
- One test file: `npx vitest run src/state/layers-store.test.ts`. One browser test: `npx playwright test -g "part of its title"`
- UI, map or embed changes also need the `release-check` skill's browser list
- A new external host must be stubbed in `e2e/fixtures.ts`, or the browser tests fail

# Deploys
- Merging to `main` puts geojson.app live on Vercel without waiting for CI. Rollback: `docs/deployment.md`
- Response headers and the Content-Security-Policy are in `vercel.json`; `npm run preview` sends them too
- The tile worker is on Cloudflare and is deployed by hand. `secrets/` holds only its config
- Hosting stays static: no feature may add a per-request backend cost

# Rules
Conventions: `CONTRIBUTING.md`; new store, executor and provider logic lands with tests. Design: `docs/architecture.md`. Recipes for panels, tools, formats and SDK commands: `docs/extending.md`. Lint enforces who may import whom.
- `src/state/` holds plain data; `map-store` (the live map handle) is the one exception
- UI changes the map through the stores, not by calling MapLibre. Reading the camera is fine
- Create MapLibre source and layer ids only in `core/layers/ids.ts`
- Address features by `_fid`, never by index
- Imported and SDK data enters through `ingest()` in `extensions/sources/registry.ts`. Stories use `loadSource()`, which adds no time detection or camera fit
- Embed protocol v1 and URL parameter names are public: add, never rename or change. Order: `integrations/commands.ts`, `executor.ts`, `embed/sdk.ts`, `docs/developers-api.md`
- `embed.js` runs on other people's pages: no dependencies, under 6 kB gzipped
- Use `lib/external-feature.ts` before data leaves the app, and `lib/safe.ts` before untrusted text reaches HTML or a link
- Load optional features lazily (`lazyPanel`, `React.lazy`, `core/lazy.ts`)
- Errors for users: `notify()`. Analytics: `track()`, from UI code only, and never with file contents, names, search text or exact positions
- Colours come from the theme tokens in `docs/styling.md`, never raw greys, or dark mode breaks

# Gotchas
- The `typescript` package is the TypeScript 6 API that ESLint needs; `tsc` is TypeScript 7 from `@typescript/native`. Keep both until typescript-eslint supports 7
- The tile server allows only geojson.app and localhost:5173. On another port the basemap is missing
- MapLibre does not draw in a hidden tab. Take screenshots with headless system Chrome
- Register `once('style.load')` before calling `setStyle`: for inline styles it can fire inside the call
- `public/stories/<name>/` is generated. Change `stories/<name>/pipeline/` and rebuild
