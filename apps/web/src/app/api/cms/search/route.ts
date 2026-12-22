/**
 * GET /api/cms/search
 * Used by the Emergency Exit tab to find critical facilities near a zip code.
 * Queries the local DB (properties table) — data must be synced first via /api/properties/sync.
 *
 * Query params:
 *   q      - zip code (5 digits) — used to match state via a zip→state lookup
 *   status - 'critical' | 'warning' | 'clean'
 *   limit  - max results (default 10)
 */

import sql from '@/app/api/utils/sql';
import { zipToState } from '@/lib/zipState';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const q = url.searchParams.get('q') ?? '';
    const status = url.searchParams.get('status') ?? 'critical';
    const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '10', 10), 50);

    const zip = q.replace(/\D/g, '').slice(0, 5);
    const state = zipToState(zip);

    let rows: Record<string, unknown>[];

    if (state) {
      // Query by state if we resolved the zip
      const validStatuses = ['clean', 'warning', 'critical'];
      const safeStatus = validStatuses.includes(status) ? status : 'critical';

      const rawRows = await sql(
        `SELECT id, name, address, city, state, status, citation_count, deficiency_types,
                monthly_fee, staffing_ratio, lat, lng
         FROM properties
         WHERE state = $1 AND status = $2
         ORDER BY citation_count DESC
         LIMIT $3`,
        [state, safeStatus, limit]
      );
      rows = rawRows as Record<string, unknown>[];
    } else {
      // Fallback: return top critical facilities nationally
      const rawRows = await sql(
        `SELECT id, name, address, city, state, status, citation_count, deficiency_types,
                monthly_fee, staffing_ratio, lat, lng
         FROM properties
         WHERE status = 'critical'
         ORDER BY citation_count DESC
         LIMIT $1`,
        [limit]
      );
      rows = rawRows as Record<string, unknown>[];
    }

    return Response.json({
      zip,
      state: state ?? 'national',
      total: rows.length,
      properties: rows,
    });
  } catch (err) {
    console.error('[/api/cms/search]', err);
    return Response.json({ error: String(err), total: 0, properties: [] }, { status: 500 });
  }
}
