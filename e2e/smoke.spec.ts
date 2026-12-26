import { closeMenu, colourAt, expect, REMOTE_DATA_URL, rightClickMapCentre, solidPng, SQUARE, test, WATER } from './fixtures';
import { SLOW } from './slow';

const layersButton = /^Layers/;

test('boots to a drawn map with the toolbar', async ({ page }) => {
  const response = await page.goto('/');
  // The tests run under the production Content-Security-Policy (vercel.json), so a violation fails them.
  expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
  await expect(page).toHaveTitle(/geojson\.app/);
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
  const tools = page.getByRole('navigation', { name: 'Map tools' });
  for (const name of ['Import', 'Layers', 'Measure']) await expect(tools.getByRole('button', { name })).toBeVisible();
  // The basemap is drawn (the stub tiles are all water)…
  await expect.poll(() => colourAt(page, 900, 300)).toEqual(WATER.light);
  // …and the engine is running once the map answers a right-click.
  await rightClickMapCentre(page, 'Add Marker');
});

test('imports a file, selects it on the map, shows and deletes the feature', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({
    name: 'square.geojson',
    mimeType: 'application/geo+json',
    buffer: Buffer.from(JSON.stringify(SQUARE)),
  });

  const menu = await rightClickMapCentre(page, 'View Properties');
  await expect(menu).toContainText('Test Square');
  await menu.getByRole('menuitem', { name: 'View Properties' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('pinned');
  // `_`-prefixed properties are internal and never shown.
  await expect(dialog).not.toContainText('_secret');
  await expect(dialog).not.toContainText('_fid');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const deleteMenu = await rightClickMapCentre(page, 'Delete Feature');
  await deleteMenu.getByRole('menuitem', { name: 'Delete Feature' }).click();
  await rightClickMapCentre(page, 'Add Marker');
  await expect(page.getByRole('menuitem', { name: 'Delete Feature' })).toHaveCount(0);
});

test('rejects a file that is not GeoJSON with a message', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Import' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({
    name: 'broken.geojson',
    mimeType: 'application/geo+json',
    buffer: Buffer.from('{ not json'),
  });
  await expect(page.getByRole('alert')).toContainText('broken.geojson');
});

test('a shared ?geojson= link loads, and survives theme and projection changes', async ({ page }) => {
  await page.goto(`/?geojson=${encodeURIComponent(REMOTE_DATA_URL)}`);
  await rightClickMapCentre(page, 'Zoom to Feature');
  await closeMenu(page);

  await page.getByRole('button', { name: 'Map settings' }).click();
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByText('Globe').click();
  await page.getByRole('button', { name: '3D' }).click();
  await page.keyboard.press('Escape');
  // The style was replaced; the data must have been put back on it.
  await rightClickMapCentre(page, 'Zoom to Feature');
});

test('lists, hides and shows a layer from the Layers panel', async ({ page }) => {
  await page.goto(`/?geojson=${encodeURIComponent(REMOTE_DATA_URL)}`);
  await rightClickMapCentre(page, 'Zoom to Feature');
  await closeMenu(page);

  await page.getByRole('button', { name: layersButton }).click();
  const panel = page.getByRole('region', { name: 'Layers' });
  const row = page.getByRole('button', { name: /Test Square/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');

  await panel.getByRole('button', { name: 'Hide feature' }).click();
  // The map redraws a moment after the click, so ask it more than once.
  await expect(async () => {
    await rightClickMapCentre(page, 'Add Marker');
    const hits = await page.getByRole('menuitem', { name: 'Zoom to Feature' }).count();
    await closeMenu(page);
    expect(hits).toBe(0);
  }).toPass({ timeout: 20_000 * SLOW });
  await panel.getByRole('button', { name: 'Show feature' }).click();
  await rightClickMapCentre(page, 'Zoom to Feature');
});

test('measures a distance and undoes the last point', async ({ page }) => {
  await page.goto('/');
  await rightClickMapCentre(page, 'Measure Distance');
  await page.getByRole('menuitem', { name: 'Measure Distance' }).click();
  await expect(page.getByText('Tap another point')).toBeVisible();
  await page.mouse.click(800, 300);
  await expect(page.getByText('Total distance')).toBeVisible();
  await expect(page.getByText(/^\+[\d.]+ km$/)).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(page.getByText('Tap another point')).toBeVisible();
});

test('search pins a place', async ({ page }) => {
  await page.goto('/');
  await rightClickMapCentre(page, 'Add Marker');
  await closeMenu(page);
  await page.getByRole('textbox', { name: 'Search places' }).fill('Kathmandu');
  await page.getByRole('option', { name: /Kathmandu/ }).click();
  // Selecting the pin opens the Layers panel with its row pressed.
  await expect(page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: /Kathmandu/ })).toHaveAttribute('aria-pressed', 'true');
});

test('opens a story at a chapter and steps through it', async ({ page }) => {
  await page.goto('/?story=bhotekoshi-2026&chapter=corridor');
  await expect(page.getByText(/^2 of \d+$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A corridor of trade, power and towns' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(/^3 of \d+$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The mountain fails' })).toBeVisible();
  await expect(page).toHaveURL(/[?&]chapter=source(&|$)/);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('panels open as sheets above a tab bar that fits', async ({ page }) => {
    await page.goto('/');
    const tools = page.getByRole('navigation', { name: 'Map tools' });
    await tools.getByRole('button', { name: 'Import' }).tap();
    await expect(page.getByText('Try a demo')).toBeVisible();
    await expect(page.getByRole('button', { name: /Collapse|Expand/ }).first()).toBeVisible();
    // The bar is fixed, so the page's own width would not show it overflowing.
    expect(await tools.evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBeLessThanOrEqual(0);
    const box = await tools.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  });
});

test('points are drawn on a globe with 3D terrain', async ({ page }) => {
  test.setTimeout(150_000); // CI draws terrain without a graphics card
  // MapLibre 6.23.0 drew no points or labels here at mid zooms, and logged nothing.
  // It takes ground above sea level: (135,208,0) is a 2000 m plateau.
  let terrainZoom = -1;
  await page.route('https://s3.amazonaws.com/**', (route) => {
    terrainZoom = Math.max(terrainZoom, Number(/terrarium\/(\d+)\//.exec(route.request().url())?.[1]));
    return route.fulfill({ body: solidPng(256, [135, 208, 0]), contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } });
  });
  const at = [85, 28];
  const points = [[0, 0], [0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05]].map(([dx, dy]) => ({
    type: 'Feature',
    properties: { 'marker-color': '#ff00ff', 'marker-size': 'large' },
    geometry: { type: 'Point', coordinates: [at[0] + dx, at[1] + dy] },
  }));
  await page.route('https://data.example.com/globe/*', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: route.request().url().endsWith('story.json')
        ? {
            version: 1,
            title: 'Globe',
            layers: [{ id: 'points', type: 'geojson', name: 'Points', url: 'https://data.example.com/globe/points.geojson' }],
            chapters: [{ id: 'one', title: 'One', body: '', layers: ['points'], terrain: true, camera: { center: at, zoom: 10, pitch: 30, bearing: 0 } }],
          }
        : { type: 'FeatureCollection', features: points },
    }),
  );
  await page.goto(`/?embed=1&chrome=none&projection=globe&story=${encodeURIComponent('https://data.example.com/globe/story.json')}`);

  const magentaPixels = async () => {
    const png = (await page.screenshot()).toString('base64');
    return page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data: px } = context.getImageData(0, 0, image.width, image.height);
      let count = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] > 200 && px[i + 1] < 90 && px[i + 2] > 200) count++;
      return count;
    }, png);
  };
  // The points show at once and, when broken, disappear as the terrain arrives:
  // wait until the camera is down at zoom 10, where the difference is plain, and
  // the picture has settled. Then look.
  await expect.poll(() => terrainZoom, { timeout: 60_000 }).toBeGreaterThanOrEqual(9);
  let last = -1;
  await expect
    .poll(async () => {
      await page.waitForTimeout(1500);
      const now = await magentaPixels();
      const settled = Math.abs(now - last) < 50;
      last = now;
      return settled;
    }, { timeout: 60_000 })
    .toBe(true);
  expect(last, 'marker-coloured pixels once settled').toBeGreaterThan(200);
});
