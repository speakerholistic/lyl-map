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
import { CMS_FIELDS, CMS_PAGE_SIZE, cmsPageUrl } from '@/lib/cmsFields';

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

// Field names confirmed at data.cms.gov/provider-data/dataset/4pq5-n9py

function toStatus(rating: number | null, penalties: number): 'clean' | 'warning' | 'critical' {
  if (penalties > 10 || rating === 1) return 'critical';
  if (penalties > 3 || rating === 2 || rating === 3) return 'warning';
  return 'clean';
}

function hoursToRatio(hrs: number | null): string {
  if (!hrs || hrs <= 0) return 'Not reported';
  const r = Math.round(24 / hrs);
  return `1:${Math.min(Math.max(r, 2), 15)}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalize(r: Record<string, any>): Property | null {
  const lat = parseFloat(r.latitude ?? '');
  const lng = parseFloat(r.longitude ?? '');
  // All US states + territories: lat 17–72, lng always negative (-180 to -60)
  if (!isFinite(lat) || !isFinite(lng) || lat < 17 || lat > 72 || lng < -180 || lng > -60) {
    return null;
  }

  const stars = r.overall_rating ? parseInt(r.overall_rating, 10) : null;
  const penalties = r.total_number_of_penalties ? parseInt(r.total_number_of_penalties, 10) : 0;
  const fines = r.number_of_fines ? parseInt(r.number_of_fines, 10) : 0;
  const fineAmt = r.total_amount_of_fines_in_dollars
    ? parseFloat(r.total_amount_of_fines_in_dollars)
    : 0;
  const staffRat = r.staffing_rating ? parseInt(r.staffing_rating, 10) : null;
  const qmRat = r.qm_rating ? parseInt(r.qm_rating, 10) : null;
  const totalHrs = r.reported_total_nurse_staffing_hours_per_resident_per_day
    ? parseFloat(r.reported_total_nurse_staffing_hours_per_resident_per_day)
    : null;
  const _rnHrs = r.reported_rn_staffing_hours_per_resident_per_day
    ? parseFloat(r.reported_rn_staffing_hours_per_resident_per_day)
    : null;
  const chainSize = r.number_of_facilities_in_chain
    ? parseInt(r.number_of_facilities_in_chain, 10)
    : 1;
  const defCount = r.rating_cycle_1_total_number_of_health_deficiencies
    ? parseInt(r.rating_cycle_1_total_number_of_health_deficiencies, 10)
    : 0;

  const status = toStatus(stars, penalties);

  const defTypes: string[] = [];
  if (r.abuse_icon === 'Y') defTypes.push('Abuse Flag');
  if (r.special_focus_status === 'SFF') defTypes.push('Special Focus Facility');
  if (r.special_focus_status === 'SFF Candidate') defTypes.push('SFF Candidate');
  if (penalties > 0) defTypes.push(`${penalties} Centers for Medicare & Medicaid Services Penalties`);
  if (fines > 0 && fineAmt > 0) defTypes.push(`$${fineAmt.toLocaleString()} in Fines`);
  if (defTypes.length === 0 && status !== 'clean') defTypes.push('Centers for Medicare & Medicaid Services Health Deficiencies');

  const ownerChain = r.chain_name
    ? `${r.chain_name} — ${chainSize} facilities in chain`
    : (r.ownership_type ?? 'Independent Operator');

  const weekendMap: Record<number, string> = {
    1: 'Critical shortage (<50%)',
    2: 'Severely reduced (55–65%)',
    3: 'Reduced (70–80%)',
    4: 'Adequate (85–92%)',
    5: 'Full (95%+)',
  };

  // Revenue estimate from CMS national average ~$7,900/month adjusted by star rating
  const mult = stars ? 0.65 + stars * 0.1 : 0.9;
  const revenuePerBed = Math.round(7900 * mult);
  const monthlyFee = Math.round(revenuePerBed * 1.08);

  const valueScore = Math.round(
    ((stars ?? 1) / 5) * 60 + (1 - Math.min(monthlyFee / 14000, 1)) * 40
  );
  const qualityScore = qmRat ? Math.round((qmRat / 5) * 100) : 50;

  const surveyDate = r.rating_cycle_1_standard_survey_health_date ?? '';

  return {
    id: r.cms_certification_number_ccn ?? `cms-${Math.random()}`,
    name: r.provider_name ?? 'Unknown Facility',
    address: r.provider_address ?? '',
    city: r.citytown ?? '',
    state: r.state ?? '',
    zip: r.zip_code ?? '',
    lat,
    lng,
    status,
    citationCount: defCount,
    deficiencyTypes: defTypes,
    staffingRatio: hoursToRatio(totalHrs),
    cnaPattern: totalHrs ? `${totalHrs.toFixed(2)} total nurse hrs/resident/day` : 'Not reported',
    weekendCoverage: weekendMap[staffRat ?? 3] ?? 'Not reported',
    fallRate: 0,
    rehospitalizationRate: 0,
    pressureInjuryRate: 0,
    monthlyFee,
    operator: r.ownership_type ?? 'Unknown',
    ownershipChain: ownerChain,
    revenuePerBed,
    remoteMonitorRank: staffRat && staffRat >= 4 ? 'high' : staffRat === 3 ? 'medium' : 'low',
    inspectionHistory: surveyDate
      ? [
          {
            date: surveyDate,
            type: 'Centers for Medicare & Medicaid Services Annual Health Inspection',
            findings:
              status === 'critical'
                ? `${defCount} health deficiencies — ${penalties} total penalties on record`
                : status === 'warning'
                  ? `${defCount} health deficiencies cited in last survey cycle`
                  : 'Survey completed — no critical findings. See Centers for Medicare & Medicaid Services Care Compare for full detail.',
            severity: status === 'critical' ? 'G' : status === 'warning' ? 'D' : 'B',
          },
        ]
      : [],
    valueScore,
    qualityScore,
  } as Property;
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

function toProperties(rows: Record<string, unknown>[]): Property[] {
  const seen = new Set<string>();
  const props: Property[] = [];
  for (const row of rows) {
    const p = normalize(row);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    props.push(p);
  }
  return props;
}

function latestDate(rows: Record<string, unknown>[]): string | undefined {
  let best = '';
  for (const r of rows) {
    const d = typeof r.processing_date === 'string' ? r.processing_date : '';
    if (d > best) best = d;
  }
  return best || undefined;
}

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

interface SnapshotFile {
  state: string;
  dataDate?: string | null;
  fields: string[];
  rows: unknown[][];
}

export async function loadSnapshot(state: string, origin: string): Promise<CMSStateData> {
  const res = await fetch(`${origin}/data/cms/${state}.json`, {
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) return { properties: [], source: 'snapshot' };
  if (!res.ok) throw new Error(`Snapshot ${res.status}`);
  const snap = (await res.json()) as SnapshotFile;
  const fields = snap.fields ?? CMS_FIELDS;
  const rows = snap.rows.map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]])));
  return {
    properties: toProperties(rows),
    source: 'snapshot',
    dataDate: snap.dataDate ?? latestDate(rows),
  };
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
