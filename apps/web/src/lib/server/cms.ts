/**
 * Shared server-side access to the CMS Nursing Home Provider Information
 * dataset (4pq5-n9py), plus guarded access to the optional Postgres cache
 * (DATABASE_URL).
 *
 * Where the data comes from, in order:
 *   1. Live CMS, called directly (works locally and in most environments).
 *   2. Live CMS through the edge proxy (/api/cms-proxy/<STATE>/<offset>). data.cms.gov's CDN
 *      answers 403 to Netlify's serverless functions, but accepts requests
 *      from the edge network.
 *   3. The static snapshot in public/data/cms/<STATE>.json, regenerated with
 *      `npm run refresh-cms`.
 */

import sql from '@/app/api/utils/sql';
import type { Property } from '@/data/mockProperties';
import { CMS_PAGE_SIZE, cmsPageUrl } from '@/lib/cmsFields';
import { latestDate, normalize, parseSnapshot, toProperties, type SnapshotFile } from '@/lib/snf';

export { normalize };

/** data.cms.gov's CDN rejects Node's default User-Agent. */
export const CMS_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (compatible; CareHomeMap/1.0)',
};

/** Short timeouts so a blocked or slow CMS falls through to the snapshot quickly. */
const DIRECT_TIMEOUT_MS = 4000;
const PROXY_TIMEOUT_MS = 9000;
/** Warm-instance cache. CMS refreshes this dataset monthly. */
const LIVE_TTL_MS = 60 * 60 * 1000;
/** Retry live CMS sooner after falling back to the snapshot. */
const SNAPSHOT_TTL_MS = 10 * 60 * 1000;

export type CMSSource = 'cms' | 'snapshot';
export interface CMSStateData {
  properties: Property[];
  /** 'cms' = fetched live just now; 'snapshot' = static copy from public/data/cms */
  source: CMSSource;
  /** CMS processing date of the data (YYYY-MM-DD), when known */
  dataDate?: string;
}

type Page = { results: Record<string, unknown>[]; count: number };
type PageFetcher = (state: string, offset: number) => Promise<Page>;

async function readPage(res: Response, label: string): Promise<Page> {
  if (!res.ok) throw new Error(`${label} ${res.status}`);
  const json = (await res.json()) as { results?: Record<string, unknown>[]; count?: number };
  if (!Array.isArray(json.results)) throw new Error(`${label} response missing results`);
  return { results: json.results, count: Number(json.count ?? json.results.length) };
}

const directPage: PageFetcher = async (state, offset) =>
  readPage(
    await fetch(cmsPageUrl(state, offset), {
      headers: CMS_HEADERS,
      signal: AbortSignal.timeout(DIRECT_TIMEOUT_MS),
      cache: 'no-store',
    }),
    'CMS direct'
  );

const proxyPage =
  (origin: string): PageFetcher =>
  async (state, offset) =>
    readPage(
      await fetch(`${origin}/api/cms-proxy/${state}/${offset}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
        cache: 'no-store',
      }),
      'CMS proxy'
    );

async function loadLive(state: string, getPage: PageFetcher): Promise<CMSStateData> {
  const first = await getPage(state, 0);
  const offsets: number[] = [];
  for (let o = CMS_PAGE_SIZE; o < first.count; o += CMS_PAGE_SIZE) offsets.push(o);
  // Remaining pages in parallel — sequential paging takes ~15s for CA.
  const rest = await Promise.all(offsets.map((o) => getPage(state, o)));
  const rows = [first.results, ...rest.map((p) => p.results)].flat();
  if (rows.length < first.count) throw new Error(`CMS returned ${rows.length}/${first.count} rows`);
  return { properties: toProperties(rows), source: 'cms', dataDate: latestDate(rows) };
}

export async function loadSnapshot(state: string, origin: string): Promise<CMSStateData> {
  const res = await fetch(`${origin}/data/cms/${state}.json`, {
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) return { properties: [], source: 'snapshot' };
  if (!res.ok) throw new Error(`Snapshot ${res.status}`);
  const parsed = parseSnapshot((await res.json()) as SnapshotFile);
  return { properties: parsed.properties, source: 'snapshot', dataDate: parsed.dataDate };
}

async function loadState(state: string, origin?: string): Promise<CMSStateData> {
  const errors: string[] = [];
  // Saved monthly copy first: visitor requests must not pull from the federal
  // site. Live access below is only a last resort if the saved copy is missing.
  if (origin) {
    try {
      const snap = await loadSnapshot(state, origin);
      if (snap.properties.length > 0) return snap;
    } catch (e) {
      errors.push(`saved copy: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const attempts: [string, PageFetcher][] = [['direct', directPage]];
  if (origin) attempts.push(['edge proxy', proxyPage(origin)]);

  for (const [name, getPage] of attempts) {
    try {
      return await loadLive(state, getPage);
    } catch (e) {
      errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.warn(`[CMS] live fetch failed for ${state} — using snapshot (${errors.join('; ')})`);
  if (!origin) throw new Error(`CMS unavailable: ${errors.join('; ')}`);
  return loadSnapshot(state, origin);
}

const cache = new Map<string, { at: number; data: CMSStateData }>();
const inFlight = new Map<string, Promise<CMSStateData>>();

/** Public origin of the current request — used to reach the edge proxy and snapshot. */
export function requestOrigin(request: Request): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (host) {
    const proto =
      request.headers.get('x-forwarded-proto') ??
      (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
    return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
  }
  return new URL(request.url).origin;
}

/**
 * Every nursing home CMS lists for a state: live CMS first (all pages),
 * then the static snapshot. Throws only if every source fails.
 */
export async function fetchStateFromCMS(rawState: string, origin?: string): Promise<CMSStateData> {
  const state = rawState.trim().toUpperCase();
  const hit = cache.get(state);
  if (hit) {
    const ttl = hit.data.source === 'cms' ? LIVE_TTL_MS : SNAPSHOT_TTL_MS;
    if (Date.now() - hit.at < ttl) return hit.data;
  }

  let pending = inFlight.get(state);
  if (!pending) {
    pending = loadState(state, origin).finally(() => inFlight.delete(state));
    inFlight.set(state, pending);
  }
  const data = await pending;
  if (data.properties.length > 0) cache.set(state, { at: Date.now(), data });
  return data;
}

/** True when a Postgres connection string is configured. */
export function hasDatabase(): boolean {
  return !!process.env.DATABASE_URL;
}

/**
 * Run a DB query only when DATABASE_URL is set. Returns null (instead of
 * throwing) when the DB is not configured or the query fails.
 */
export async function safeQuery<T = Record<string, unknown>>(
  run: (db: typeof sql) => Promise<unknown>
): Promise<T[] | null> {
  if (!hasDatabase()) return null;
  try {
    const rows = await run(sql);
    return Array.isArray(rows) ? (rows as T[]) : null;
  } catch (err) {
    console.warn('[DB] query skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}
