import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'

const MAPLIBRE_DIST = path.resolve(import.meta.dirname, 'node_modules/maplibre-gl/dist')
const MAPLIBRE_VERSION: string = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, 'node_modules/maplibre-gl/package.json'), 'utf8'),
).version
const MAPLIBRE_FILES = ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs']
/** Versioned, so it can be cached forever. */
const MAPLIBRE_BASE = `/vendor/maplibre-gl@${MAPLIBRE_VERSION}/`

/**
 * In production MapLibre's own files are served as they are from a versioned
 * path instead of being bundled. Returning visitors then keep them across our
 * deploys (they are most of the first download), and the library finds its
 * worker next to itself. The page preloads the main file.
 */
function maplibreVendor(): Plugin {
  return {
    name: 'maplibre-vendor',
    apply: 'build',
    config: () => ({
      build: {
        rolldownOptions: {
          external: ['maplibre-gl'],
          output: { paths: { 'maplibre-gl': `${MAPLIBRE_BASE}maplibre-gl.mjs` } },
        },
      },
    }),
    generateBundle() {
      for (const file of MAPLIBRE_FILES) {
        const source = fs.readFileSync(path.join(MAPLIBRE_DIST, file))
        // MapLibre 6.13 emptied a file we served, without an error anywhere.
        if (!source.length) this.error(`maplibre-gl ${MAPLIBRE_VERSION} ships an empty ${file}: its file layout changed`)
        this.emitFile({ type: 'asset', fileName: `vendor/maplibre-gl@${MAPLIBRE_VERSION}/${file}`, source })
      }
    },
    transformIndexHtml: () => [
      {
        tag: 'link',
        attrs: { rel: 'modulepreload', href: `${MAPLIBRE_BASE}maplibre-gl.mjs`, crossorigin: '' },
        injectTo: 'head' as const,
      },
    ],
  }
}

/**
 * `vite preview` answers with the headers Vercel will send (vercel.json), so a
 * Content-Security-Policy that breaks the app fails the browser tests. Except
 * `upgrade-insecure-requests`: preview has no https to upgrade to.
 */
function vercelHeaders(): Plugin {
  const { headers }: { headers: { source: string; headers: { key: string; value: string }[] }[] } = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, 'vercel.json'), 'utf8'),
  )
  const rules = headers.map((rule) => ({ ...rule, matches: new RegExp(`^${rule.source}$`) }))
  return {
    name: 'vercel-headers',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const { pathname } = new URL(req.url ?? '/', 'http://localhost')
        for (const rule of rules) {
          if (!rule.matches.test(pathname)) continue
          for (const { key, value } of rule.headers) res.setHeader(key, value.replace('; upgrade-insecure-requests', ''))
        }
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // The tile server answers localhost on this port only (docs/deployment.md).
  preview: { port: 5173 },
  plugins: [react(), maplibreVendor(), vercelHeaders()],
  define: {
    __MAPLIBRE_WORKER_DEV__: JSON.stringify('/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'),
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
})
