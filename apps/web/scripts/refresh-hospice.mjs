#!/usr/bin/env node
/**
 * Monthly import: hospices (all states), with California verification.
 *
 * Sources:
 *   Centers for Medicare & Medicaid Services Provider Data Catalog
 *     - Hospice - General Information (yc9t-dgbk): name, address
 *     - Hospice - Provider Data (252m-zfp9): clinical quality measures
 *     - Hospice care - Provider CAHPS Hospice Survey Data (gxki-hrr8): family caregiver survey
 *   California Department of Public Health, Licensed and Certified Healthcare
 *     Facility Listing (CalHHS Open Data): coordinates + state facility ID for CA
 *   U.S. Census Bureau batch geocoder: coordinates for every other state
 *     (results cached in public/data/hospice/geocode-cache.json, so an address
 *     is only looked up once).
 *
 * Output: public/data/hospice/<STATE>.json + meta.json
 * Usage (from apps/web): npm run refresh-hospice
 */
import { getText, getJson, csvObjects, parseCsv, titleCase, validCoord, writeJson, readJson, HEADERS } from './lib/util.mjs';

const CMS = 'https://data.cms.gov/provider-data/api/1';
const GENERAL = 'yc9t-dgbk';
const QUALITY = '252m-zfp9';
const CAHPS = 'gxki-hrr8';
const CHHS = 'https://data.chhs.ca.gov/api/3/action/datastore_search';
const CDPH_RESOURCE = 'f0ae5731-fef8-417f-839d-54a0ed3a126e';
const CENSUS = 'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';

/** Clinical measures shown on a pin (matched on the measure name CMS publishes). */
const QUALITY_KEEP = /pain screening|pain assessment|dyspnea|treatment preferences|beliefs|comprehensive assessment|bowel regimen/i;

// CMS CSV headers are labels ("CMS Certification Number (CCN)", "City/Town"); normalise them.
const lower = (o) =>
  Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''), v])
  );
const cityOf = (r) => r.city_town ?? r.citytown ?? '';
const countyOf = (r) => r.county_parish ?? r.countyparish ?? '';
const ccnOf = (r) => String(r.cms_certification_number_ccn ?? r.ccn ?? '').trim();

/** Whole dataset as objects, via the CSV download CMS lists in its catalog. */
async function cmsDataset(id) {
  const meta = await getJson(`${CMS}/metastore/schemas/dataset/items/${id}?show-reference-ids=false`);
  const dist = Array.isArray(meta.distribution) ? meta.distribution[0] : meta.distribution;
  const url = dist?.downloadURL ?? dist?.data?.downloadURL;
  if (!url) throw new Error(`No download URL in CMS catalog for ${id}`);
  const { rows } = csvObjects(await getText(url, { timeout: 900000 }));
  return { rows: rows.map(lower), modified: meta.modified ?? null };
}

console.log('Hospice: general information…');
const general = await cmsDataset(GENERAL);
console.log(`  ${general.rows.length} hospices`);

console.log('Hospice: quality measures…');
const quality = await cmsDataset(QUALITY);
const measures = new Map();
for (const r of quality.rows) {
  const code = String(r.measure_code ?? '');
  if (!/_OBSERVED$/i.test(code) || !QUALITY_KEEP.test(r.measure_name ?? '')) continue;
  const score = parseFloat(r.score);
  if (!Number.isFinite(score)) continue;
  const list = measures.get(ccnOf(r)) ?? [];
  list.push({ name: r.measure_name, score: Math.round(score * 10) / 10, unit: '%', period: r.measure_date_range ?? '' });
  measures.set(ccnOf(r), list);
}
console.log(`  quality measures for ${measures.size} hospices (${quality.rows.length} rows read)`);

console.log('Hospice: family caregiver survey…');
const survey = new Map();
const stars = new Map();
try {
  const cahps = await cmsDataset(CAHPS);
  for (const r of cahps.rows) {
    const code = String(r.measure_code ?? '');
    const name = String(r.measure_name ?? '');
    const star = parseFloat(r.star_rating ?? '');
    if (/star/i.test(code) || /star rating/i.test(name)) {
      const v = Number.isFinite(star) ? star : parseFloat(r.score);
      if (Number.isFinite(v) && v >= 1 && v <= 5) stars.set(ccnOf(r), v);
      continue;
    }
    // "Top box" = share of families giving the best answer
    if (!/_TBV$/i.test(code)) continue;
    const score = parseFloat(r.score);
    if (!Number.isFinite(score)) continue;
    const list = survey.get(ccnOf(r)) ?? [];
    list.push({ name, score: Math.round(score), unit: '%', period: r.measure_date_range ?? r.date ?? '' });
    survey.set(ccnOf(r), list);
  }
  console.log(`  survey scores for ${survey.size} hospices, star ratings for ${stars.size}`);
  if (cahps.rows[0]) console.log('  survey columns:', Object.keys(cahps.rows[0]).join(', '));
} catch (e) {
  console.warn('  family survey data skipped:', e.message);
}

console.log('Hospice: California state listing (coordinates + state facility ID)…');
const cdph = new Map();
try {
  const PAGE = 32000;
  for (let offset = 0; ; offset += PAGE) {
    const json = await getJson(`${CHHS}?resource_id=${CDPH_RESOURCE}&limit=${PAGE}&offset=${offset}&fields=CCN,FACID,LATITUDE,LONGITUDE,LICENSE_STATUS_DESCRIPTION`);
    const recs = json?.result?.records ?? [];
    for (const r of recs) {
      const ccn = String(r.CCN ?? '').trim();
      if (!ccn) continue;
      cdph.set(ccn.padStart(6, '0'), { facid: String(r.FACID ?? '').trim(), lat: parseFloat(r.LATITUDE), lng: parseFloat(r.LONGITUDE), license: r.LICENSE_STATUS_DESCRIPTION ?? '' });
    }
    if (recs.length < PAGE) break;
  }
  console.log(`  ${cdph.size} California facilities with a federal certification number`);
} catch (e) {
  console.warn('  California listing skipped:', e.message);
}

// ── Coordinates ──────────────────────────────────────────────────────────────
let cache = await readJson('hospice/geocode-cache.json', {});
// Entries saved without a certification number are unusable; start clean.
if (Object.keys(cache).some((k) => k.startsWith('|'))) cache = {};
const addrKey = (r) => `${ccnOf(r)}|${r.address_line_1}|${cityOf(r)}|${r.state}|${r.zip_code}`.toUpperCase();
const need = [];
for (const r of general.rows) {
  const ca = cdph.get(ccnOf(r).padStart(6, '0'));
  if (ca && validCoord(ca.lat, ca.lng)) continue;
  if (!(addrKey(r) in cache)) need.push(r);
}
console.log(`Geocoding ${need.length} new addresses with the U.S. Census geocoder…`);
for (let i = 0; i < need.length; i += 1000) {
  const batch = need.slice(i, i + 1000);
  const csv = batch
    .map((r, j) => [i + j, r.address_line_1, cityOf(r), r.state, String(r.zip_code).slice(0, 5)].map((v) => `"${String(v ?? '').replace(/"/g, '')}"`).join(','))
    .join('\n');
  const form = new FormData();
  form.set('benchmark', 'Public_AR_Current');
  form.set('addressFile', new Blob([csv], { type: 'text/csv' }), 'addresses.csv');
  try {
    const res = await fetch(CENSUS, { method: 'POST', body: form, headers: { 'User-Agent': HEADERS['User-Agent'] }, signal: AbortSignal.timeout(900000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    for (const row of parseCsv(await res.text())) {
      const rec = batch[Number(row[0]) - i];
      if (!rec) continue;
      const [lng, lat] = String(row[5] ?? '').split(',').map(Number);
      cache[addrKey(rec)] = row[2] === 'Match' && validCoord(lat, lng) ? [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5] : null;
    }
    console.log(`  ${Math.min(i + 1000, need.length)}/${need.length}`);
  } catch (e) {
    console.warn(`  geocoder batch at ${i} failed (${e.message}); those hospices are retried next month`);
  }
}
await writeJson('hospice/geocode-cache.json', cache);

// ── Output ───────────────────────────────────────────────────────────────────
const byState = new Map();
let unmatched = 0;
for (const r of general.rows) {
  const ccn = ccnOf(r);
  const st = String(r.state ?? '').toUpperCase();
  if (!ccn || !/^[A-Z]{2}$/.test(st)) continue;
  const ca = cdph.get(ccn.padStart(6, '0'));
  let xy = ca && validCoord(ca.lat, ca.lng) ? [ca.lat, ca.lng] : cache[addrKey(r)];
  if (!xy) {
    unmatched++;
    continue;
  }
  const item = {
    id: ccn,
    name: titleCase(r.facility_name),
    address: titleCase([r.address_line_1, r.address_line_2].filter((v) => v && v !== '-').join(', ')),
    city: titleCase(cityOf(r)),
    zip: String(r.zip_code ?? '').slice(0, 5),
    county: titleCase(countyOf(r)),
    phone: r.telephone_number ?? '',
    ownership: r.ownership_type ?? '',
    certified: r.certification_date ?? '',
    lat: xy[0],
    lng: xy[1],
    stars: stars.get(ccn) ?? null,
    quality: measures.get(ccn) ?? [],
    survey: survey.get(ccn) ?? [],
  };
  if (ca?.facid) item.caFacilityId = ca.facid;
  if (!byState.has(st)) byState.set(st, []);
  byState.get(st).push(item);
}

const total = [...byState.values()].reduce((n, l) => n + l.length, 0);
if (total < 2000) throw new Error(`Only ${total} hospices produced — refusing to overwrite existing data`);

const generatedAt = new Date().toISOString();
const dataDate = (general.modified ?? generatedAt).slice(0, 10);
const states = {};
for (const [st, list] of [...byState].sort()) {
  states[st] = list.length;
  await writeJson(`hospice/${st}.json`, { state: st, layer: 'hospice', dataDate, generatedAt, facilities: list });
}
await writeJson('hospice/meta.json', {
  layer: 'hospice',
  source: 'Centers for Medicare & Medicaid Services, Hospice Provider Data and CAHPS Hospice Survey',
  dataDate,
  generatedAt,
  total,
  unmatched,
  states,
});
if (measures.size < 1000) console.warn(`  WARNING: quality measures matched only ${measures.size} hospices`);
console.log(`Wrote ${total} hospices in ${byState.size} states; ${unmatched} left off the map (no coordinates)`);
