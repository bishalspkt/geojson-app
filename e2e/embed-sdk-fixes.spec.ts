import type { Page } from '@playwright/test';
import { expect, SQUARE, test } from './fixtures';
import { SLOW } from './slow';

const HOST_URL = 'https://host.example/blog/post.html';
const CORS = { 'access-control-allow-origin': '*' };

type Call = (...args: unknown[]) => Promise<unknown>;
interface Host {
  GeoJSONApp(action: 'create', opts: unknown): { iframe: HTMLIFrameElement; destroy(): void } & Record<
    'ready' | 'flyTo' | 'jumpTo' | 'getZoom' | 'addLayer' | 'listLayers' | 'loadStory',
    Call
  > & { on(event: string, cb: (payload: never) => void): void };
}

/** Open a page on another site that loads embed.js. */
async function openHost(page: Page, baseURL: string | undefined, body = `<script src="${baseURL}/embed.js"></script>`) {
  await page.route(HOST_URL, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>host</title><link rel="icon" href="data:,"><div id="map" style="width:900px;height:600px"></div>${body}`,
    }),
  );
  await page.goto(HOST_URL);
}

test('a relative geojson option is fetched from the host page', async ({ page, baseURL }) => {
  await page.route('https://host.example/data.geojson', (route) => route.fulfill({ json: SQUARE, headers: CORS }));
  await openHost(page, baseURL);
  const layers = await page.evaluate(async () => {
    const map = (window as unknown as Host).GeoJSONApp('create', { element: '#map', geojson: '/data.geojson' });
    await map.ready();
    for (let i = 0; i < 50; i++) {
      const found = (await map.listLayers()) as unknown[];
      if (found.length) return found;
      await new Promise((r) => setTimeout(r, 100));
    }
    return [];
  });
  expect(layers).toMatchObject([{ name: 'data', featureCount: 1 }]);
});

test("another vendor's embed.js later on the page does not become the map's origin", async ({ page, baseURL }) => {
  await page.route('https://www.instagram.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  // Let the parser pass both script tags before the SDK runs, as on a real async load.
  await page.route(`${baseURL}/embed.js`, async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await openHost(
    page,
    baseURL,
    `<script>
      window.GeoJSONApp = window.GeoJSONApp || function () { (window.GeoJSONApp.q = window.GeoJSONApp.q || []).push(arguments); };
    </script>
    <script src="${baseURL}/embed.js" async></script>
    <script>GeoJSONApp("create", { element: "#map" });</script>
    <script async src="https://www.instagram.com/embed.js"></script>`,
  );
  await expect(page.locator('#map iframe')).toHaveAttribute('src', `${baseURL}/?embed=1`);
});

test("nor when the SDK is part of the host's own module bundle", async ({ page, baseURL }) => {
  const sdk = await (await page.request.get(`${baseURL}/embed.js`)).text();
  await page.route('https://geojson.app/**', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.route('https://www.instagram.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('https://host.example/assets/app.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: `${sdk}\nGeoJSONApp("create", { element: "#map" });` }),
  );
  await openHost(page, baseURL, '<script src="https://www.instagram.com/embed.js"></script><script type="module" src="/assets/app.js"></script>');
  await expect(page.locator('#map iframe')).toHaveAttribute('src', 'https://geojson.app/?embed=1');
});

test('destroy() rejects commands that were still waiting for the map', async ({ page, baseURL }) => {
  await openHost(page, baseURL);
  const outcome = await page.evaluate(async () => {
    const map = (window as unknown as Host).GeoJSONApp('create', { element: '#map' });
    const code = (p: Promise<unknown>) => p.then(() => 'resolved', (e: { code: string }) => e.code);
    const queued = Promise.all([code(map.flyTo({ zoom: 4 })), code(map.getZoom()), code(map.ready())]);
    map.destroy();
    return Promise.race([queued, new Promise((r) => setTimeout(() => r('still pending'), 1000))]);
  });
  expect(outcome).toEqual(['destroyed', 'destroyed', 'destroyed']);
});

test('destroy() does not log errors for commands nobody waited for', async ({ page, baseURL }) => {
  // Browsers only report rejections from another site's script when it is loaded with CORS, as production allows.
  await page.route(`${baseURL}/embed.js`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...CORS } });
  });
  await openHost(page, baseURL, `<script src="${baseURL}/embed.js" crossorigin></script>`);
  const uncaught = await page.evaluate(async () => {
    const seen: string[] = [];
    window.addEventListener('unhandledrejection', (e) => seen.push(String(e.reason)));
    const { GeoJSONApp } = window as unknown as Host;
    const early = GeoJSONApp('create', { element: '#map' });
    void early.flyTo({ zoom: 4 });
    early.destroy(); // before the map is ready
    const late = GeoJSONApp('create', { element: '#map' });
    await late.ready();
    void late.flyTo({ zoom: 4 });
    late.destroy(); // with a command on its way
    await new Promise((r) => setTimeout(r, 100));
    return seen;
  });
  expect(uncaught).toEqual([]);
});

test('loadStory() resolves its URL against the host page', async ({ page, baseURL }) => {
  const story = {
    version: 1,
    title: 'Host story',
    layers: [{ id: 'area', type: 'geojson', name: 'Area', url: 'area.geojson' }],
    chapters: [{ id: 'one', title: 'One', body: '', camera: { center: [0, 0], zoom: 3 }, layers: ['area'] }],
  };
  await page.route('https://host.example/blog/trip/story.json', (route) => route.fulfill({ json: story, headers: CORS }));
  await page.route('https://host.example/blog/trip/area.geojson', (route) => route.fulfill({ json: SQUARE, headers: CORS }));
  await openHost(page, baseURL);
  const outcome = await page.evaluate(async () => {
    const map = (window as unknown as Host).GeoJSONApp('create', { element: '#map' });
    await map.ready();
    const missing = await map.loadStory(undefined).then(() => 'resolved', (error: { code: string }) => error.code);
    return [missing, await map.loadStory('trip/story.json')];
  });
  expect(outcome).toEqual(['method_failed', expect.objectContaining({ title: 'Host story' })]);
});

test('width and height options size the iframe; without them it fills its container', async ({ page, baseURL }) => {
  await openHost(page, baseURL);
  const size = () =>
    page.evaluate(async () => {
      // Two frames: resize observers have run by then.
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
      const { width, height } = document.querySelector('#map iframe')!.getBoundingClientRect();
      return [width, height];
    });
  const create = (options: object, containerStyle = 'width:900px;height:600px') =>
    page.evaluate(
      ({ options, containerStyle }) => {
        const el = document.querySelector('#map')!;
        el.replaceChildren();
        el.setAttribute('style', containerStyle);
        (window as unknown as Host).GeoJSONApp('create', { element: '#map', ...options });
      },
      { options, containerStyle },
    );

  await create({ width: '400px', height: '300px' });
  expect(await size()).toEqual([400, 300]);

  // The option is enough on its own: a container without a height takes the map's.
  await create({ height: '300px' }, 'width:900px');
  expect(await size()).toEqual([900, 300]);
  expect(await page.evaluate(() => (document.querySelector('#map') as HTMLElement).offsetHeight)).toBe(300);

  // Not CSS lengths, so the default stays.
  await create({ width: 400, height: 300 });
  expect(await size()).toEqual([900, 600]);

  // `auto` means the default too, and a sized container is never exceeded (it would crop the map).
  await create({ width: 'auto', height: 'auto' });
  expect(await size()).toEqual([900, 600]);
  await create({ height: '500px' }, 'width:900px;height:300px;overflow:hidden');
  expect(await size()).toEqual([900, 300]);

  await create({});
  expect(await size()).toEqual([900, 600]);
  await page.evaluate(() => document.querySelector('#map')!.setAttribute('style', 'width:500px;height:250px'));
  expect(await size()).toEqual([500, 250]);
});

test('an impossible center still gives a working map, and the host page is told', async ({ page, baseURL }) => {
  const warnings: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'warning' && msg.location().url === `${baseURL}/embed.js`) warnings.push(msg.text());
  });
  await openHost(page, baseURL);
  const zoom = await page.evaluate(async () => {
    const map = (window as unknown as Host).GeoJSONApp('create', { element: '#map', center: [-27.47, 153.02], zoom: 8 });
    return Promise.race([map.ready().then(() => map.getZoom()), new Promise((r) => setTimeout(() => r('never ready'), 15_000))]);
  });
  expect(zoom).toBeCloseTo(8, 5);
  expect(warnings).toEqual([expect.stringContaining('the order is [lng, lat]')]);
});

test('click events carry each feature once, as loaded, and a default embed cannot start measuring', async ({ page, baseURL }) => {
  const ring = [[-40, -30], [40, -30], [40, 30], [-40, 30], [-40, -30]];
  const data = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', id: 'host-42', properties: { name: 'Region', tags: { a: 1 }, empty: null }, geometry: { type: 'Polygon', coordinates: [ring] } },
      { type: 'Feature', id: 7, properties: { name: 'Peak' }, geometry: { type: 'Point', coordinates: [3.123456789, 3.123456789, 120] } },
    ],
  };
  await openHost(page, baseURL);
  await page.evaluate(async (fc) => {
    const w = window as unknown as Host & { clicks: { features: unknown[] }[] };
    const map = w.GeoJSONApp('create', { element: '#map', center: [3.123456789, 3.123456789], zoom: 5 });
    w.clicks = [];
    map.on('click', (p) => w.clicks.push(p));
    await map.ready();
    await map.addLayer({ id: 'mine', data: fc });
  }, data);

  const box = (await page.locator('#map iframe').boundingBox())!;
  const clickUntil = async (x: number, y: number, count: number) => {
    let features: unknown[] = [];
    await expect(async () => {
      await page.evaluate(() => ((window as unknown as { clicks: unknown[] }).clicks = []));
      await page.mouse.click(box.x + x, box.y + y);
      await page.waitForFunction(() => (window as unknown as { clicks: unknown[] }).clicks.length > 0, null, { timeout: 1000 * SLOW });
      features = await page.evaluate(() => (window as unknown as { clicks: { features: unknown[] }[] }).clicks[0].features);
      expect(features.length).toBeGreaterThanOrEqual(count);
    }).toPass({ timeout: 20_000 * SLOW });
    return features;
  };

  const both = await clickUntil(450, 300, 2);
  expect(both).toEqual([data.features[1], data.features[0]]);

  const menu = page.frameLocator('#map iframe').getByRole('menu');
  await expect(async () => {
    await page.mouse.click(box.x + 700, box.y + 200, { button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'View Properties' })).toBeVisible({ timeout: 1000 * SLOW });
  }).toPass({ timeout: 20_000 * SLOW });
  await expect(menu.getByRole('menuitem', { name: 'Measure Distance' })).toHaveCount(0);
});
