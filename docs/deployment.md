# Deployment & Operations

Everything geojson.app serves is either a static file on Vercel or an R2 object behind a Cloudflare Worker. DNS is on Cloudflare too. There is no application backend, no database, and no per-request compute beyond tile serving — that cost profile is a design constraint (see [architecture.md](architecture.md)).

```
geojson.app            Vercel             ← dist/ (app + embed.js), built from main
tiles.geojson.app      Cloudflare Worker  ← PMTiles archive in R2 (bucket: pmtiles)
assets.geojson.app     Cloudflare         ← data files used by posts on bishal.io; not used by the app
protomaps.github.io    Protomaps CDN      ← basemap fonts (glyphs) + sprites
photon.komoot.io       Komoot             ← place search API (third-party)
```

## The app (Vercel)

- `main` is production. Vercel builds every push to `main` and puts it live **without waiting for CI**, and builds a preview for every pull request (behind a Vercel sign-in). Merge only when CI is green.
- Build command `npm run build` produces `dist/` containing the SPA, `dist/embed.js` (the SDK served at `https://geojson.app/embed.js`), and `dist/vendor/maplibre-gl@<version>/` (MapLibre served unbundled, so its files only change with its version). Node version: `.nvmrc` (26). Vercel ignores that file and builds on the newest version `engines` allows, so keep the two in step.
- Build-time environment variables (Vercel project settings → Environment Variables):
  - `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` — PostHog project token. Omit it and PostHog never loads.
  - `VITE_PUBLIC_POSTHOG_HOST` — PostHog API host.
  - `VITE_PUBLIC_GA_ID` — optional Google Analytics id. Without it Google Analytics loads only when the hostname is exactly `geojson.app`, with the site's own property, so forks, preview deployments and local builds don't report to it. Never inside embeds.
- No secrets ship to the client beyond these public tokens. Never add a private key to the build: everything named `VITE_*` ends up in public files.

### Rolling back

1. Put the previous deployment back: Vercel dashboard → Production Deployment → **Instant Rollback**, or `vercel rollback <deployment-url>` (`vercel ls --environment production` lists them). It takes seconds and needs no build. The Hobby plan can only go back to the deployment just before the current one.
2. Fix or `git revert` on `main`.
3. **Promote the new deployment**: `vercel promote <deployment-url>`, or the dashboard's *Manage* button. After a rollback, pushes to `main` no longer go live until you do this once.

`embed.js` rolls back with the app. Nothing is cached beyond a revalidation, so other people's pages get the old version on their next load. Tiles are separate: see [below](#updating-the-tile-archive).

### What analytics receives

Everything is set in [`src/lib/analytics.ts`](../src/lib/analytics.ts), not in the PostHog or Google Analytics dashboards: PostHog's project settings are not fetched, so switching on session replay, autocapture, heatmaps or surveys there has no effect.

- **PostHog**, in the app and in embeds: page views and page leaves, web vitals (from the bundled observers, without the elements involved), the explicit `track()` events, and what PostHog adds to every event (browser, device type, screen size, language, time zone, a random visitor id; like any server it also sees the IP address). URLs are cut to origin and path, and to the origin alone for other sites, so in an embed it learns which site hosts the map, not which page. No query string, document title or campaign parameters (`utm_*`, `gclid`, …). What PostHog keeps in the visitor's own browser is cut down the same way, including what older versions stored there.
- **Google Analytics**, main app only: one page view per load, with the address cut to origin and path and a fixed title (a `scroll` event with the same address can follow it). It is then switched off for the rest of the visit, because "enhanced measurement" reports clicked links, forms and full addresses by itself.
- **Never sent**: file contents, file, feature, dataset and story names, search text, exact coordinates.

## Tiles (Worker + R2)

The worker `osm-pmtiles` serves a PMTiles archive from the R2 bucket `pmtiles` on `tiles.geojson.app`. It is the stock [Protomaps worker](https://github.com/protomaps/PMTiles/tree/main/serverless/cloudflare); only its configuration is in this repository, in [`secrets/wrangler.toml`](../secrets/wrangler.toml) (no secrets, despite the folder's name).

- Deploy by hand (nothing deploys it from git). There are no tagged versions of the worker, so note the commit you used:

  ```bash
  git clone https://github.com/protomaps/PMTiles && cd PMTiles/serverless/cloudflare
  npm install
  cp <this repo>/secrets/wrangler.toml .
  npx wrangler login && npm run deploy
  curl -sI -H 'Origin: https://example.com' https://tiles.geojson.app/20260308.json   # expect access-control-allow-origin
  ```

  To undo: `npx wrangler rollback`.
- **The live worker is older than the configuration**: it only accepts requests from `https://geojson.app` and `http://localhost:5173`, although `ALLOWED_ORIGINS` is `"*"`. Normal embeds are fine (the iframe is on geojson.app). Sandboxed embeds, preview deployments and local servers on other ports show no basemap until it is deployed as above.
- The app points at the archive through a **dated TileJSON URL**: `DEFAULT_TILES_URL` in [`src/core/basemap/style.ts`](../src/core/basemap/style.ts) (e.g. `https://tiles.geojson.app/20260308.json`).

### Updating the tile archive

Fresh OSM extracts land as a new dated archive so rollback is a one-line revert (procedure also available as the `update-tiles` Claude Code skill):

1. Build or download a new planet/region PMTiles archive (see [protomaps builds](https://maps.protomaps.com/builds/)).
2. Upload to R2 as `<YYYYMMDD>.pmtiles` (`wrangler r2 object put pmtiles/<YYYYMMDD>.pmtiles --remote --file …`; without `--remote` it only writes to a local copy — large files: use the S3 API or dashboard).
3. Update `DEFAULT_TILES_URL` to the new dated `.json` endpoint.
4. `npm run build && npm test`, verify the basemap renders locally (`npm run dev`), then merge to `main`; Vercel deploys it.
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

All are fetched client-side; none are on the critical path for viewing already-loaded data. If any becomes unreliable, self-hosting on Vercel or R2 is the escape hatch (fonts/sprites are static files).

## Domains & headers

- DNS for `geojson.app` is in the Cloudflare account named in `wrangler.toml`. `geojson.app` points to Vercel; `tiles.geojson.app` is the worker's custom domain.
- Response headers live in [`vercel.json`](../vercel.json):
  - a **Content-Security-Policy**: scripts only from our origin and Google Tag Manager (PostHog is bundled; + `wasm-unsafe-eval` for the COG decoder); data, tiles, imagery and media from any `https:` origin (users and stories point the app at arbitrary sources) and from `http://localhost` (people developing an embed); workers from our origin, `blob:` and `data:` (MapLibre uses the last in sandboxed frames); no plugins, frames or inline scripts. If you add a script host (a new analytics vendor, a CDN), add it here or it will be blocked.
  - `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (geolocation for "Show my location" only).
  - no cache rules, on purpose. Vercel's default (revalidate on every use) lets a fix or a rollback reach visitors and host pages at once. A long cache for `/assets/*` would also apply to its 404s: a tab left open across a deploy asks for a file that is gone, and after a rollback that browser would keep the cached "not found" for as long.
- The app must stay frameable by any site, or embeds break. Never set `X-Frame-Options`. The policy has no `frame-ancestors` on purpose: even `*` refuses pages opened from a file and sandboxed frames.
- `npm run preview` sends the same headers, so the browser tests run under the policy.
- When a production deployment goes live, `.github/workflows/deployed.yml` runs `node scripts/check-deployment.mjs`, which compares the live site with `vercel.json` and checks `embed.js` and the tiles. Run it by hand any time.

## Releases

Merging to `main` is the deployment. A version marks a state worth naming:

1. CI is green (lint, tests, build, load budget, embed-size guard, browser tests), and the [`release-check`](../.claude/skills/release-check/SKILL.md) list is done for changes to the UI, the map or embeds.
2. In [CHANGELOG.md](../CHANGELOG.md), give the top section its version and date, and set the same version in `package.json`. Additions to the embed API are a minor version; breaking changes don't happen within protocol v1.
3. Merge, check that the *Deployed site* workflow passes, then tag the commit: `git tag v2.2.0 && git push origin v2.2.0`.
4. `gh release create v2.2.0 --notes "…"` with that section of the changelog.
