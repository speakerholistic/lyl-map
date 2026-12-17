/**
 * Properties API — real CMS data only.
 *
 * CMS Provider Information dataset (4pq5-n9py) includes latitude/longitude
 * natively — zero geocoding required.
 *
 * Strategy:
 *   State selected  → live CMS (direct, then via the /api/cms-proxy edge function)
 *                     → static CMS snapshot (public/data/cms/<STATE>.json)
 *                     → cached DB copy if DATABASE_URL is set
 *                     → otherwise an empty list with an `error` message
 *   City only       → cached DB copy if available, otherwise empty + note
 *   Nothing         → empty list; the map asks the user to choose a state
 *
 * Sample data (mockProperties) is never served in production. `?mock=true`
 * works only in local development.
 */

import type { Property } from '@/data/mockProperties';
import { fetchStateFromCMS, requestOrigin, safeQuery } from '@/lib/server/cms';

const LOAD_ERROR =
  'We could not load care home data right now. Please try again in a few minutes.';
const CHOOSE_STATE = 'Choose a state to load care homes from the Centers for Medicare & Medicaid Services federal database.';

/** Cached copy from the optional Postgres DB. Returns [] when the DB is unset or fails. */
async function fetchFromDB(state?: string, city?: string): Promise<Property[]> {
  const rows = await safeQuery((sql) => {
    if (state)
      return sql`SELECT * FROM properties WHERE state = ${state.toUpperCase()} ORDER BY citation_count DESC LIMIT 2000`;
    if (city)
      return sql(
        'SELECT * FROM properties WHERE LOWER(city) LIKE LOWER($1) ORDER BY citation_count DESC LIMIT 500',
        [`%${city}%`]
      );
    return sql`SELECT * FROM properties ORDER BY last_updated DESC LIMIT 2000`;
  });
  if (!rows) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (rows as any[]).map((r) => ({
    id: r.id,
    name: r.name,
    address: r.address,
    city: r.city,
    state: r.state,
    zip: r.zip ?? '',
    lat: parseFloat(r.lat),
    lng: parseFloat(r.lng),
    status: r.status,
    citationCount: r.citation_count,
    deficiencyTypes: r.deficiency_types ?? [],
    staffingRatio: r.staffing_ratio ?? 'Unknown',
    cnaPattern: r.cna_pattern ?? '',
    weekendCoverage: r.weekend_coverage ?? '',
    fallRate: parseFloat(r.fall_rate ?? '0'),
    rehospitalizationRate: r.rehospitalization_rate ?? 0,
    pressureInjuryRate: r.pressure_injury_rate ?? 0,
    monthlyFee: r.monthly_fee ?? 0,
    operator: r.operator ?? '',
    ownershipChain: r.ownership_chain ?? '',
    revenuePerBed: r.revenue_per_bed ?? 0,
    remoteMonitorRank: r.remote_monitor_rank ?? 'medium',
    inspectionHistory: [],
    valueScore: r.value_score ?? 50,
    qualityScore: r.quality_score ?? 50,
  }));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state')?.trim().toUpperCase() || undefined;
  const city = url.searchParams.get('city')?.trim() || undefined;

  if (url.searchParams.get('mock') === 'true' && process.env.NODE_ENV !== 'production') {
    const { default: mockProperties } = await import('@/data/mockProperties');
    return Response.json({ source: 'mock', properties: mockProperties });
  }

  if (state) {
    let cmsFailed = false;
    try {
      const data = await fetchStateFromCMS(state, requestOrigin(request));
      if (data.properties.length > 0)
        return Response.json(
          {
            // 'cms' = fetched live from CMS; 'snapshot' = static copy of CMS data
            source: data.source,
            properties: data.properties,
            count: data.properties.length,
            dataDate: data.dataDate,
          },
          {
            headers: {
              'Cache-Control': 'public, max-age=0, must-revalidate',
              // Cache live results for an hour; snapshot results briefly so live is retried.
              'Netlify-CDN-Cache-Control':
                data.source === 'cms' ? 'public, s-maxage=3600' : 'public, s-maxage=300',
              // Keep one cached copy per state
              'Netlify-Vary': 'query=state|city',
            },
          }
        );
    } catch (e) {
      cmsFailed = true;
      console.error('[Properties] CMS fetch failed for', state, e);
    }

    const dbProps = await fetchFromDB(state);
    if (dbProps.length > 0)
      return Response.json({
        source: 'db',
        properties: dbProps,
        count: dbProps.length,
        note: 'Centers for Medicare & Medicaid Services data is unavailable — showing the most recent saved copy',
      });

    if (cmsFailed)
      return Response.json(
        { source: 'none', properties: [], count: 0, error: LOAD_ERROR },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    // CMS answered but lists no facilities with coordinates for this state.
    return Response.json({ source: 'cms', properties: [], count: 0 });
  }

  const dbProps = await fetchFromDB(undefined, city);
  if (dbProps.length > 0)
    return Response.json({ source: 'db', properties: dbProps, count: dbProps.length });

  return Response.json({ source: 'none', properties: [], count: 0, note: CHOOSE_STATE });
}
