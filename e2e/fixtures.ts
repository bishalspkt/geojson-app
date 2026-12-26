import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { test as base, expect, type Page, type Request, type Route } from '@playwright/test';
import { SLOW } from './slow';

/** A solid-colour RGB PNG. (128,0,0) decodes to 0 m in the Terrarium elevation encoding. */
export function solidPng(size: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: size }, () => Buffer.from(rgb)))]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Layers of the Protomaps basemap schema (v4); MapLibre logs an error for style layers without one. */
const BASEMAP_LAYERS = ['boundaries', 'buildings', 'earth', 'landcover', 'landuse', 'places', 'pois', 'roads', 'water'];

/** A vector tile that is all water: one polygon over the whole tile in the layer `water`. */
const WATER_TILE = (() => {
  const field = (tag: number, bytes: number[]) => [tag, bytes.length, ...bytes];
  // Move to 0,0; three lines round the 4096-unit square; close.
  const square = [9, 0, 0, 26, 0x80, 0x40, 0, 0, 0x80, 0x40, 0xff, 0x3f, 0, 15];
  const polygon = [0x18, 3, ...field(0x22, square)];
  const layer = [0x78, 2, ...field(0x0a, [...Buffer.from('water')]), ...field(0x12, polygon), 0x28, 0x80, 0x20];
  return Buffer.from(field(0x1a, layer));
})();

/** What the basemap paints water with (Protomaps light and dark). */
export const WATER = { light: [128, 222, 234], dark: [49, 53, 63] };

const FLAT_TERRAIN = solidPng(256, [128, 0, 0]);
const MARKER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15"><circle cx="7.5" cy="7.5" r="6"/></svg>';

export const REMOTE_DATA_URL = 'https://data.example.com/square.geojson';

/** A big polygon, so clicking the middle of the map always hits it after the camera fits. */
export const SQUARE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Test Square', status: 'pinned', _secret: 'internal' },
      geometry: { type: 'Polygon', coordinates: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] },
    },
  ],
};

const PLACE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [85.324, 27.717] },
      properties: { osm_type: 'R', osm_id: 1, osm_key: 'place', osm_value: 'city', type: 'city', name: 'Kathmandu', country: 'Nepal' },
    },
  ],
};

const reply = (route: Route, body: string | Buffer, contentType: string) =>
  route.fulfill({ body, contentType, headers: { 'access-control-allow-origin': '*' } });
const json = (route: Route, body: unknown) => reply(route, JSON.stringify(body), 'application/json');

async function stubThirdParties(page: Page, unexpected: string[]) {
  await page.route(
    (url) => url.hostname !== 'localhost' && /^https?:$/.test(url.protocol),
    async (route) => {
      const url = new URL(route.request().url());
      switch (url.hostname) {
        case 'tiles.geojson.app':
          if (url.pathname.endsWith('.mvt')) return reply(route, WATER_TILE, 'application/x-protobuf');
          if (/^\/\d{8}\.json$/.test(url.pathname)) {
            return json(route, {
              tilejson: '3.0.0',
              tiles: ['https://tiles.geojson.app/stub/{z}/{x}/{y}.mvt'],
              minzoom: 0,
              maxzoom: 15,
              vector_layers: BASEMAP_LAYERS.map((id) => ({ id, fields: {} })),
            });
          }
          break;
        case 'protomaps.github.io':
          if (url.pathname.endsWith('.json')) return json(route, {});
          if (url.pathname.endsWith('.png')) return reply(route, solidPng(1, [0, 0, 0]), 'image/png');
          return reply(route, Buffer.alloc(0), 'application/x-protobuf');
        case 's3.amazonaws.com':
          return reply(route, FLAT_TERRAIN, 'image/png');
        case 'cdn.jsdelivr.net':
          return reply(route, MARKER_SVG, 'image/svg+xml');
        case 'photon.komoot.io':
          return json(route, PLACE);
        case 'data.example.com':
          return json(route, SQUARE);
        case 'www.googletagmanager.com':
          return reply(route, '', 'text/javascript');
        case 'host.example':
          return route.fallback();
      }
      // Only in builds with a PostHog token (a local .env); CI has none.
      if (url.hostname.endsWith('.posthog.com')) {
        const script = route.request().resourceType() === 'script';
        return script ? reply(route, '', 'text/javascript') : json(route, {});
      }
      unexpected.push(url.href);
      return route.abort();
    },
  );
}

/**
 * `page` with third parties stubbed. The test fails if the page logged an
 * error, threw, or called a host nobody listed above.
 */
export const test = base.extend({
  page: async ({ page }, runTest) => {
    const problems: string[] = [];
    const unexpected: string[] = [];
    const cancelled: Request[] = [];
    page.on('requestfailed', (request) => {
      if (request.failure()?.errorText === 'net::ERR_ABORTED') cancelled.push(request);
    });
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console: ${msg.text()} (${msg.location().url})`);
    });
    await stubThirdParties(page, unexpected);
    await runTest(page);
    // Removing an embed that is still loading cancels its requests, and MapLibre may just manage to log that.
    const ofRemovedFrames = cancelled.filter((request) => !request.isNavigationRequest() && request.frame().isDetached()).map((request) => request.url());
    const real = problems.filter((text) => !(text.includes('Failed to fetch') && ofRemovedFrames.some((url) => text.includes(url))));
    expect(real, 'errors logged by the page').toEqual([]);
    expect(unexpected, 'requests to hosts the tests do not know').toEqual([]);
  },
});

export { expect };

/**
 * Close the context menu if it is open. A click dispatched on `window` reaches
 * only the menu's own outside-click listener, so it is safe to repeat; Escape
 * would close the panel behind when the menu is already gone.
 */
export async function closeMenu(page: Page) {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new MouseEvent('click')));
    await expect(page.getByRole('menu')).toBeHidden({ timeout: 250 });
  }).toPass();
}

/** The colour on screen at a point, as [red, green, blue]. */
export async function colourAt(page: Page, x: number, y: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' });
  const data: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  // One pixel: a filter byte, then its raw channels.
  return [...inflateSync(Buffer.concat(data))].slice(1, 4);
}

/** Open the context menu on whatever is drawn at the middle of the map. */
export async function rightClickMapCentre(page: Page, expectedItem: string) {
  const menu = page.getByRole('menu');
  // The camera may still be flying to the data, so try until the menu is for the right thing.
  await expect(async () => {
    await closeMenu(page);
    await page.mouse.click(640, 400, { button: 'right' });
    await expect(menu.getByRole('menuitem', { name: expectedItem })).toBeVisible({ timeout: 1000 * SLOW });
  }).toPass({ timeout: 20_000 * SLOW });
  return menu;
}
