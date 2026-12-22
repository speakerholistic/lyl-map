/**
 * Shared helpers for the monthly data import scripts (run by GitHub Actions,
 * never by site visitors).
 */
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const dataRoot = path.join(here, '..', '..', 'public', 'data');

// Some government CDNs reject Node's default User-Agent.
export const HEADERS = {
  Accept: '*/*',
  'User-Agent': 'Mozilla/5.0 (compatible; LYLMapMonthlyImport/1.0; +https://www.loveyourlongevity.com)',
};

export async function getText(url, { tries = 4, timeout = 180000, init = {} } = {}) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { ...HEADERS, ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.split('?')[0]}`);
      return await res.text();
    } catch (err) {
      if (i >= tries) throw err;
      console.warn(`  retry ${i}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

export async function getJson(url, opts) {
  return JSON.parse(await getText(url, opts));
}

/** RFC 4180 CSV parser. Returns an array of string arrays. */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** CSV text -> array of objects keyed by trimmed header name. */
export function csvObjects(text) {
  const rows = parseCsv(text);
  const header = rows.shift().map((h) => h.trim());
  return { header, rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()]))), raw: rows };
}

export const num = (v) => {
  const n = parseInt(String(v ?? '').replace(/[^0-9-]/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
};

export const titleCase = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .trim();

export function validCoord(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 17 && lat <= 72 && lng >= -180 && lng <= -60;
}

export async function writeJson(relPath, value) {
  const file = path.join(dataRoot, relPath);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value));
}

export async function readJson(relPath, fallback) {
  try {
    return JSON.parse(await readFile(path.join(dataRoot, relPath), 'utf8'));
  } catch {
    return fallback;
  }
}

export const today = () => new Date().toISOString().slice(0, 10);
