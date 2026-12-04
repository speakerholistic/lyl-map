/**
 * Layer 3: Ownership — Corporate Parent Entity Trails
 * Groups facilities by corporate chain and returns connection data
 * for drawing ownership trails on the map.
 */

import type { OwnershipChain } from '@/data/layerTypes';
import { fetchStateFromCMS, requestOrigin, safeQuery } from '@/lib/server/cms';

// Assign consistent accent colors to ownership chains
const CHAIN_COLORS = [
  '#7C3AED',
  '#DB2777',
  '#059669',
  '#D97706',
  '#2563EB',
  '#DC2626',
  '#0891B2',
  '#65A30D',
];

function buildOwnershipChains(
  properties: Array<{ id: string; operator: string; ownershipChain?: string }>
): OwnershipChain[] {
  const chainMap = new Map<string, { propertyIds: string[]; operator: string }>();

  for (const p of properties) {
    // Extract top-level chain name (first entity in chain)
    const chainName = (p.ownershipChain ?? p.operator ?? 'Independent Operator')
      .split('→')[0]
      .trim();

    if (!chainMap.has(chainName)) {
      chainMap.set(chainName, { propertyIds: [], operator: p.operator });
    }
    chainMap.get(chainName)!.propertyIds.push(p.id);
  }

  let colorIndex = 0;
  return Array.from(chainMap.entries())
    .filter(([, v]) => v.propertyIds.length >= 1)
    .sort((a, b) => b[1].propertyIds.length - a[1].propertyIds.length)
    .map(([chainName, v]) => ({
      chainName,
      portfolioSize: v.propertyIds.length,
      entityType: chainName.includes('LLC')
        ? 'LLC'
        : chainName.includes('REIT')
          ? 'REIT'
          : chainName.includes('non-profit') ||
              chainName.includes('Foundation') ||
              chainName.includes('Cooperative')
            ? 'Non-Profit'
            : chainName.includes('Corp')
              ? 'Corporation'
              : 'Unknown',
      propertyIds: v.propertyIds,
      accentColor: CHAIN_COLORS[colorIndex++ % CHAIN_COLORS.length],
    }));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state')?.trim().toUpperCase() || undefined;

  // Saved DB copy when configured, otherwise live CMS data for the state.
  // No state and no DB → no chains (sample data is never used).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await safeQuery<any>((sql) =>
    state
      ? sql`SELECT id, operator, ownership_chain FROM properties WHERE state = ${state} LIMIT 2000`
      : sql`SELECT id, operator, ownership_chain FROM properties LIMIT 500`
  );
  let source: Array<{ id: string; operator: string; ownershipChain?: string }> = (rows ?? []).map(
    (r) => ({
      id: r.id,
      operator: r.operator ?? 'Unknown',
      ownershipChain: r.ownership_chain,
    })
  );

  if (source.length === 0 && state) {
    try {
      source = (await fetchStateFromCMS(state, requestOrigin(request))).properties.map((p) => ({
        id: p.id,
        operator: p.operator,
        ownershipChain: p.ownershipChain,
      }));
    } catch (e) {
      console.error('[Layer ownership] CMS fetch failed', e);
    }
  }

  return Response.json({ chains: buildOwnershipChains(source) });
}
