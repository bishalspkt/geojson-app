import type { BrowserContext, Page } from '@playwright/test';
import { closeMenu, expect, REMOTE_DATA_URL, rightClickMapCentre, SQUARE, test } from './fixtures';

const geojson = (name: string, body: unknown) => ({
  name,
  mimeType: 'application/geo+json',
  buffer: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
});
const points = (names: unknown[]) => ({
  type: 'FeatureCollection',
  features: names.map((name, i) => ({ type: 'Feature', properties: { name }, geometry: { type: 'Point', coordinates: [i, i] } })),
});

const STORY_LAYER = 'Story square';
/** A two-chapter story served next to the app; both chapters show the same layer. */
async function openTestStory(page: Page) {
  // By path: a glob would also match the page's own `?story=…` URL.
  await page.route((url) => url.pathname === '/e2e-story/story.json', (route) =>
    route.fulfill({
      json: {
        version: 1,
        title: 'Test story',
        layers: [{ id: 'square', type: 'geojson', name: STORY_LAYER, url: 'square.geojson' }],
        chapters: ['one', 'two'].map((id) => ({
          id,
          title: `Chapter ${id}`,
          body: 'Text',
          camera: { center: [0, 0], zoom: 2 },
          layers: ['square'],
        })),
      },
    }),
  );
  await page.route((url) => url.pathname === '/e2e-story/square.geojson', (route) => route.fulfill({ json: SQUARE }));
  await page.goto('/?story=/e2e-story/story.json');
  await expect(page.getByRole('heading', { name: 'Chapter one' })).toBeVisible();
}
const tool = (page: Page, name: string | RegExp) => page.getByRole('navigation', { name: 'Map tools' }).getByRole('button', { name });
const layersPanel = (page: Page) => page.getByRole('region', { name: 'Layers' });

test('the Layers panel lists and sorts features whose names are not text', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles(geojson('zones.geojson', points([12, 5, { en: 'A' }, 'Beta'])));
  const rows = layersPanel(page).locator('li button[aria-pressed]');
  await expect(rows).toHaveText(['12', '5', 'Point 3', 'Beta']);
  await layersPanel(page).getByText('A–Z').click();
  await expect(rows).toHaveText(['Point 1', '12', '5', 'Beta']);
});

test('a slow link does not replace a file imported after it', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(REMOTE_DATA_URL, async (route) => {
    await held;
    await route.fulfill({ json: SQUARE, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'GeoJSON URL' }).fill(REMOTE_DATA_URL);
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await page.locator('input[type=file]').setInputFiles(geojson('newer.geojson', points(['Newer'])));
  await expect(layersPanel(page).getByText('newer', { exact: true })).toBeVisible();

  const answered = page.waitForResponse(REMOTE_DATA_URL);
  release();
  await (await answered).finished();
  await page.waitForTimeout(500);
  await expect(layersPanel(page).getByText('newer', { exact: true })).toBeVisible();
  await expect(layersPanel(page).getByText('square', { exact: true })).toHaveCount(0);
});

test('a failed import leaves the open story alone', async ({ page }) => {
  await openTestStory(page);
  await tool(page, 'Import').click();
  await page.locator('input[type=file]').setInputFiles(geojson('broken.geojson', '{ not json'));
  await expect(page.getByRole('alert')).toContainText('broken.geojson');
  await tool(page, 'Stories').click();
  await expect(page.getByRole('heading', { name: 'Chapter one' })).toBeVisible();
});

test('the story link leaves the address bar with the story', async ({ page }) => {
  await openTestStory(page);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page).toHaveURL('/?story=/e2e-story/story.json&chapter=two');
  await page.getByRole('button', { name: 'Exit story' }).click();
  await expect(page).toHaveURL('/');
});

test('importing a file over a story removes the story link too', async ({ page }) => {
  await openTestStory(page);
  await tool(page, 'Import').click();
  await page.locator('input[type=file]').setInputFiles(geojson('mine.geojson', points(['Mine'])));
  await expect(layersPanel(page).getByText('mine', { exact: true })).toBeVisible();
  await expect(page).toHaveURL('/');
});

test('Clear all removes the reader\'s own layers, never the open story\'s', async ({ page }) => {
  await openTestStory(page);
  await rightClickMapCentre(page, 'Add Marker');
  await page.getByRole('menuitem', { name: 'Add Marker' }).click();
  await closeMenu(page);
  if (!(await layersPanel(page).isVisible())) await tool(page, /^Layers/).click();
  await expect(layersPanel(page).getByText('Annotations')).toBeVisible();

  const clearAll = layersPanel(page).getByRole('button', { name: 'Clear all' });
  await clearAll.click();
  await expect(layersPanel(page).getByText('Annotations')).toHaveCount(0);
  await expect(layersPanel(page).getByText(STORY_LAYER)).toBeVisible();
  await expect(clearAll).toHaveCount(0);
});

test('a story that fails to open leaves the open one readable and says why', async ({ page }) => {
  await openTestStory(page);
  await page.route((url) => url.pathname === '/stories/bhotekoshi-2026/story.json', (route) => route.fulfill({ json: { version: 1 } }));
  await tool(page, 'Import').click();
  await page.getByRole('button', { name: /Bhote Koshi/ }).click();
  await expect(page.getByRole('status')).toContainText("Couldn't open the story");
  await expect(page.getByRole('heading', { name: 'Chapter one' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Chapter two' })).toBeVisible();
  await expect(page).toHaveURL('/?story=/e2e-story/story.json&chapter=two');
});

test('search titles an address by its street, and Enter picks the first result', async ({ page }) => {
  const address = (osm_id: number, housenumber: string, district: string) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [13.4, 52.5] },
    properties: {
      osm_type: 'N', osm_id, osm_key: 'place', osm_value: 'house', type: 'house',
      housenumber, street: 'Hauptstraße', district, city: 'Berlin', country: 'Germany',
    },
  });
  await page.route('https://photon.komoot.io/**', (route) => {
    const longer = new URL(route.request().url()).searchParams.get('q') === 'Hauptstrasse 5b';
    const features = longer ? [address(3, '5b', 'Wilhelmsruh')] : [address(1, '5', 'Staaken'), address(2, '5', 'Schöneberg')];
    return route.fulfill({ json: { type: 'FeatureCollection', features }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Search places' });
  await input.fill('Hauptstrasse 5');
  await expect(page.getByRole('option')).toContainText(['Hauptstraße 5', 'Hauptstraße 5']);
  await expect(page.getByRole('option').first()).toContainText('Staaken');

  // Enter straight after typing: the list on screen is still the previous query's.
  await input.press('b');
  await input.press('Enter');
  await expect(page.getByRole('option')).toHaveCount(0);
  await expect(layersPanel(page).getByRole('button', { name: 'Hauptstraße 5b' })).toHaveAttribute('aria-pressed', 'true');
});

test('Enter waits for its own answer, unless the user does something else first', async ({ page }) => {
  const place = (osm_id: number, name: string) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [13.4, 52.5] },
    properties: { osm_type: 'N', osm_id, osm_key: 'place', osm_value: 'town', type: 'city', name, country: 'Germany' },
  });
  let answer = () => {};
  await page.route('https://photon.komoot.io/**', async (route) => {
    const slow = new URL(route.request().url()).searchParams.get('q')?.startsWith('Berlin');
    if (slow) await new Promise<void>((resolve) => (answer = resolve));
    const features = slow ? [place(3, 'Berlin')] : [place(1, 'Berka'), place(2, 'Bernau')];
    await route.fulfill({ json: { type: 'FeatureCollection', features }, headers: { 'access-control-allow-origin': '*' } }).catch(() => {});
  });
  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Search places' });
  const row = (name: string) => layersPanel(page).getByRole('button', { name });

  // Confirming characters in an input method is not a choice.
  await input.fill('Ber');
  await expect(page.getByRole('option')).toHaveCount(2);
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(page.getByRole('option')).toHaveCount(2);

  await input.fill('Berlin');
  await input.press('Enter');
  await page.getByRole('option', { name: /Bernau/ }).click(); // from the previous list, while Berlin is on its way
  await expect(row('Bernau')).toHaveAttribute('aria-pressed', 'true');
  answer();
  await page.waitForTimeout(500);
  await expect(row('Bernau')).toHaveAttribute('aria-pressed', 'true');
  await expect(row('Berlin')).toHaveCount(0);

  // Escape, and a click elsewhere, take the Enter back too.
  const leave = { Escape: () => page.keyboard.press('Escape'), 'a click on the map': () => page.mouse.click(700, 500) };
  for (const [how, act] of Object.entries(leave)) {
    const query = `Berlin before ${how}`;
    const asked = page.waitForRequest((request) => new URL(request.url()).searchParams.get('q') === query);
    await input.fill(query);
    await input.press('Enter');
    await asked;
    await act();
    answer();
    await page.waitForTimeout(500);
    await expect(row('Berlin'), how).toHaveCount(0);
  }
});

test('a blocked clipboard is reported', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'));
  });
  await page.goto(`/?geojson=${encodeURIComponent(REMOTE_DATA_URL)}`);
  await rightClickMapCentre(page, 'View Properties');
  await page.getByRole('menuitem', { name: 'View Properties' }).click();
  await page.getByRole('button', { name: 'Copy JSON' }).click();
  await expect(page.getByText("Couldn't copy to the clipboard")).toBeVisible();
});

test('the compass arrow points at north', async ({ page }) => {
  await page.goto('/');
  await rightClickMapCentre(page, 'Add Marker');
  await closeMenu(page);
  await page.locator('canvas.maplibregl-canvas').focus();
  const arrow = page.getByRole('button', { name: 'Reset bearing to north' }).locator('svg');
  const rotation = async () => Math.round(Number(/rotate\((.+)deg\)/.exec((await arrow.getAttribute('style', { timeout: 2000 })) ?? '')?.[1]));
  // Shift+arrow turns the map 15° at a time.
  for (let step = 1; step <= 6; step++) {
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => Math.abs(await rotation())).toBe(15 * step);
  }
  const { dx, dy } = await arrow.evaluate((svg) => {
    const shape = svg.querySelector<SVGGeometryElement>('path, polygon')!;
    const box = svg.getBoundingClientRect();
    const length = shape.getTotalLength();
    // The tip: the highest point of the icon before it is turned.
    const outline = Array.from({ length: 200 }, (_, i) => shape.getPointAtLength((length * i) / 200));
    const top = outline.reduce((a, b) => (b.y < a.y ? b : a)).matrixTransform(shape.getScreenCTM()!);
    return { dx: top.x - (box.x + box.width / 2), dy: top.y - (box.y + box.height / 2) };
  });
  // The map has turned a quarter, with east at the top: north is exactly to the left.
  expect(dx).toBeLessThan(-5);
  expect(Math.abs(dy)).toBeLessThan(1);
});

test('an embed never opens a context menu with nothing in it', async ({ page }) => {
  await page.goto(`/?embed=1&center=100,0&zoom=3&geojson=${encodeURIComponent(REMOTE_DATA_URL)}`);
  await rightClickMapCentre(page, 'Zoom to Feature');
  await closeMenu(page);
  await page.mouse.click(1240, 40, { button: 'right' }); // empty map
  await page.waitForTimeout(300);
  await expect(page.getByRole('menu')).toHaveCount(0);
});

/** A page of its own: these tests break the app on purpose, so the fixture's "no errors logged" does not apply. */
async function brokenPage(context: BrowserContext) {
  const page = await context.newPage();
  await page.route((url) => url.hostname !== 'localhost', (route) => route.abort());
  return page;
}

test('a map that cannot start names the reason, not the connection', async ({ context }) => {
  const noWebGl = await brokenPage(context);
  await noWebGl.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await noWebGl.goto('/');
  await expect(noWebGl.getByRole('status')).toContainText("The map couldn't start: WebGL 2");
  await expect(noWebGl.getByRole('status')).not.toContainText('connection');

  const offline = await brokenPage(context);
  await offline.route('**/assets/map-runtime-*.js', (route) => route.abort());
  await offline.goto('/');
  await expect(offline.getByRole('status')).toContainText('Check your connection');
});

test('an embed whose bridge fails to load tells the host page', async ({ context, baseURL }) => {
  const page = await brokenPage(context);
  await page.route('**/assets/bridge-*.js', (route) => route.abort());
  await page.route('https://host.example/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><script>addEventListener('message', (e) => { if (e.data.event === 'error') document.title = JSON.stringify(e.data.payload); });</script><iframe src="${baseURL}/?embed=1"></iframe>`,
    }),
  );
  const logged = page.waitForEvent('console', (m) => m.type() === 'error' && m.text().includes('[geojson.app embed]'));
  await page.goto('https://host.example/');
  await logged;
  await expect(page).toHaveTitle(/load_failed/);
});
