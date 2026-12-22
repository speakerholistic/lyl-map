/**
 * Properties API. Serves the map's three layers from saved data only.
 *
 *   ?layer=snf        skilled nursing (default)
 *   ?layer=carehomes  California care homes
 *   ?layer=hospice    hospices
 *   ?layer=canada     Canadian nursing and residential care locations (state = province code)
 *   ?state=XX         required to load records
 *
 * The saved files (public/data/<layer>/<STATE>.json) are refreshed once a
 * month by the GitHub workflow "Monthly map data refresh". A visitor request
 * never calls an outside data source.
 *
 * Sample data (mockProperties) is never served in production. `?mock=true`
 * works only in local development.
 */
import { requestOrigin } from '@/lib/server/cms';
import { loadLayerState, parseLayer } from '@/lib/server/layers';

const LOAD_ERROR = 'We could not load this data right now. Please try again in a few minutes.';
const CHOOSE_STATE = 'Choose a state to load the map.';
const CHOOSE_PROVINCE = 'Choose a province or territory to load the map.';
const CA_ONLY = 'Care home data is available for California only right now.';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state')?.trim().toUpperCase() || undefined;
  const layer = parseLayer(url.searchParams.get('layer'));

  if (url.searchParams.get('mock') === 'true' && process.env.NODE_ENV !== 'production') {
    const { default: mockProperties } = await import('@/data/mockProperties');
    return Response.json({ source: 'mock', layer, properties: mockProperties });
  }

  if (!state || !/^[A-Z]{2}$/.test(state))
    return Response.json({
      source: 'none',
      layer,
      properties: [],
      count: 0,
      note: layer === 'canada' ? CHOOSE_PROVINCE : CHOOSE_STATE,
    });

  if (layer === 'carehomes' && state !== 'CA')
    return Response.json({ source: 'none', layer, properties: [], count: 0, note: CA_ONLY });

  // The California care homes file is too large for an API response; the map
  // reads /data/carehomes/CA.json directly.
  if (layer === 'carehomes')
    return Response.json({
      source: 'none',
      layer,
      properties: [],
      count: 0,
      note: 'Care home data is served from /data/carehomes/CA.json.',
    });

  try {
    const data = await loadLayerState(layer, state, requestOrigin(request));
    return Response.json(
      {
        // 'snapshot' = our saved monthly copy of the official data
        source: data.available ? 'snapshot' : 'none',
        layer,
        properties: data.properties,
        count: data.properties.length,
        dataDate: data.dataDate,
        ...(data.source ? { sourceName: data.source } : {}),
        ...(data.available
          ? {}
          : {
              note:
                layer === 'canada'
                  ? 'No saved locations for this province or territory yet.'
                  : 'No saved data for this state yet.',
            }),
      },
      {
        headers: data.available
          ? {
              'Cache-Control': 'public, max-age=0, must-revalidate',
              // The data only changes monthly; let the CDN answer repeat requests.
              'Netlify-CDN-Cache-Control': 'public, s-maxage=21600',
              'Netlify-Vary': 'query=state|layer',
            }
          : // Never cache an empty answer, or it would hide data that arrives later.
            { 'Cache-Control': 'no-store' },
      }
    );
  } catch (e) {
    console.error('[Properties] saved data failed for', layer, state, e);
    return Response.json(
      { source: 'none', layer, properties: [], count: 0, error: LOAD_ERROR },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
