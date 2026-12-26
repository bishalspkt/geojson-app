import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Page, Request } from '@playwright/test';
import { expect, rightClickMapCentre, closeMenu, SQUARE, test } from './fixtures';

/**
 * What leaves for PostHog and Google Analytics. The normal build has no PostHog
 * token, so this one is built with a dummy token and a reserved host name, and
 * is served as geojson.app, where Google Analytics is on. Nothing here can
 * reach a real project: every request is answered by the test.
 */
const POSTHOG = 'https://posthog.example.com';
const SIGNED_DATA = 'https://data.example.com/SECRET-dataset.geojson?X-Amz-Signature=SECRET-token';
const APP_URL = `https://geojson.app/?geojson=${encodeURIComponent(SIGNED_DATA)}&utm_term=SECRET-term#SECRET-hash`;
const SECRET_DATA = {
  ...SQUARE,
  features: SQUARE.features.map((f) => ({ ...f, properties: { name: 'SECRET-feature' } })),
};

/** Stands in for gtag.js: reports the page view as handled, as the real script does. */
const FAKE_GTAG = `for (const [command, name, params] of dataLayer) if (command === 'event' && name === 'page_view') params.event_callback();`;

/** PostHog holds web vitals back for 5 s, after a first render that is slow on CI. */
const VITALS_TIMEOUT = 40_000;

let dist: string;

// Two workers may each build one at the same time, which Vite refuses without --bypass-lock.
test.beforeAll(() => {
  dist = mkdtempSync(path.join(tmpdir(), 'geojson-privacy-'));
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', dist, '--emptyOutDir', '--bypass-lock'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_browser_test',
      VITE_PUBLIC_POSTHOG_HOST: POSTHOG,
    },
    stdio: 'pipe',
  });
});
test.afterAll(() => rmSync(dist, { recursive: true, force: true }));

// PostHog drops events from browsers that look automated.
test.use({
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
});

function bodyOf(request: Request): string {
  const raw = request.postDataBuffer() ?? Buffer.alloc(0);
  const body = (raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8');
  return body.startsWith('data=') ? Buffer.from(decodeURIComponent(body.slice(5)), 'base64').toString('utf8') : body;
}

/** Serve the build as geojson.app, with the security policy `vite preview` sends (if any), and collect what is sent to PostHog. */
async function serve(page: Page, baseURL: string | undefined) {
  const policy = (await page.request.get(baseURL!)).headers()['content-security-policy'];
  const sent: { url: string; body: string }[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined }); // names HeadlessChrome on CI
  });
  await page.route('https://geojson.app/**', (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({
      path: path.join(dist, pathname === '/' ? 'index.html' : pathname),
      headers: policy ? { 'content-security-policy': policy } : {},
    });
  });
  await page.route('https://data.example.com/**', (route) =>
    route.fulfill({ json: SECRET_DATA, headers: { 'access-control-allow-origin': '*' } }),
  );
  await page.route('https://www.googletagmanager.com/**', (route) =>
    route.fulfill({ body: FAKE_GTAG, contentType: 'text/javascript' }),
  );
  await page.route(`${POSTHOG}/**`, (route) => {
    sent.push({ url: route.request().url(), body: bodyOf(route.request()) });
    return route.fulfill({ json: { status: 1 }, headers: { 'access-control-allow-origin': '*' } });
  });
  const events = () =>
    sent.flatMap(({ body }) => {
      const data = body ? JSON.parse(body) : [];
      return (data.batch ?? data) as { event: string; properties: Record<string, unknown> }[];
    });
  return { sent, events, event: (name: string) => events().find((e) => e.event === name) };
}

/** Everything the page has kept in the browser, URL encoding undone. */
async function storedIn(page: Page): Promise<string> {
  const stored = await page.evaluate(() => JSON.stringify([document.cookie, { ...localStorage }, { ...sessionStorage }]));
  return decodeURIComponent(decodeURIComponent(stored.replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/%(?![0-9a-f]{2})/gi, '%25'));
}

test('analytics gets page views and events, but nothing about the data', async ({ page, baseURL }) => {
  const { sent, events, event } = await serve(page, baseURL);
  await page.goto(APP_URL);
  await expect(page).toHaveTitle(/SECRET-dataset/);

  // Look at a feature, import a file, search for a place, measure from a point.
  const menu = await rightClickMapCentre(page, 'View Properties');
  await expect(menu).toContainText('SECRET-feature');
  await closeMenu(page);
  await page.getByRole('navigation', { name: 'Map tools' }).getByRole('button', { name: 'Import' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'SECRET-file.geojson',
    mimeType: 'application/geo+json',
    buffer: Buffer.from(JSON.stringify(SECRET_DATA)),
  });
  await expect(page).toHaveTitle(/SECRET-file/);
  await page.getByRole('textbox', { name: 'Search places' }).fill('SECRET-search');
  await page.getByRole('option', { name: /Kathmandu/ }).click();
  await page.getByRole('navigation', { name: 'Map tools' }).getByRole('button', { name: 'Measure' }).click();
  await expect(page.getByText('Tap the map to start measuring')).toBeVisible();
  await page.mouse.click(640, 400);
  await expect(page.getByText('Tap another point')).toBeVisible();

  for (const name of ['$pageview', '$web_vitals', 'geojson_uploaded', 'search_result_selected', 'measure_started']) {
    await expect.poll(() => events().map((e) => e.event), { timeout: VITALS_TIMEOUT }).toContain(name);
  }
  expect(event('$pageview')?.properties.$current_url).toBe('https://geojson.app/');
  expect(event('geojson_uploaded')?.properties).toMatchObject({ source: 'file_upload', feature_count: 1 });

  const all = decodeURIComponent(JSON.stringify(sent).replace(/%(?![0-9a-f]{2})/gi, '%25'));
  expect(all).not.toContain('SECRET');
  expect(all).not.toContain('data.example.com');
  expect(all).not.toMatch(/Kathmandu|Nepal|85\.3|27\.7/);
  // Events only: no recordings, remote scripts, project settings or feature flags.
  expect([...new Set(sent.map(({ url }) => new URL(url).pathname))]).toEqual(['/e/']);

  // Nor does the link stay behind in the browser.
  const stored = await storedIn(page);
  expect(stored).toContain('ph_phc_browser_test');
  expect(stored).not.toContain('SECRET');

  const google = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown> & { dataLayer: ArrayLike<unknown>[] };
    return { commands: w.dataLayer.map((args) => Array.from(args)), optedOut: w['ga-disable-G-KVWM508D61'] };
  });
  expect(JSON.stringify(google.commands)).not.toContain('SECRET');
  expect(google.commands[1]).toEqual([
    'config',
    'G-KVWM508D61',
    { send_page_view: false, page_location: 'https://geojson.app/', page_referrer: '', page_title: 'geojson.app' },
  ]);
  expect(google.optedOut).toBe(true);
});

/** What a version without these rules left behind: a cookie for a year, and a copy in localStorage. */
const leaveOldLinks = (page: Page) =>
  page.addInitScript((url) => {
    if (document.cookie) return; // a later page of the same visit
    const old = { distinct_id: 'returning-visitor', $initial_person_info: { r: 'https://old.example/SECRET-path?q=SECRET', u: url } };
    document.cookie = `ph_phc_browser_test_posthog=${encodeURIComponent(JSON.stringify(old))}; path=/; max-age=31536000; secure`;
    localStorage.setItem('ph_phc_browser_test_posthog', JSON.stringify({ ...old, $client_session_props: { sessionId: 'old', props: old.$initial_person_info } }));
  }, APP_URL);

test('no data link or referrer stays in the browser, not even from an older version', async ({ page, baseURL }) => {
  const { events, event } = await serve(page, baseURL);
  await leaveOldLinks(page);
  // A link pasted without encoding: its signature becomes a parameter of ours.
  await page.goto(`https://geojson.app/?geojson=${SIGNED_DATA}&X-Amz-Credential=SECRET-id`, { referer: 'https://ref.example/SECRET-page?id=SECRET' });
  await expect.poll(() => events().map((e) => e.event), { timeout: VITALS_TIMEOUT }).toContain('$pageview');

  expect(event('$pageview')?.properties).toMatchObject({ distinct_id: 'returning-visitor', $referrer: 'https://ref.example' });
  const stored = await storedIn(page);
  expect(stored).toContain('returning-visitor');
  expect(stored).not.toContain('SECRET');
});

// PostHog drops a bot's events, and holds back the page view of a tab nobody has looked at yet.
for (const [visitor, property, value] of [['a bot', 'userAgent', 'Googlebot/2.1'], ['a hidden tab', 'visibilityState', 'hidden']]) {
  test(`stored links are cleaned even when PostHog sends nothing, for ${visitor}`, async ({ page, baseURL }) => {
    const { sent } = await serve(page, baseURL);
    await page.addInitScript(
      ([name, fake]) => Object.defineProperty(name in document ? Document.prototype : Navigator.prototype, name, { get: () => fake }),
      [property, value],
    );
    await leaveOldLinks(page);
    await page.goto(APP_URL, { waitUntil: 'commit' });
    expect(await storedIn(page)).toContain('SECRET');
    await expect.poll(() => storedIn(page), { timeout: VITALS_TIMEOUT }).not.toContain('SECRET');
    expect(await storedIn(page)).toContain('returning-visitor');
    expect(sent).toEqual([]);
  });
}

test("an embed sends no Google Analytics, and nothing of the host page's data or address", async ({ page, baseURL }) => {
  const { sent, events, event } = await serve(page, baseURL);
  await page.route('https://host.example/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta name="referrer" content="unsafe-url"><title>SECRET-host-title</title>
<iframe style="width:900px;height:600px" src="${APP_URL.replace('/?', '/?embed=1&chrome=full&')}"></iframe>`,
    }),
  );
  await page.goto('https://host.example/customers/SECRET-customer?id=SECRET-id');
  await expect(page.frameLocator('iframe').getByRole('button', { name: /SECRET-feature/ })).toBeVisible();
  await expect.poll(() => events().map((e) => e.event), { timeout: VITALS_TIMEOUT }).toContain('$web_vitals');

  expect(event('$pageview')?.properties).toMatchObject({
    $current_url: 'https://geojson.app/',
    $referrer: 'https://host.example',
  });
  const all = decodeURIComponent(JSON.stringify(sent).replace(/%(?![0-9a-f]{2})/gi, '%25'));
  expect(all).not.toContain('SECRET');
  expect(all).not.toContain('data.example.com');
  expect([...new Set(sent.map(({ url }) => new URL(url).pathname))]).toEqual(['/e/']);
  expect(await page.frames()[1].evaluate(() => 'dataLayer' in window)).toBe(false);
});

test('a copy of the app on another host does not report to geojson.app', async ({ page }) => {
  const google: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('googletagmanager')) google.push(r.url());
  });
  await page.goto('/');
  await rightClickMapCentre(page, 'Add Marker');
  // Panels are prefetched after the same "map is idle" signal that starts analytics.
  await page.waitForTimeout(4000);
  expect(google).toEqual([]);
});
