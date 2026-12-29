/**
 * Smoke test for the plain-file build (the `out` folder).
 *
 * Opens the finished site in a real browser and checks the things visitors
 * rely on: every layer loads pins, a pin opens its profile with the official
 * link, the search and the state list work, and a phone screen has no
 * sideways scrolling. The publish workflow runs this before the site goes
 * live; if anything fails, the previous version stays online.
 *
 * Run locally:  node scripts/smoke-test.mjs [basePath]
 * Needs Chrome (CHROME_PATH, default /usr/bin/google-chrome) and `puppeteer-core`
 * installed in PUPPETEER_DIR (default: the current folder).
 */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const basePath = (process.argv[2] ?? process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/$/, '');
const PORT = 8791;
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
};

// A tiny file server that behaves like a plain-file host
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (basePath && !url.startsWith(basePath)) {
    res.writeHead(404);
    return res.end('not found');
  }
  url = url.slice(basePath.length) || '/';
  let file = path.join(outDir, url);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!url.endsWith('/')) {
      const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      res.writeHead(301, { location: `${basePath}${url}/${query}` });
      return res.end();
    }
    file = path.join(file, 'index.html');
  }
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'content-type': 'text/html' });
    return res.end(fs.readFileSync(path.join(outDir, '404.html')));
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(PORT, resolve));

// puppeteer-core is installed outside the project (see PUPPETEER_DIR) so the
// site's own dependencies stay untouched.
const requireFrom = createRequire(path.join(process.env.PUPPETEER_DIR ?? process.cwd(), 'noop.js'));
const puppeteer = requireFrom('puppeteer-core');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu'],
});
const BASE = `http://127.0.0.1:${PORT}${basePath}`;
const results = [];
const check = (name, pass, info = '') => {
  results.push({ name, pass });
  console.log(pass ? 'PASS' : 'FAIL', name, info);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const number = (text) => Number(String(text ?? '').replace(/,/g, ''));

async function open(query, width = 1280, height = 900) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.evaluateOnNewDocument(() => localStorage.setItem('careguard-tour-seen', '1'));
  await page.goto(`${BASE}/map?${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lylMap, { timeout: 30000 });
  await page.waitForFunction(() => /[\d,]+ found/.test(document.body.innerText), { timeout: 30000 });
  await wait(1500);
  return page;
}
const found = (page) =>
  page.evaluate(() => (document.body.innerText.match(/([\d,]+) found/) || [])[1]).then(number);
const pinCount = (page) =>
  page.evaluate(() => {
    let n = 0;
    window.__lylMap.eachLayer((l) => {
      if (l.options && l.options.shape) n++;
    });
    return n;
  });
async function clickPin(page, index = 0) {
  const point = await page.evaluate((index) => {
    const map = window.__lylMap;
    map.getContainer().scrollIntoView({ block: 'center' });
    const pins = [];
    map.eachLayer((l) => {
      if (l.options && l.options.shape) pins.push(l);
    });
    const inner = map.getBounds().pad(-0.15);
    const visible = pins.filter((l) => inner.contains(l.getLatLng()));
    const pin = visible[Math.min(index, visible.length - 1)];
    if (!pin) return null;
    const c = map.latLngToContainerPoint(pin.getLatLng());
    const box = map.getContainer().getBoundingClientRect();
    return { x: box.left + c.x, y: box.top + c.y };
  }, index);
  if (!point) return null;
  await page.mouse.move(point.x, point.y);
  await wait(400);
  const label = await page.evaluate(() => document.querySelector('.leaflet-tooltip')?.innerText ?? '');
  await page.mouse.click(point.x, point.y);
  await wait(1200);
  return label;
}
const profile = (page) =>
  page.evaluate(() => {
    const d = document.querySelector('[role=dialog]');
    return d
      ? { text: d.innerText.replace(/\s+/g, ' '), links: [...d.querySelectorAll('a')].map((a) => a.href) }
      : null;
  });

try {
  // Skilled nursing
  let page = await open('state=GA');
  let n = await found(page);
  check('Skilled nursing (Georgia) loads', n > 200, `${n} found`);
  check('Every home has a pin', (await pinCount(page)) === n);
  const label = await clickPin(page, 3);
  check('Pointing at a pin shows its name', !!label && label.length > 5);
  check('Clicking a pin opens its profile', !!(await profile(page)));
  check('No script errors', page.errors.length === 0, page.errors.join(' | ').slice(0, 200));
  await page.close();

  // California care homes
  page = await open('state=CA&layer=carehomes');
  n = await found(page);
  check('California care homes load', n > 8000, `${n} found`);
  check('Large layer is capped for speed', (await pinCount(page)) === 2500);
  await clickPin(page, 5);
  let p = await profile(page);
  check('Care home profile links to the state record', !!p && p.links.some((l) => l.includes('ccld.dss.ca.gov')));
  await page.close();

  // Hospice
  page = await open('state=CA&layer=hospice');
  n = await found(page);
  check('Hospice (California) loads', n > 500, `${n} found`);
  await clickPin(page, 2);
  p = await profile(page);
  check('Hospice profile links to Cal Health Find', !!p && p.links.some((l) => l.includes('cdph.ca.gov')));
  await page.close();

  // Keyboard and screen reader access: homes can be opened from a list, without a pin
  page = await open('state=GA');
  await page.evaluate(() => document.querySelector('[data-home-list] summary')?.click());
  await wait(300);
  const listed = await page.evaluate(() => document.querySelectorAll('[data-home-list] li button').length);
  check('List view offers the homes as buttons', listed >= 50, `${listed} buttons`);
  await page.focus('[data-home-list] li button');
  await page.keyboard.press('Enter');
  await wait(900);
  p = await profile(page);
  check('A home opens from the list with the keyboard', !!p && p.text.length > 100);
  await page.keyboard.press('Escape');
  await wait(500);
  check('Escape closes the profile', (await profile(page)) === null);
  check('No script errors', page.errors.length === 0, page.errors.join(' | ').slice(0, 200));
  await page.close();

  // Care homes outside California: location only, from the 2021 national list
  page = await open('state=TX&layer=carehomes');
  n = await found(page);
  check('Texas care homes load', n > 1500, `${n} found`);
  const texasText = await page.evaluate(() => document.body.innerText);
  check('Texas care homes are labelled location only and 2021', /Location only, from a 2021 list/.test(texasText));
  await clickPin(page, 1);
  p = await profile(page);
  check('Location-only profile says it is not a rating', !!p && /not a rating/i.test(p.text) && /2021/.test(p.text));
  check('No script errors', page.errors.length === 0, page.errors.join(' | ').slice(0, 200));
  await page.close();

  // Care homes from a state's own current list (location only)
  page = await open('state=NY&layer=carehomes');
  n = await found(page);
  const newYorkText = await page.evaluate(() => document.body.innerText);
  check('New York care homes load from the state list', n > 300 && /state's own list/.test(newYorkText), `${n} found`);
  await page.close();
  page = await open('state=MA&layer=carehomes');
  n = await found(page);
  check('Massachusetts care homes load', n > 200, `${n} found`);
  check('No script errors', page.errors.length === 0, page.errors.join(' | ').slice(0, 200));
  await page.close();

  // Map Layers panel: Regulatory and Ownership draw rings round the pins
  page = await open('state=TX');
  const ringCount = (page) =>
    page.evaluate(() => {
      let n = 0;
      window.__lylMap.eachLayer((l) => {
        if (l.options && l.options.fill === false && l.options.interactive === false) n++;
      });
      return n;
    });
  const pressLayer = async (page, word, name) => {
    await page.evaluate(
      (layer, wantOn) => {
        const button = document.querySelector(`button[data-layer="${layer}"]`);
        if (button && (button.getAttribute('aria-pressed') === 'true') !== wantOn) button.click();
      },
      name.toLowerCase(),
      word === 'Enable'
    );
    await wait(900);
  };
  await page.click('[aria-controls="layer-panel"]');
  await wait(400);
  await pressLayer(page, 'Enable', 'Regulatory');
  let rings = await ringCount(page);
  check('Regulatory layer draws rings on the map', rings > 0, `${rings} rings`);
  await pressLayer(page, 'Disable', 'Regulatory');
  check('Turning Regulatory off removes the rings', (await ringCount(page)) === 0);
  await pressLayer(page, 'Enable', 'Ownership');
  rings = await ringCount(page);
  check('Ownership layer draws rings on the map', rings > 0, `${rings} rings`);
  check('No script errors with the layers on', page.errors.length === 0, page.errors.join(' | ').slice(0, 200));
  await page.close();

  // Controls
  page = await open('state=GA');
  const total = await found(page);
  const names = await page.evaluate(() => [...document.querySelector('select').options].map((o) => o.text));
  check('State list shows full names', names.includes('Alabama') && names.includes('Wyoming'));
  await page.type('input[aria-label="Search by state, city or name"]', 'atl');
  await wait(500);
  const suggestions = await page.evaluate(() =>
    [...document.querySelectorAll('[role=option]')].map((o) => o.innerText.replace(/\s+/g, ' '))
  );
  check('Search suggests cities', suggestions.some((s) => /Atlanta/.test(s)));
  await page.evaluate(() =>
    [...document.querySelectorAll('[role=option]')]
      .find((o) => /^Atlanta/.test(o.innerText.trim()))
      ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  );
  await wait(1500);
  n = await found(page);
  check('Choosing a city narrows the list', n > 0 && n < total, `${n} of ${total}`);
  const layers = await page.evaluate(() =>
    [...document.querySelectorAll('button[aria-pressed]')].map((b) => b.innerText.trim())
  );
  check('United States only: no Canada layer', !layers.includes('Canada') && layers.length >= 3, layers.join(', '));
  check('No script errors', page.errors.length === 0, page.errors.join(' | ').slice(0, 200));
  await page.close();

  // Phone
  page = await open('state=GA', 390, 844);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('Phone screen has no sideways scrolling', !sideways);
  await page.close();

  // Home page
  page = await browser.newPage();
  const response = await page.goto(`${BASE}/`);
  check('Home page loads', response.status() === 200);
  await page.close();
} catch (err) {
  check('Smoke test ran to the end', false, err.message);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
