#!/usr/bin/env node
/**
 * Regenerates the static CMS snapshot used when the live CMS API cannot be
 * reached: public/data/cms/<STATE>.json (one per state/territory) + meta.json.
 *
 * Usage (from apps/web):  npm run refresh-cms
 *
 * Downloads the whole Nursing Home Provider Information dataset (4pq5-n9py),
 * keeping only the columns the map uses (src/lib/cmsFields.ts).
 */
import { mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'public', 'data', 'cms');

// Pull the shared field list out of the TS module (it has no imports).
const fieldsSrc = await readFile(path.join(here, '..', 'src', 'lib', 'cmsFields.ts'), 'utf8');
const FIELDS = [...fieldsSrc.match(/CMS_FIELDS = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(
  (m) => m[1]
);
const DATASET = '4pq5-n9py';
const PAGE = 500;
const BASE = `https://data.cms.gov/provider-data/api/1/datastore/query/${DATASET}/0`;
// data.cms.gov's CDN rejects Node's default User-Agent.
const HEADERS = { Accept: 'application/json', 'User-Agent': 'CareHomeMap/1.0 (snapshot script)' };

function pageUrl(offset) {
  const props = FIELDS.map((f, i) => `properties[${i}]=${f}`).join('&');
  return `${BASE}?offset=${offset}&limit=${PAGE}&count=true&results=true&schema=false&keys=true&${props}`;
}

async function getJson(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (i >= tries) throw err;
      console.warn(`  retry ${i} (${err.message})`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

const first = await getJson(pageUrl(0));
const total = Number(first.count);
console.log(`CMS dataset ${DATASET}: ${total} facilities`);
const rows = [...first.results];
for (let offset = PAGE; offset < total; offset += PAGE * 4) {
  const batch = [];
  for (let o = offset; o < Math.min(offset + PAGE * 4, total); o += PAGE) batch.push(o);
  const pages = await Promise.all(batch.map((o) => getJson(pageUrl(o))));
  for (const p of pages) rows.push(...p.results);
  process.stdout.write(`  ${rows.length}/${total}\r`);
}
console.log();
if (rows.length !== total) throw new Error(`Expected ${total} rows, got ${rows.length}`);

let dataDate = null;
try {
  const meta = await getJson(`https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/${DATASET}`);
  dataDate = meta.modified ?? null;
} catch {
  /* fall back to processing_date below */
}
dataDate ??= rows.map((r) => r.processing_date).filter(Boolean).sort().at(-1) ?? null;

const byState = new Map();
const seen = new Set();
for (const r of rows) {
  const st = String(r.state ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(st) || seen.has(r.cms_certification_number_ccn)) continue;
  seen.add(r.cms_certification_number_ccn);
  if (!byState.has(st)) byState.set(st, []);
  byState.get(st).push(FIELDS.map((f) => r[f] ?? ''));
}

await mkdir(outDir, { recursive: true });
for (const f of await readdir(outDir)) if (/^[A-Z]{2}\.json$/.test(f)) await unlink(path.join(outDir, f));

const generatedAt = new Date().toISOString();
const states = {};
for (const [st, list] of [...byState.entries()].sort()) {
  states[st] = list.length;
  await writeFile(
    path.join(outDir, `${st}.json`),
    JSON.stringify({ state: st, dataset: DATASET, dataDate, generatedAt, fields: FIELDS, rows: list })
  );
}
await writeFile(
  path.join(outDir, 'meta.json'),
  JSON.stringify(
    { dataset: DATASET, source: 'CMS Care Compare — Nursing Home Provider Information', dataDate, generatedAt, total: seen.size, states },
    null,
    2
  ) + '\n'
);
console.log(`Wrote ${byState.size} state files + meta.json to ${path.relative(process.cwd(), outDir)} (CMS data date ${dataDate})`);
