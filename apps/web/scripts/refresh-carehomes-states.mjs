/**
 * Monthly refresh of care home lists for states that publish a current
 * official list without inspection results in bulk. These states show on the
 * map as "location only", with the state named as the source.
 *
 *   NY  New York State Department of Health, Adult Care Facility Directory
 *       (Health Data NY). The list has no map points, so each home is placed
 *       using, in order: last month's saved point, the 2021 national list
 *       (matched on certificate number), then the U.S. Census Bureau geocoder.
 *   MA  MassGIS Long-Term Care Residences (assisted living residences and rest
 *       homes; nursing homes are on the Skilled Nursing layer).
 *
 * Output: public/data/carehomes/<STATE>.json and carehomes/states-meta.json
 * A state that fails keeps last month's file. Exit code 1 if any state failed.
 *
 * For testing, NY_URL / MA_URL may point at a saved JSON file, and
 * GEOCODE=off skips the Census geocoder.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, '..', 'public', 'data');
const today = new Date().toISOString().slice(0, 10);

const NY_URL = process.env.NY_URL ?? 'https://health.data.ny.gov/resource/wssx-idhx.json?$limit=5000';
const MA_URL =
  process.env.MA_URL ??
  "https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/Long_Term_Care_Residences/FeatureServer/0/query?where=FAC_TYPE%20IN%20('ALR'%2C'RH')&outFields=*&outSR=4326&f=json";

async function getJson(source) {
  if (!/^https?:/.test(source)) return JSON.parse(await readFile(source, 'utf8'));
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(source, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}
const readSaved = async (rel) => {
  try {
    return JSON.parse(await readFile(path.join(dataDir, rel), 'utf8'));
  } catch {
    return null;
  }
};
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const round = (n) => Math.round(Number(n) * 1e5) / 1e5;
const phone = (v) => {
  const d = clean(v).replace(/\D/g, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : clean(v);
};
const inBox = (lat, lng, b) =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat > b[0] && lat < b[1] && lng > b[2] && lng < b[3];

async function censusPoint(address, city, state, zip) {
  if (process.env.GEOCODE === 'off') return null;
  const one = encodeURIComponent(`${address}, ${city}, ${state} ${zip}`);
  try {
    const json = await getJson(
      `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${one}&benchmark=Public_AR_Current&format=json`
    );
    const hit = json?.result?.addressMatches?.[0]?.coordinates;
    return hit ? { lat: round(hit.y), lng: round(hit.x) } : null;
  } catch {
    return null;
  }
}

// ── New York ────────────────────────────────────────────────────────────────
async function newYork() {
  const rows = await getJson(NY_URL);
  if (!Array.isArray(rows) || rows.length < 300) throw new Error(`only ${rows?.length ?? 0} rows`);
  const box = [40.4, 45.1, -79.9, -71.7];
  const lastMonth = new Map(((await readSaved('carehomes/NY.json'))?.facilities ?? []).map((f) => [f.id, f]));
  const list2021 = new Map(
    ((await readSaved('carehomes-2021/NY.json'))?.facilities ?? []).filter((f) => f.licenseNo).map((f) => [f.licenseNo, f])
  );
  const facilities = [];
  const placed = { savedPoint: 0, list2021: 0, census: 0, notPlaced: 0 };
  for (const r of rows) {
    const id = clean(r.facility_id);
    const name = clean(r.facility_name);
    if (!id || !name) continue;
    const address = clean(r.address);
    const city = clean(r.city);
    const zip = clean(r.zip).slice(0, 5);
    const licenseNo = clean(r.certificate_number);
    let point = null;
    const before = lastMonth.get(id);
    const old = list2021.get(licenseNo);
    if (before && clean(before.address) === address && inBox(before.lat, before.lng, box)) {
      point = { lat: before.lat, lng: before.lng };
      placed.savedPoint++;
    } else if (old && inBox(old.lat, old.lng, box) && clean(old.zip) === zip) {
      point = { lat: old.lat, lng: old.lng };
      placed.list2021++;
    } else {
      const hit = await censusPoint(address.split(',')[0], city, 'NY', zip);
      if (hit && inBox(hit.lat, hit.lng, box)) {
        point = hit;
        placed.census++;
      }
    }
    if (!point) {
      placed.notPlaced++;
      continue;
    }
    const beds = Number(r.number_of_beds);
    facilities.push({
      id,
      name,
      type: clean(r.type) || 'Adult Care Facility',
      address,
      city,
      zip,
      county: clean(r.county),
      phone: phone(r.phone),
      licensee: clean(r.operator),
      licenseNo,
      capacity: Number.isFinite(beds) && beds > 0 ? beds : null,
      ...point,
    });
  }
  if (facilities.length < 300) throw new Error(`only ${facilities.length} homes could be placed on the map`);
  facilities.sort((a, b) => a.name.localeCompare(b.name));
  return {
    state: 'NY',
    layer: 'carehomes',
    locationOnly: true,
    current: true,
    dataDate: today,
    source: 'New York State Department of Health, Adult Care Facility Directory',
    note: 'Source: New York State Department of Health, Adult Care Facility Directory. Our copy of this list is refreshed once a month. It shows licensed homes and where they are, not inspection results.',
    link: { label: 'Look up this home on NYS Health Profiles', url: 'https://profiles.health.ny.gov/acf' },
    placed,
    facilities,
  };
}

// ── Massachusetts ───────────────────────────────────────────────────────────
async function massachusetts() {
  const json = await getJson(MA_URL);
  const features = json?.features;
  if (!Array.isArray(features) || features.length < 200) throw new Error(`only ${features?.length ?? 0} rows`);
  const box = [41.2, 42.9, -73.6, -69.9];
  const TYPES = { ALR: 'Assisted Living Residence', RH: 'Rest Home' };
  const facilities = [];
  for (const f of features) {
    const a = f.attributes ?? {};
    const lat = round(f.geometry?.y);
    const lng = round(f.geometry?.x);
    const name = clean(a.FAC_NAME);
    if (!name || !TYPES[a.FAC_TYPE] || !inBox(lat, lng, box)) continue;
    facilities.push({
      id: clean(a.MAD_ID) ? `${a.FAC_TYPE}-${clean(a.MAD_ID)}-${a.OBJECTID}` : `${a.FAC_TYPE}-${a.OBJECTID}`,
      name,
      type: TYPES[a.FAC_TYPE],
      address: clean(a.ADDRESS),
      city: clean(a.MAIL_CITY),
      zip: clean(a.ZIPCODE).slice(0, 5),
      county: '',
      phone: '',
      licensee: '',
      licenseNo: '',
      capacity: null,
      lat,
      lng,
    });
  }
  if (facilities.length < 200) throw new Error(`only ${facilities.length} homes had usable map points`);
  facilities.sort((a, b) => a.name.localeCompare(b.name));
  return {
    state: 'MA',
    layer: 'carehomes',
    locationOnly: true,
    current: true,
    // No "updated" date is shown: the state list itself is dated March 2024
    dataDate: null,
    source: 'MassGIS, Long-Term Care Residences (state list published March 2024)',
    note: 'Source: MassGIS (Commonwealth of Massachusetts), Long-Term Care Residences, published March 2024, with assisted living residences from the Executive Office of Elder Affairs. We check for a newer state list once a month. It shows licensed homes and where they are, not inspection results, and homes opened since the list was published may be missing.',
    facilities,
  };
}

await mkdir(path.join(dataDir, 'carehomes'), { recursive: true });
const meta = (await readSaved('carehomes/states-meta.json')) ?? { states: {} };
let failed = false;
for (const [state, build] of [
  ['NY', newYork],
  ['MA', massachusetts],
]) {
  try {
    const file = await build();
    await writeFile(path.join(dataDir, 'carehomes', `${state}.json`), JSON.stringify(file));
    meta.states[state] = { homes: file.facilities.length, dataDate: file.dataDate, source: file.source };
    console.log(`${state}: ${file.facilities.length} homes`, file.placed ?? '');
  } catch (err) {
    failed = true;
    console.error(`${state}: FAILED (${err.message}). Last month's file is kept.`);
  }
}
meta.total = Object.values(meta.states).reduce((sum, s) => sum + s.homes, 0);
await writeFile(path.join(dataDir, 'carehomes', 'states-meta.json'), JSON.stringify(meta));
process.exit(failed ? 1 : 0);
