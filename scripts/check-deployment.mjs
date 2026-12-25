#!/usr/bin/env node
// Is a deployed site serving what the repo says it should? Compares its
// response headers with vercel.json and checks the files other sites depend on.
//   node scripts/check-deployment.mjs [https://geojson.app]
// Run by .github/workflows/deployed.yml when a production deployment goes live.
import fs from 'node:fs';
import path from 'node:path';

const site = new URL(process.argv[2] ?? 'https://geojson.app').origin;
const { headers: rules } = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../vercel.json'), 'utf8'));

async function problems() {
  const found = [];
  const expect = (ok, message) => ok || found.push(message);
  const get = (url, init) => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...init });

  const page = await get(`${site}/`);
  expect(page.status === 200, `/ answered ${page.status}`);
  const html = await page.text();
  const files = [...html.matchAll(/(?:src|href)="(\/(?:assets|vendor)\/[^"]+)"/g)].map((m) => m[1]);
  // One of each is enough: rules go by folder.
  const built = ['/assets/', '/vendor/'].map((dir) => files.find((f) => f.startsWith(dir)));
  expect(built.every(Boolean), '/ links no built files');

  for (const file of ['/', '/embed.js', ...built.filter(Boolean)]) {
    const response = await get(site + file);
    expect(response.status === 200, `${file} answered ${response.status}`);
    for (const rule of rules.filter((r) => new RegExp(`^${r.source}$`).test(file))) {
      for (const { key, value } of rule.headers) {
        const actual = response.headers.get(key);
        expect(actual === value, `${file}: ${key} is ${actual === null ? 'missing' : `"${actual}"`}, not as in vercel.json`);
      }
    }
    await response.body?.cancel();
  }

  // Host pages load the SDK from its fixed address: any origin may, and a fix or rollback must reach them soon.
  const sdk = await get(`${site}/embed.js`);
  expect(/javascript/.test(sdk.headers.get('content-type') ?? ''), `/embed.js is ${sdk.headers.get('content-type')}`);
  expect(sdk.headers.get('access-control-allow-origin') === '*', '/embed.js can no longer be read cross-origin');
  const maxAge = Number(/max-age=(\d+)/.exec(sdk.headers.get('cache-control') ?? '')?.[1] ?? 0);
  expect(maxAge <= 3600, `/embed.js is cached for ${maxAge} s`);

  // Without the basemap the site is up but useless.
  const style = fs.readFileSync(path.resolve(import.meta.dirname, '../src/core/basemap/style.ts'), 'utf8');
  const tiles = /DEFAULT_TILES_URL = '([^']+)'/.exec(style)?.[1];
  const tileJson = await get(tiles, { headers: { origin: site } });
  expect(tileJson.status === 200, `${tiles} answered ${tileJson.status}`);
  expect(['*', site].includes(tileJson.headers.get('access-control-allow-origin')), `${tiles} doesn't allow ${site}`);
  return found;
}

// A deploy can take a moment to reach every edge location.
const attempts = process.env.CI ? 6 : 1;
let found = [];
for (let i = 0; i < attempts; i++) {
  if (i) await new Promise((resolve) => setTimeout(resolve, 15_000));
  found = await problems().catch((err) => [String(err)]);
  if (!found.length) break;
}
for (const problem of found) console.error(process.env.CI ? `::error::${problem}` : `✗ ${problem}`);
if (!found.length) console.log(`${site} matches vercel.json`);
process.exitCode = found.length ? 1 : 0;
