/**
 * Layer 4: Mobility — Regional Ambient Deconditioning Risk Index
 * Derives county-level risk scores from:
 * - % population 65+ (ACS Census approximation)
 * - % with ambulatory disability
 * - Fall rate per 1,000 residents (from care home quality measures)
 * - Social isolation proxy (single-person household rate)
 *
 * Data is seeded from public ACS/CDC approximations and stored in DB.
 * Falls back to curated representative samples if DB empty.
 */

import sql from '@/app/api/utils/sql';
import type { MobilityRiskZone } from '@/data/layerTypes';
import { SEED_MOBILITY_DATA } from '@/data/mobilitySeed';


async function seedMobilityData(): Promise<void> {
  for (const z of SEED_MOBILITY_DATA) {
    await sql`
      INSERT INTO mobility_risk_index (
        fips, county_name, state, lat, lng,
        pct_over65, pct_mobility_limited, fall_rate_per_1k,
        deconditioning_score, isolation_index
      ) VALUES (
        ${z.fips}, ${z.countyName}, ${z.state}, ${z.lat}, ${z.lng},
        ${z.pctOver65}, ${z.pctMobilityLimited}, ${z.fallRatePer1k},
        ${z.deconditioningScore}, ${z.isolationIndex}
      )
      ON CONFLICT (fips) DO NOTHING
    `;
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') ?? undefined;

  try {
    await seedMobilityData();

    const rows = state
      ? await sql`SELECT * FROM mobility_risk_index WHERE state = ${state.toUpperCase()} ORDER BY deconditioning_score DESC`
      : await sql`SELECT * FROM mobility_risk_index ORDER BY deconditioning_score DESC LIMIT 100`;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zones: MobilityRiskZone[] = (rows as any[]).map((r) => ({
      fips: r.fips,
      countyName: r.county_name,
      state: r.state,
      lat: parseFloat(r.lat),
      lng: parseFloat(r.lng),
      deconditioningScore: r.deconditioning_score,
      pctOver65: parseFloat(r.pct_over65),
      pctMobilityLimited: parseFloat(r.pct_mobility_limited),
      fallRatePer1k: parseFloat(r.fall_rate_per_1k),
      isolationIndex: parseFloat(r.isolation_index),
    }));

    return Response.json({ zones: zones.length > 0 ? zones : SEED_MOBILITY_DATA });
  } catch {
    return Response.json({ zones: SEED_MOBILITY_DATA });
  }
}
