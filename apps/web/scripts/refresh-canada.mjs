/**
 * Canada layer: nursing and residential care facility locations.
 *
 * Source: Statistics Canada, Open Database of Healthcare Facilities (ODHF),
 * released under the Open Government Licence - Canada.
 *
 * Canada has no national inspection or citation dataset, so this layer holds
 * locations only. Each pin links to the province's own inspection reports.
 *
 * Run by the monthly GitHub workflow. Writes public/data/canada/<PROVINCE>.json.
 * Site visitors never trigger this download.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HEADERS, csvObjects, getJson, today, writeJson } from './lib/util.mjs';

const ZIP_URL =
  process.env.ODHF_URL ?? 'https://www150.statcan.gc.ca/n1/en/pub/13-26-0001/2020001/ODHF_v1.1.zip';
/** Safety floor: never replace good data with a broken download. */
const MIN_RECORDS = Number(process.env.ODHF_MIN ?? 500);
/** Version of the Statistics Canada file. Update if a newer release is published. */
const SOURCE_DATE = '2020-08-07';

// Statistics Canada province / territory identifiers (first two digits of CSDuid)
const PRUID = {
  10: 'NL', 11: 'PE', 12: 'NS', 13: 'NB', 24: 'QC', 35: 'ON', 46: 'MB',
  47: 'SK', 48: 'AB', 59: 'BC', 60: 'YT', 61: 'NT', 62: 'NU',
};
const CODES = new Set(Object.values(PRUID));
const NAMES = {
  'newfoundland and labrador': 'NL', 'prince edward island': 'PE', 'nova scotia': 'NS',
  'new brunswick': 'NB', quebec: 'QC', 'québec': 'QC', ontario: 'ON', manitoba: 'MB',
  saskatchewan: 'SK', alberta: 'AB', 'british columbia': 'BC', yukon: 'YT',
  'northwest territories': 'NT', nunavut: 'NU',
};

function provinceOf(r) {
  const raw = String(r.province ?? '').trim();
  if (CODES.has(raw.toUpperCase())) return raw.toUpperCase();
  if (NAMES[raw.toLowerCase()]) return NAMES[raw.toLowerCase()];
  const id = String(r.pruid ?? r.csduid ?? '').trim().slice(0, 2);
  return PRUID[id] ?? null;
}

async function download() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'odhf-'));
  const zip = path.join(dir, 'odhf.zip');
  let lastErr;
  for (let i = 1; i <= 4; i++) {
    try {
      const res = await fetch(ZIP_URL, { headers: HEADERS, signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for the Statistics Canada file`);
      await writeFile(zip, Buffer.from(await res.arrayBuffer()));
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      console.warn(`  retry ${i}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
  if (lastErr) throw lastErr;
  execFileSync('unzip', ['-o', '-q', zip, '-d', dir]);

  // Find the data CSV (the largest .csv anywhere in the archive)
  const found = [];
  async function walk(d) {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (/\.csv$/i.test(e.name)) found.push({ p, size: (await readFile(p)).length });
    }
  }
  await walk(dir);
  if (!found.length) throw new Error('No CSV found inside the Statistics Canada archive');
  found.sort((a, b) => b.size - a.size);
  const buf = await readFile(found[0].p);
  // The file may be UTF-8 or Windows-1252 (French accents); accept either.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

/**
 * Statistics Canada groups many kinds of facility under "nursing and
 * residential care". Leave out the ones that are not homes for older adults
 * (addiction and mental health programs, youth and rehabilitation centres,
 * community services, hospitals). Quebec CHSLD homes are always kept.
 */
const NOT_SENIOR_CARE =
  /mental|addiction|psychiatr|community support|active living|hospital|\bcrjda\b|\bcrd\b|\bcrmda\b|crdited|crdp[mv]|rehabilitation|community health|^general$/;

const clean = (v) => {
  const s = String(v ?? '').trim();
  return s === '..' || s === '...' || /^(nan|null|none)$/i.test(s) ? '' : s;
};

console.log('Downloading the Open Database of Healthcare Facilities…');
const rows = csvObjects(await download()).rows.map((r) => {
  const o = {};
  for (const [k, v] of Object.entries(r)) o[k.trim().toLowerCase()] = v;
  return o;
});
console.log(`  ${rows.length} records in the file`);

const byProvince = {};
const stats = { total: rows.length, kept: 0, otherTypes: 0, notSeniorCare: 0, noCoords: 0, noProvince: 0 };
for (const r of rows) {
  if (!/nursing|residential/i.test(r.odhf_facility_type ?? '')) {
    stats.otherTypes++;
    continue;
  }
  const srcType = clean(r.source_facility_type).toLowerCase();
  if (!/chsld/.test(srcType) && NOT_SENIOR_CARE.test(srcType)) {
    stats.notSeniorCare++;
    continue;
  }
  const lat = Number(clean(r.latitude));
  const lng = Number(clean(r.longitude));
  const inCanada = Number.isFinite(lat) && Number.isFinite(lng) && lat >= 41 && lat <= 84 && lng >= -142 && lng <= -52;
  if (!clean(r.latitude) || !clean(r.longitude) || !inCanada) {
    stats.noCoords++;
    continue;
  }
  const prov = provinceOf(r);
  if (!prov) {
    stats.noProvince++;
    continue;
  }
  const street = [clean(r.street_no), clean(r.street_name)].filter(Boolean).join(' ');
  (byProvince[prov] ??= []).push({
    id: clean(r.index) || `${prov}-${byProvince[prov]?.length ?? 0}`,
    name: clean(r.facility_name),
    type: clean(r.source_facility_type),
    provider: clean(r.provider),
    address: street || clean(r.source_format_str_address),
    city: clean(r.city) || clean(r.csdname),
    postal: clean(r.postal_code),
    lat: Math.round(lat * 1e5) / 1e5,
    lng: Math.round(lng * 1e5) / 1e5,
  });
  stats.kept++;
}

if (stats.kept < MIN_RECORDS)
  throw new Error(`Only ${stats.kept} Canadian facilities produced — refusing to overwrite existing data`);

// Manitoba: Statistics Canada lists only a handful of homes, so use the
// province's own list of licensed personal care homes instead. If that
// download fails, the Statistics Canada records for Manitoba are kept.
const MB_URL =
  process.env.MB_URL ??
  'https://services.arcgis.com/mMUesHYPkXjaFGfS/arcgis/rest/services/Manitoba_Licensed_Personal_Care_Homes/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson';
const provinceSource = {};
try {
  const gj = await getJson(MB_URL);
  const mb = (gj.features ?? [])
    .map((ft) => {
      const p = ft.properties ?? {};
      const [lng, lat] = ft.geometry?.coordinates ?? [p.Longitude, p.Latitude];
      return {
        id: `mb-${clean(p.Facility_Key) || p.ObjectId}`,
        name: clean(p.Facility),
        type: 'personal care home',
        provider: clean(p.Owner_Operator),
        address: clean(p.Address),
        city: clean(p.Community),
        postal: clean(p.Postal_Code),
        phone: clean(p.Phone_Number),
        beds: Number(p.Beds) || undefined,
        licence: clean(p.Status_of_Licence),
        lat: Math.round(Number(lat) * 1e5) / 1e5,
        lng: Math.round(Number(lng) * 1e5) / 1e5,
        src: 'mb',
      };
    })
    .filter((f) => f.name && f.lat >= 48 && f.lat <= 61 && f.lng >= -103 && f.lng <= -88);
  if (mb.length < 50) throw new Error(`only ${mb.length} Manitoba homes returned`);
  stats.kept += mb.length - (byProvince.MB?.length ?? 0);
  byProvince.MB = mb;
  provinceSource.MB = 'Manitoba Health, Licensed Personal Care Homes';
  console.log(`  Manitoba: ${mb.length} licensed personal care homes from the province`);
} catch (err) {
  console.warn(`  Manitoba provincial list not used: ${err.message}`);
}

const provinces = {};
for (const [prov, list] of Object.entries(byProvince)) {
  list.sort((a, b) => a.name.localeCompare(b.name));
  provinces[prov] = list.length;
  await writeJson(`canada/${prov}.json`, {
    state: prov,
    layer: 'canada',
    dataDate: provinceSource[prov] ? today() : SOURCE_DATE,
    ...(provinceSource[prov] ? { source: provinceSource[prov] } : {}),
    facilities: list,
  });
}
await writeJson('canada/meta.json', {
  layer: 'canada',
  source: 'Statistics Canada, Open Database of Healthcare Facilities',
  dataDate: SOURCE_DATE,
  total: stats.kept,
  states: provinces,
  stats,
});
console.log(`Wrote ${stats.kept} Canadian nursing and residential care facilities`, provinces, stats);
