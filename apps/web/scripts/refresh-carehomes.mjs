#!/usr/bin/env node
/**
 * Monthly import: California care homes (assisted living, memory care,
 * board-and-care).
 *
 * Sources (California Department of Social Services, Community Care Licensing):
 *   1. Transparency Website downloads: licence status, capacity, visit,
 *      complaint and citation counts for Residential Care Facilities for the
 *      Elderly and Adult Residential Facilities.
 *   2. CalHHS Open Data "Community Care Licensing Facilities": coordinates.
 * Joined on the facility (licence) number.
 *
 * Output: public/data/carehomes/CA.json + meta.json
 * Usage (from apps/web): npm run refresh-carehomes
 */
import { randomUUID } from 'node:crypto';
import { getText, getJson, csvObjects, num, titleCase, validCoord, writeJson, today } from './lib/util.mjs';

const TRANSPARENCY = 'https://www.ccld.dss.ca.gov/transparencyapi/api/DownloadStateData';
const FILES = [
  { id: 'ResidentialElderCareFacility', kind: 'rcfe' },
  { id: 'AdultResidentialFacilities', kind: 'arf' },
];
const CHHS = 'https://data.chhs.ca.gov/api/3/action/datastore_search';
const COORD_RESOURCE = '0b4a7ed1-4d91-4401-b22c-e539e22e634a';
const DETAIL_URL = 'https://www.ccld.dss.ca.gov/carefacilitysearch/FacDetail/';

/** Facility numbers appear with and without leading zeros. */
const key = (n) => String(n ?? '').replace(/\D/g, '').replace(/^0+/, '');

async function loadCoordinates() {
  const coords = new Map();
  const PAGE = 32000;
  for (let offset = 0; ; offset += PAGE) {
    const url = `${CHHS}?resource_id=${COORD_RESOURCE}&limit=${PAGE}&offset=${offset}&fields=FAC_NBR,FAC_LATITUDE,FAC_LONGITUDE`;
    const json = await getJson(url);
    const recs = json?.result?.records ?? [];
    for (const r of recs) {
      const lat = parseFloat(r.FAC_LATITUDE);
      const lng = parseFloat(r.FAC_LONGITUDE);
      if (validCoord(lat, lng)) coords.set(key(r.FAC_NBR), [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]);
    }
    if (recs.length < PAGE) break;
  }
  return coords;
}

function licenseStatus(raw) {
  const s = raw.toUpperCase();
  if (/CLOSED|UNLICENSED|REVOKED|FORFEIT/.test(s) && !/PENDING/.test(s)) return null; // not operating
  if (/REVOCATION/.test(s)) return 'Revocation Action Pending';
  if (/SUSPEN/.test(s)) return 'Suspended';
  if (/PROBATION/.test(s)) return 'Probation';
  if (/PENDING/.test(s)) return 'Pending';
  if (/LICENSED|ACTIVE/.test(s)) return 'Active';
  return titleCase(raw) || 'Unknown';
}

console.log('California care homes: downloading coordinates…');
const coords = await loadCoordinates();
console.log(`  ${coords.size} facilities with coordinates`);

const out = [];
const stats = { total: 0, closed: 0, noCoords: 0 };
for (const file of FILES) {
  console.log(`Downloading ${file.id}…`);
  const text = await getText(`${TRANSPARENCY}?id=${file.id}&GUID=${randomUUID()}`, { timeout: 600000 });
  const { rows } = csvObjects(text);
  console.log(`  ${rows.length} rows`);
  for (const r of rows) {
    stats.total++;
    const status = licenseStatus(r['Facility Status'] ?? '');
    if (!status || (r['Closed Date'] ?? '') !== '') {
      stats.closed++;
      continue;
    }
    const id = key(r['Facility Number']);
    const xy = coords.get(id);
    if (!xy) {
      stats.noCoords++;
      continue;
    }
    const citA = num(r['Inspect TypeA']) + num(r['Other TypeA']) + num(r['Complaint Type A']);
    const citB = num(r['Inspect TypeB']) + num(r['Other TypeB']) + num(r['Complaint Type B']);
    out.push({
      id,
      kind: file.kind,
      type: titleCase(r['Facility Type']),
      name: (r['Facility Name'] ?? '').trim(),
      address: titleCase(r['Facility Address']),
      city: titleCase(r['Facility City']),
      zip: String(r['Facility Zip'] ?? '').slice(0, 5),
      county: titleCase(r['County Name']),
      licensee: titleCase(r['Licensee']),
      lat: xy[0],
      lng: xy[1],
      capacity: num(r['Facility Capacity']),
      licenseStatus: status,
      licensedSince: r['License First Date'] ?? '',
      lastVisit: r['Last Visit Date'] ?? '',
      visits: {
        inspection: num(r['Inspection Visits']),
        complaint: num(r['Complaint Visits']),
        other: num(r['Other Visits']),
        total: num(r['Total Visits']),
      },
      substantiated: num(r['Substantiated Allegations']),
      totalAllegations: num(r['Total Allegations']),
      citationsA: citA,
      citationsB: citB,
      detailUrl: DETAIL_URL + String(r['Facility Number'] ?? '').replace(/\D/g, ''),
    });
  }
}

if (out.length < 1000) throw new Error(`Only ${out.length} care homes produced — refusing to overwrite existing data`);

const generatedAt = new Date().toISOString();
const meta = {
  layer: 'carehomes',
  source: 'California Department of Social Services, Community Care Licensing Division',
  dataDate: today(),
  generatedAt,
  total: out.length,
  states: { CA: out.length },
  stats,
};
await writeJson('carehomes/CA.json', { state: 'CA', layer: 'carehomes', dataDate: meta.dataDate, generatedAt, facilities: out });
await writeJson('carehomes/meta.json', meta);
console.log(`Wrote ${out.length} California care homes`, stats);
