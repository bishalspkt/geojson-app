# Deployment & Operations

Everything geojson.app serves is either a static file or an R2 object behind a Cloudflare Worker. There is no application backend, no database, and no per-request compute beyond tile serving — that cost profile is a design constraint (see [architecture.md](architecture.md)).

```
geojson.app            Cloudflare Pages   ← dist/ (app + embed.js), built from main
tiles.geojson.app      Cloudflare Worker  ← PMTiles archive in R2 (bucket: pmtiles)
protomaps.github.io    Protomaps CDN      ← basemap fonts (glyphs) + sprites
photon.komoot.io       Komoot             ← place search API (third-party)
```

## The app (Cloudflare Pages)

- `main` is production. Pushing to `main` triggers a Pages build; the CI workflow (`.github/workflows/ci.yml`) runs the same `lint → test → build` gates on every push/PR, so a red CI means don't expect the deploy to be healthy.
- Build command `npm run build` produces `dist/` containing the SPA, `dist/embed.js` (the SDK served at `https://geojson.app/embed.js`), and `dist/vendor/maplibre-gl@<version>/` (MapLibre served unbundled, so it stays cached across deploys). Node version: `.nvmrc` (26). Vercel ignores that file and builds on the newest version `engines` allows, so keep the two in step.
- Build-time environment variables (Pages project settings):
  - `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` — PostHog project token. Omit it and PostHog never loads.
  - `VITE_PUBLIC_POSTHOG_HOST` — PostHog API host.
  - `VITE_PUBLIC_GA_ID` — optional Google Analytics id. Without it Google Analytics loads only when the hostname is exactly `geojson.app`, with the site's own property, so forks, preview deployments and local builds don't report to it. Never inside embeds.
- No secrets ship to the client beyond these public tokens. Never add a variable with a private key to the Pages build.

### What analytics receives

Everything is set in [`src/lib/analytics.ts`](../src/lib/analytics.ts), not in the PostHog or Google Analytics dashboards: PostHog's project settings are not fetched, so switching on session replay, autocapture, heatmaps or surveys there has no effect.

- **PostHog**, in the app and in embeds: page views and page leaves, web vitals (from the bundled observers, without the elements involved), the explicit `track()` events, and what PostHog adds to every event (browser, device type, screen size, language, time zone, a random visitor id; like any server it also sees the IP address). URLs are cut to origin and path, and to the origin alone for other sites, so in an embed it learns which site hosts the map, not which page. No query string, document title or campaign parameters (`utm_*`, `gclid`, …). The visitor's own cookie doesn't keep the data link either.
- **Google Analytics**, main app only: one page view per load, with the address cut to origin and path and a fixed title. It is then switched off for the rest of the visit, because "enhanced measurement" reports clicked links, forms and full addresses by itself.
- **Never sent**: file contents, file, feature, dataset and story names, search text, exact coordinates.

## Tiles (Worker + R2)

Config lives in [`secrets/wrangler.toml`](../secrets/wrangler.toml): worker `osm-pmtiles` on the custom domain `tiles.geojson.app`, reading a PMTiles archive from the R2 bucket `pmtiles`. The worker script is the stock [protomaps/PMTiles serverless worker](https://github.com/protomaps/PMTiles).

- Deploy: `cd secrets && wrangler deploy` (requires Cloudflare auth for the account in the toml). **Worker changes never auto-deploy from git.**
- `ALLOWED_ORIGINS = "*"` — intended so tiles are fetchable from any origin. **As of 2026-09-25 the deployed worker still answers CORS only for `https://geojson.app` and `http://localhost:5173`** (the config change was never deployed): embeds are unaffected (the iframe is on geojson.app), but previews on other ports and direct third-party use fail. Run `cd secrets && wrangler deploy` to apply it.
- The app points at the archive through a **dated TileJSON URL**: `DEFAULT_TILES_URL` in [`src/core/basemap/style.ts`](../src/core/basemap/style.ts) (e.g. `https://tiles.geojson.app/20260308.json`).

### Updating the tile archive

Fresh OSM extracts land as a new dated archive so rollback is a one-line revert (procedure also available as the `update-tiles` Claude Code skill):

1. Build or download a new planet/region PMTiles archive (see [protomaps builds](https://maps.protomaps.com/builds/)).
2. Upload to R2 as `<YYYYMMDD>.pmtiles` (`wrangler r2 object put pmtiles/<YYYYMMDD>.pmtiles --file …` — large files: use the S3 API or dashboard).
3. Update `DEFAULT_TILES_URL` to the new dated `.json` endpoint.
4. `npm run build && npm test`, verify the basemap renders locally (`npm run dev`), then commit + push (Pages deploy picks it up).
5. Keep the previous archive in R2 until the new one has soaked; rollback = revert the one-line URL change.

## Third-party dependencies at runtime

| Service | Used for | Failure mode |
|---|---|---|
| Protomaps CDN (`protomaps.github.io`) | glyphs + sprites | Basemap labels/icons missing; map still works |
| Photon (`photon.komoot.io`) | place search | Search returns nothing; rest of app unaffected |
| Maki CDN (`cdn.jsdelivr.net`) | `marker-symbol` icons (pinned `@mapbox/maki@8.0.1`) | Point markers render without icon glyphs |
| AWS Open Data (`s3.amazonaws.com/elevation-tiles-prod`) | 3D terrain + hillshade (only when switched on / in stories) | Flat map |
| NASA GIBS | "Add imagery" presets | Preset imagery missing |
| PostHog, Google Analytics | analytics, loaded at idle | Nothing user-visible |

All are fetched client-side; none are on the critical path for viewing already-loaded data. If any becomes unreliable, self-hosting on Pages/R2 is the escape hatch (fonts/sprites are static files).

## Domains & headers

- `geojson.app` (Pages) and `tiles.geojson.app` (Worker custom domain) are managed in the Cloudflare dashboard for the account in `wrangler.toml`.
- Response headers live in [`vercel.json`](../vercel.json):
  - a **Content-Security-Policy**: scripts only from our origin, Google Tag Manager and `*.posthog.com` (+ `wasm-unsafe-eval` for the COG decoder); data, tiles, imagery and media from any `https:` origin (users and stories point the app at arbitrary sources) and from `http://localhost` (people developing an embed); `blob:` workers; no plugins, frames or inline scripts. If you add a script host (a new analytics vendor, a CDN), add it here or it will be blocked.
  - `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (geolocation for "Show my location" only).
  - no cache rules, on purpose. Vercel's default (revalidate on every use) lets a fix or a rollback reach visitors and host pages at once. A long cache for `/assets/*` would also apply to its 404s: a tab left open across a deploy asks for a file that is gone, and after a rollback that browser would keep the cached "not found" for as long.
- The app must stay frameable by any site, or embeds break. Never set `X-Frame-Options`. The policy has no `frame-ancestors` on purpose: even `*` refuses pages opened from a file and sandboxed frames.
- `npm run preview` sends the same headers, so the browser tests run under the policy.
- When a production deployment goes live, `.github/workflows/deployed.yml` runs `node scripts/check-deployment.mjs`, which compares the live site with `vercel.json` and checks `embed.js` and the tiles. Run it by hand any time.

## Release checklist

CI green (lint, tests, build, load budget, embed-size guard) → push to `main` → Pages deploys → spot-check per the `release-check` skill (import sample, click/select, measure, theme swap, phone width, one embed URL, one story chapter link) and check the browser console for CSP violations.
