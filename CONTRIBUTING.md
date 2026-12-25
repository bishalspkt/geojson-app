# Contributing to geojson.app

Thanks for helping build the open web-mapping toolkit. This guide covers setup, conventions, and the fastest path to a merged PR.

## Setup

```bash
git clone https://github.com/bishalspkt/geojson-app
cd geojson-app
npm install        # Node 26 (.nvmrc); 24 also works
npm run dev        # http://localhost:5173
```

Vite allows one dev server and one preview server per folder. If one is already running, reuse it, or start another with `npm run dev -- --bypass-lock`.

No env vars are required for local development. PostHog only loads when `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` / `VITE_PUBLIC_POSTHOG_HOST` are set at build time, and Google Analytics only on geojson.app or when `VITE_PUBLIC_GA_ID` is set, so local builds and forks send nothing.

## Before you open a PR

```bash
npm run lint       # ESLint 10 flat config — zero warnings policy
npm test           # Vitest — stores, executor, ingestion, params (all React-free)
npm run build      # tsc type-check + app build + embed SDK build — must pass
npm run size       # initial-load budget (after build) — lazy-load optional features
npm run test:e2e   # Playwright smoke tests of the build in Chrome (after build)
```

CI runs the same gates plus the embed-size guard on every PR and push to `main` (`.github/workflows/ci.yml`, and `smoke.yml` for the browser tests).

**Imports between layers** (`core/` without React, `state/` at the bottom, no direct MapLibre imports outside the lazy modules) are lint errors; the rules are in `eslint.config.js`. `npm run size` fails if the map ends up in the page shell another way.

**Dependencies**: Dependabot opens grouped updates weekly, a week after release at the earliest, and the `.npmrc` files hold `npm install` to the same wait. It skips the two TypeScript entries in `package.json` because they are aliases (`npm:…`): update those by hand. For an urgent security fix, run `npm install <package> --min-release-age=0`. MapLibre always comes as its own pull request: look at a story with 3D terrain, on the globe too, before merging it.

**Testing**: unit tests live next to their modules (`*.test.ts`) and run in Node with no mocks — the `core/`/`state/`/`integrations/` layers are framework-free by design. New store logic, executor commands, and source providers should land with tests (`npm run test:watch` reruns them as you type).

**Browser smoke tests** (`e2e/`) run the production build in a real browser: import, selection, theme swap, measure, search, a story, the phone layout, and a third-party page driving the map through `embed.js`. Third-party hosts are stubbed in `e2e/fixtures.ts`, so a new external host has to be added there. Any error in the page's console fails the test. Locally they use your installed Chrome; `E2E_PORT=4180 npm run test:e2e` picks another port.

Then verify by hand in the dev server:

1. Import a sample dataset (Import panel → "Earthquakes") — features render, camera fits.
2. Click a feature on the map — it highlights and the Layers panel selects it.
3. Toggle visibility (feature and layer level) — map updates.
4. Right-click → Zoom to Feature / View Properties / Delete.
5. Measure two points (Backspace undoes); switch theme to Dark — panels turn dark too; switch projection to globe.
6. Phone width (375 px): the tab bar fits, panels open as bottom sheets, the header collapses them.
7. If you touched embed/integration code: open `/?embed=1&geojson=<url>&chrome=full` at ~800 px and ~360 px wide and check the panel + data load.
8. If you touched stories, terrain or imagery: open a story chapter link (`/?story=…&chapter=…`) and step a few chapters.

## Where things live

| Change | Start here |
|---|---|
| New panel, context-menu action, data format, tool | [docs/extending.md](docs/extending.md) — registries, no core edits |
| New SDK/agent capability | `src/integrations/commands.ts` → `executor.ts` → `embed/sdk.ts` → docs |
| Map rendering / interactions / overlays | `src/core/` (framework-agnostic — no React imports) |
| App state | `src/state/` zustand stores (no MapLibre objects in state) |
| UI | `src/features/` (reads stores via hooks; never touches MapLibre directly) |
| Basemap / themes | `src/core/basemap/style.ts` + [docs/styling.md](docs/styling.md) |
| Feature styling (simplestyle) | `src/style/` + [docs/styling.md](docs/styling.md) |
| Deploy / tiles / env vars | [docs/deployment.md](docs/deployment.md) |

The architecture, layer model, and invariants: [docs/architecture.md](docs/architecture.md). **Read the invariants section before touching `core/` or `state/`** — namespaced layer ids, `_fid`-only addressing, frozen embed protocol.

## Conventions

- **Commits**: conventional-style prefixes, as in the existing history — `feat: …`, `fix: …`, `chore: …`, optional scope (`feat(embed): …`). Imperative mood, no trailing period.
- **TypeScript**: strict; avoid `any` (the style resolver's MapLibre expression builders are the one sanctioned exception, kept behind eslint-disable lines).
- **Formatting**: match the file you're in; 2-space indent, single quotes in new modules.
- **Styling**: Tailwind utility classes inline with the semantic theme tokens (`glass`, `text-muted-foreground`, `bg-hover`, `eyebrow`; see docs/styling.md) so light and dark chrome both work; primitives in `src/components/ui`. No raw greys or `bg-white/…` in app chrome.
- **Analytics**: `track('<noun>_<verb>', …)` (`src/lib/analytics.ts`) from UI code only, never in `core/`. Properties describe the action, never the visitor's data: no file, feature, dataset or story names, search text, URLs or exact coordinates. Where the location matters, spread `mapRegion(center)` (whole degrees).
- **Docs**: user-visible or SDK-visible changes update the matching doc in the same PR (`docs/developers-api.md` for SDK, README for app features).

## Public contracts (be careful)

- Embed protocol v1 (methods, events, envelope, error codes) and URL parameter names are **frozen** — additions only. See [docs/integrations.md](docs/integrations.md).
- `embed.js` must stay dependency-free and small (~2 kB gzipped today; hard ceiling ~6 kB).
- Feature properties starting with `_` are internal (`_fid`, `_search_result`) and must be stripped before data leaves the app (copy/export/protocol events).

## Deployment (maintainers)

See [docs/deployment.md](docs/deployment.md) — Vercel deploys every push to `main`; the tile worker deploys manually via wrangler; tile archives rotate through dated URLs.
