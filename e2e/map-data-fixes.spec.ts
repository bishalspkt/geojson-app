import { test as plainTest, type Page } from '@playwright/test';
import { expect, rightClickMapCentre, SQUARE, test } from './fixtures';

const file = (name: string, data: unknown) => ({
  name,
  mimeType: 'application/geo+json',
  buffer: Buffer.from(JSON.stringify(data)),
});
const points = (...coordinates: number[][]) => ({
  type: 'FeatureCollection',
  features: coordinates.map((c, i) => ({
    type: 'Feature',
    properties: { name: `Point ${i + 1}` },
    geometry: { type: 'Point', coordinates: c },
  })),
});

/** Half the world, with the 3D bbox every USGS feed carries: read as 2D, its north would be 120°. */
const WITH_3D_BBOX = {
  type: 'FeatureCollection',
  bbox: [-120, -60, 7.4, 120, 60, 649.7],
  features: [
    {
      type: 'Feature',
      properties: { name: 'Wide' },
      geometry: { type: 'Polygon', coordinates: [[[-120, -60], [120, -60], [120, 60], [-120, 60], [-120, -60]]] },
    },
  ],
};

test.describe('data whose extent MapLibre cannot frame', () => {
  const cases: Record<string, { data: unknown; menu: string; notice?: RegExp }> = {
    'a 6-number bbox, as in USGS feeds': { data: WITH_3D_BBOX, menu: 'Zoom to Feature' },
    'projected coordinates': {
      data: points([334873, 6252266], [335000, 6252400]),
      menu: 'Add Marker',
      notice: /aren't longitude and latitude/,
    },
    'null geometries only': {
      data: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Nowhere' }, geometry: null }] },
      menu: 'Add Marker',
    },
  };

  for (const [what, { data, menu, notice }] of Object.entries(cases)) {
    test(`imports a file with ${what} and the app keeps working`, async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
      await page.locator('input[type=file]').setInputFiles(file('data.geojson', data));
      await expect(page.getByRole('region', { name: 'Layers' })).toBeVisible();
      await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
      if (notice) await expect(page.getByText(notice)).toBeVisible();
      await rightClickMapCentre(page, menu);
    });
  }

  test('a shared link to it leaves a working map', async ({ page }) => {
    const url = 'https://data.example.com/quakes.geojson';
    await page.route(url, (route) =>
      route.fulfill({ json: WITH_3D_BBOX, headers: { 'access-control-allow-origin': '*' } }),
    );
    await page.goto(`/?geojson=${encodeURIComponent(url)}`);
    await rightClickMapCentre(page, 'Zoom to Feature');
  });
});

// The shared fixture fails on logged errors, and here an error is the point.
plainTest('an error nothing else catches shows a message, not a blank page', async ({ page }) => {
  await page.route((url) => url.hostname !== 'localhost' && /^https?:$/.test(url.protocol), (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
  // The context menu has no boundary of its own; without a position it cannot render.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('geojson-context-menu', { detail: { x: 100, y: 100, context: { feature: null } } })),
  );
  await expect(page.getByRole('alert')).toContainText('geojson.app stopped working');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
});

test.describe('while basemap tiles are slow', () => {
  const TILES = 'https://tiles.geojson.app/stub/**';

  test('imported data shows without them', async ({ page }) => {
    await page.route(TILES, () => {}); // never answered
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
    await page.locator('input[type=file]').setInputFiles(file('square.geojson', SQUARE));
    await rightClickMapCentre(page, 'Zoom to Feature');
  });

  const HOST_URL = 'https://host.example/';
  /** Opens a host page with an embed; `events` lists what happened, in order. */
  const openEmbed = async (page: Page, baseURL: string | undefined, options = '', listen = '') => {
    await page.route(HOST_URL, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>host</title><link rel="icon" href="data:,"><div id="map" style="width:900px;height:600px"></div><script src="${baseURL}/embed.js"></script>
          <script>window.map = GeoJSONApp('create', { element: '#map', ${options} }); window.events = []; ${listen} map.ready().then(() => events.push('ready'));</script>`,
      }),
    );
    await page.goto(HOST_URL);
  };
  const events = (page: Page) => page.evaluate(() => (window as unknown as { events: string[] }).events);

  test('an embed still becomes ready and takes commands', async ({ page, baseURL }) => {
    await page.route(TILES, () => {});
    const requested = page.waitForRequest(TILES);
    await openEmbed(page, baseURL);
    await requested;
    const since = Date.now();
    await expect.poll(() => events(page)).toEqual(['ready']);
    expect(Date.now() - since, 'wait for the tiles, 3 seconds at most').toBeLessThan(10_000);
    const layers = await page.evaluate(async (square) => {
      const { map } = window as unknown as { map: Record<string, (arg?: unknown) => Promise<unknown>> };
      await map.addLayer({ id: 'mine', data: square });
      return map.listLayers();
    }, SQUARE);
    expect(layers).toMatchObject([{ id: 'mine', featureCount: 1 }]);
  });

  test('an embed hears where the camera went to show its data', async ({ page, baseURL }) => {
    await page.route(TILES, () => {});
    await page.route('https://data.example.com/far.geojson', (route) =>
      route.fulfill({ json: points([84, 27], [86, 29]), headers: { 'access-control-allow-origin': '*' } }),
    );
    await openEmbed(page, baseURL, "geojson: 'https://data.example.com/far.geojson'", "map.on('moveend', (e) => events.push(e.center.map(Math.round).join()));");
    await expect.poll(() => events(page)).toContain('85,28');
  });

  test('an embed reports load after the tiles when they are only a little late', async ({ page, baseURL }) => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const requested = page.waitForRequest(TILES);
    await page.route(TILES, async (route) => {
      await answered;
      await route.fallback();
    });
    await openEmbed(page, baseURL);
    await requested;
    await page.waitForTimeout(500);
    await page.evaluate(() => (window as unknown as { events: string[] }).events.push('tiles'));
    answer();
    await expect.poll(() => events(page)).toEqual(['tiles', 'ready']);
  });
});

// MapLibre logs an error for a layer it rejects, and the fixture fails on it.
test('marker symbols given as names, letters and numbers make a valid layer', async ({ page }) => {
  for (const symbols of [[1, 12], ['bridge', 'a', '7', 1, 12, 2.5]]) {
    const data = points(...symbols.map(() => [10, 10]));
    data.features.forEach((f, i) => Object.assign(f.properties, { 'marker-symbol': symbols[i], 'marker-size': 'large' }));
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
    await page.locator('input[type=file]').setInputFiles(file('symbols.geojson', data));
    await expect(page.getByRole('region', { name: 'Layers' })).toBeVisible();
    await page.keyboard.press('Escape'); // the camera then centres on the whole map
    await rightClickMapCentre(page, 'Zoom to Feature');
  }
});

test('every part of a geometry collection is listed under its own type', async ({ page }) => {
  const geometry = {
    type: 'GeometryCollection',
    geometries: [{ type: 'Point', coordinates: [10, 10] }, { type: 'LineString', coordinates: [[9, 9], [11, 11]] }],
  };
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(file('site.geojson', { type: 'Feature', geometry, properties: { name: 'Site' } }));
  const layers = page.getByRole('region', { name: 'Layers' });
  await expect(layers.getByText('Points', { exact: true })).toBeVisible();
  await expect(layers.getByText('Lines', { exact: true })).toBeVisible();
  await expect(layers.getByText('Polygons', { exact: true })).toHaveCount(0);
});

test.describe('west of UTC', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('dates without a time of day show as that date', async ({ page }) => {
    const data = points([0, 0], [1, 1], [2, 2]);
    const dates = ['2024-01-15', '2024-03-15', '2024-06-15'];
    data.features.forEach((f, i) => Object.assign(f.properties, { date: dates[i] }));
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
    await page.locator('input[type=file]').setInputFiles(file('dates.geojson', data));
    await page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: /timeline|time/i }).first().click();
    const timeline = page.getByRole('region', { name: 'Timeline' });
    await expect(timeline).toContainText('15 Jan 2024');
    await expect(timeline).toContainText('15 Jun 2024');
  });
});
