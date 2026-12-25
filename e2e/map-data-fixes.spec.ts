import { test as plainTest } from '@playwright/test';
import { expect, rightClickMapCentre, test } from './fixtures';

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
