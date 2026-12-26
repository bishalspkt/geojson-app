import { colourAt, expect, REMOTE_DATA_URL, SQUARE, test, WATER } from './fixtures';
import { SLOW } from './slow';

/** A third-party page that loads the SDK exactly as docs/embed.md shows. */
const HOST_URL = 'https://host.example/';

test('a third-party page drives the map through embed.js', async ({ page, baseURL }) => {
  await page.route(HOST_URL, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>host</title><link rel="icon" href="data:,"><div id="map" style="width:900px;height:600px"></div><script src="${baseURL}/embed.js"></script>`,
    }),
  );
  await page.goto(HOST_URL);

  const state = await page.evaluate(
    async (square) => {
      type Sdk = (action: 'create', opts: unknown) => Record<string, (...args: unknown[]) => Promise<unknown>>;
      const map = (window as unknown as { GeoJSONApp: Sdk }).GeoJSONApp('create', {
        element: '#map',
        center: [10, 10],
        zoom: 3,
        chrome: 'none',
      });
      const clicks: unknown[] = [];
      (map.on as unknown as (e: string, cb: (p: unknown) => void) => void)('click', (p) => clicks.push(p));
      (window as unknown as { clicks: unknown[] }).clicks = clicks;
      await map.ready();
      const zoom = await map.getZoom();
      const start = await map.getCenter();
      await map.addLayer({ id: 'mine', data: square });
      const layers = await map.listLayers();
      await map.setTheme('dark');
      await map.setProjection('globe');
      await map.jumpTo({ center: [0, 0], zoom: 3 });
      const center = await map.getCenter();
      const badCall = await map.setTheme('no-such-theme').then(
        () => 'resolved',
        (e: Error & { code: string }) => e.code,
      );
      await map.removeLayer('mine');
      const afterRemove = await map.listLayers();
      await map.setGeoJSON(JSON.stringify(square));
      const afterSet = await map.listLayers();
      await map.jumpTo({ center: [0, 0], zoom: 3 });
      return { zoom, start, layers, center, badCall, afterRemove, afterSet };
    },
    SQUARE,
  );

  expect(state.zoom).toBeCloseTo(3, 5);
  expect(state.start).toEqual([expect.closeTo(10, 5), expect.closeTo(10, 5)]);
  expect(state.layers).toMatchObject([{ id: 'mine', featureCount: 1 }]);
  expect(state.center).toEqual([expect.closeTo(0, 5), expect.closeTo(0, 5)]);
  expect(state.badCall).toBe('method_failed');
  expect(state.afterRemove).toEqual([]);
  expect(state.afterSet).toHaveLength(1);

  // A click on rendered data reaches the host, without internal properties.
  await expect(async () => {
    await page.mouse.click(450, 300);
    const hit = await page.evaluate(() =>
      (window as unknown as { clicks: { features: { properties: Record<string, unknown> }[] }[] }).clicks.find((c) => c.features.length > 0),
    );
    expect(hit?.features[0].properties).toEqual({ name: 'Test Square', status: 'pinned' });
  }).toPass({ timeout: 20_000 * SLOW });
});

// Some sites show embeds this way. The page then has no origin, so MapLibre can't
// load its worker from ours and starts it from a `data:` address instead.
test('an embed draws its data inside a sandboxed frame', async ({ page, baseURL }) => {
  // The site lets any origin read its files; `vite preview` doesn't.
  await page.route(`${baseURL}/**`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': '*' } });
  });
  await page.route(HOST_URL, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>host</title><link rel="icon" href="data:,">
        <iframe sandbox="allow-scripts" style="width:900px;height:600px;border:0" src="${baseURL}/?embed=1&chrome=none&center=0,0&zoom=3&geojson=${encodeURIComponent(REMOTE_DATA_URL)}"></iframe>
        <script>window.clicks = []; addEventListener('message', (e) => e.data.event === 'click' && clicks.push(e.data));</script>`,
    }),
  );
  await page.goto(HOST_URL);
  await expect(async () => {
    await page.mouse.click(450, 300);
    const clicks = await page.evaluate(() => JSON.stringify((window as unknown as { clicks: unknown[] }).clicks));
    expect(clicks).toContain('Test Square');
  }).toPass({ timeout: 20_000 * SLOW });
});

test('embed URL parameters set the data, theme and chrome', async ({ page }) => {
  await page.goto(`/?embed=1&chrome=full&theme=dark&geojson=${encodeURIComponent(REMOTE_DATA_URL)}`);
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('navigation', { name: 'Map tools' }).getByRole('button', { name: /^Layers/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: /Test Square/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import' })).toHaveCount(0);
});

test('embed URL parameters set the projection, camera and basemap theme', async ({ page }) => {
  // Zoomed right out, the flat map repeats to the edges; a globe leaves the corners empty.
  await page.goto('/?embed=1&chrome=none&theme=dark&center=0,0&zoom=1');
  await expect.poll(() => colourAt(page, 640, 400)).toEqual(WATER.dark);
  await expect.poll(() => colourAt(page, 100, 400)).toEqual(WATER.dark);
  await page.goto('/?embed=1&chrome=none&theme=dark&center=0,0&zoom=1&projection=globe');
  await expect.poll(() => colourAt(page, 640, 400)).toEqual(WATER.dark);
  await expect.poll(() => colourAt(page, 100, 400)).not.toEqual(WATER.dark);
});
