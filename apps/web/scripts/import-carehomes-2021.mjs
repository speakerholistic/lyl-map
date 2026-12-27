/**
 * One-time import of care home LOCATIONS for the states that do not yet have
 * a current official file on the map.
 *
 * Source: "Assisted Living in the United States: an Open Dataset" (Stengel,
 * Altosaar, Dittrich, Elhadad), gathered from each state's licensing list in
 * mid 2021: https://github.com/antonstengel/assisted-living-data
 *
 * These records are location only. They carry no inspection results and are
 * not part of the monthly refresh, and the map labels them that way. When a
 * state gets its own current official file, delete that state's file here.
 *
 * Run:  node scripts/import-carehomes-2021.mjs path/to/assisted-living-facilities.csv
 * Output: public/data/carehomes-2021/<STATE>.json + meta.json
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'public', 'data', 'carehomes-2021');
const csvPath = process.argv[2];
if (!csvPath) {
  console.error('Give the path to assisted-living-facilities.csv');
  process.exit(1);
}

/** States that already have a current official file under public/data/carehomes */
const HAS_OFFICIAL_FILE = new Set(['CA']);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

// Reads the state outlines the map itself uses, so a point placed in the
// wrong state by the original geocoding is left off.
const boundsSource = await readFile(path.join(here, '..', 'src', 'data', 'stateBounds.ts'), 'utf8');
const BOUNDS = {};
const stateBlock = boundsSource.slice(
  boundsSource.indexOf('export const STATE_BOUNDS'),
  boundsSource.indexOf('};', boundsSource.indexOf('export const STATE_BOUNDS'))
);
for (const m of stateBlock.matchAll(
  /(\w\w): \{ south: ([-\d.]+), west: ([-\d.]+), north: ([-\d.]+), east: ([-\d.]+) \}/g
))
  BOUNDS[m[1]] = { south: +m[2], west: +m[3], north: +m[4], east: +m[5] };

const clean = (v) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s === 'nan' || s === 'NaN' ? '' : s;
};
const titleCase = (s) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s;

const rows = parseCsv(await readFile(csvPath, 'utf8'));
const header = rows.shift();
const col = (name) => header.indexOf(name);
const C = {
  id: col('Facility ID'),
  name: col('Facility Name'),
  address: col('Address'),
  city: col('City'),
  state: col('State'),
  zip: col('Zip Code'),
  phone: col('Phone Number'),
  county: col('County'),
  licensee: col('Licensee'),
  type: col('State Facility Type 1 Literal'),
  license: col('License Number'),
  capacity: col('Capacity'),
  lat: col('Latitude'),
  lng: col('Longitude'),
};

const byState = {};
const stats = { read: 0, kept: 0, noCoords: 0, outsideState: 0, duplicates: 0, vaguePoint: 0, hasOfficialFile: 0 };
const seen = new Set();
for (const r of rows) {
  if (r.length < header.length) continue;
  stats.read++;
  const state = clean(r[C.state]).toUpperCase();
  if (HAS_OFFICIAL_FILE.has(state)) {
    stats.hasOfficialFile++;
    continue;
  }
  const box = BOUNDS[state];
  const lat = Number(r[C.lat]);
  const lng = Number(r[C.lng]);
  const name = clean(r[C.name]);
  if (!box || !name || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    stats.noCoords++;
    continue;
  }
  const pad = 0.15;
  if (lat < box.south - pad || lat > box.north + pad || lng < box.west - pad || lng > box.east + pad) {
    stats.outsideState++;
    continue;
  }
  const address = titleCase(clean(r[C.address]));
  const key = `${state}|${name.toLowerCase()}|${address.toLowerCase()}`;
  if (seen.has(key)) {
    stats.duplicates++;
    continue;
  }
  seen.add(key);
  const zipDigits = clean(r[C.zip]).replace(/\.0$/, '').replace(/[^0-9]/g, '').slice(0, 5);
  const capacity = Math.round(Number(r[C.capacity]));
  const list = (byState[state] ??= []);
  list.push({
    id: String(list.length + 1),
    name,
    type: titleCase(clean(r[C.type])),
    address,
    city: titleCase(clean(r[C.city])),
    zip: zipDigits ? zipDigits.padStart(5, '0') : '',
    county: clean(r[C.county]),
    phone: clean(r[C.phone]),
    licensee: titleCase(clean(r[C.licensee])),
    licenseNo: clean(r[C.license]).replace(/\.0$/, ''),
    capacity: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
    lat: Math.round(lat * 1e5) / 1e5,
    lng: Math.round(lng * 1e5) / 1e5,
  });
  stats.kept++;
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const SOURCE = 'National list of licensed assisted living and residential care homes, gathered from state licensing records in 2021';
const states = {};
for (const state of Object.keys(byState).sort()) {
  // When four or more homes at different addresses share one exact point, the
  // original geocoding only found the town, not the home. Leave those off
  // instead of stacking them on a spot where none of them is.
  const addressesAt = new Map();
  for (const f of byState[state]) {
    const point = `${f.lat},${f.lng}`;
    if (!addressesAt.has(point)) addressesAt.set(point, new Set());
    addressesAt.get(point).add((f.address || f.name).toLowerCase());
  }
  const placed = byState[state].filter((f) => addressesAt.get(`${f.lat},${f.lng}`).size < 4);
  stats.vaguePoint += byState[state].length - placed.length;
  stats.kept -= byState[state].length - placed.length;
  const facilities = placed.sort((a, b) => a.name.localeCompare(b.name));
  facilities.forEach((f, i) => (f.id = String(i + 1)));
  states[state] = facilities.length;
  await writeFile(
    path.join(outDir, `${state}.json`),
    JSON.stringify({ state, layer: 'carehomes', locationOnly: true, collected: '2021', source: SOURCE, facilities })
  );
}
await writeFile(
  path.join(outDir, 'meta.json'),
  JSON.stringify({
    layer: 'carehomes',
    locationOnly: true,
    collected: '2021',
    source: SOURCE,
    sourceUrl: 'https://github.com/antonstengel/assisted-living-data',
    total: stats.kept,
    states,
    stats,
  })
);
console.log(stats);
console.log(Object.entries(states).map(([s, n]) => `${s} ${n}`).join(', '));
