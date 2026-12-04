/**
 * Layer 1: Geographic — Regional Density Plots
 * Computes care home concentration clusters from the properties table.
 * Buckets facilities into ~50mi grid cells and returns cluster centroids.
 */

import type { DensityCluster } from '@/data/layerTypes';
import { fetchStateFromCMS, requestOrigin, safeQuery } from '@/lib/server/cms';

// Grid bucket size in decimal degrees (~55 miles lat, ~45 miles lng at 40°N)
const BUCKET_LAT = 0.8;
const BUCKET_LNG = 1.0;

function bucketKey(lat: number, lng: number): string {
  const bLat = Math.floor(lat / BUCKET_LAT) * BUCKET_LAT;
  const bLng = Math.floor(lng / BUCKET_LNG) * BUCKET_LNG;
  return `${bLat.toFixed(1)},${bLng.toFixed(1)}`;
}

function buildClusters(
  properties: Array<{ lat: number; lng: number; status: string }>
): DensityCluster[] {
  const buckets = new Map<
    string,
    { lats: number[]; lngs: number[]; count: number; criticalCount: number }
  >();

  for (const p of properties) {
    const key = bucketKey(p.lat, p.lng);
    if (!buckets.has(key)) {
      buckets.set(key, { lats: [], lngs: [], count: 0, criticalCount: 0 });
    }
    const b = buckets.get(key)!;
    b.lats.push(p.lat);
    b.lngs.push(p.lng);
    b.count++;
    if (p.status === 'critical') b.criticalCount++;
  }

  return Array.from(buckets.values()).map((b) => ({
    lat: b.lats.reduce((s, v) => s + v, 0) / b.lats.length,
    lng: b.lngs.reduce((s, v) => s + v, 0) / b.lngs.length,
    count: b.count,
    criticalCount: b.criticalCount,
    radius: Math.min(8 + b.count * 3, 40), // SVG radius scales with count
  }));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state')?.trim().toUpperCase() || undefined;

  // Saved DB copy when configured, otherwise live CMS data for the state.
  // No state and no DB → no clusters (sample data is never used).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await safeQuery<any>((sql) =>
    state
      ? sql`SELECT lat, lng, status FROM properties WHERE state = ${state}`
      : sql`SELECT lat, lng, status FROM properties LIMIT 500`
  );
  let source: Array<{ lat: number; lng: number; status: string }> = (rows ?? []).map((r) => ({
    lat: parseFloat(r.lat),
    lng: parseFloat(r.lng),
    status: r.status,
  }));

  if (source.length === 0 && state) {
    try {
      source = (await fetchStateFromCMS(state, requestOrigin(request))).properties.map((p) => ({
        lat: p.lat,
        lng: p.lng,
        status: p.status,
      }));
    } catch (e) {
      console.error('[Layer geographic] CMS fetch failed', e);
    }
  }

  return Response.json({ clusters: buildClusters(source) });
}
