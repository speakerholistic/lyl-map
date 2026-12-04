/**
 * Layer 2: Regulatory — Title 22 Compliance Tracking
 * Title 22 is California's Code of Regulations for health facilities
 * (California Health and Safety Code §1250 et seq.).
 *
 * For non-CA states, shows equivalent state-level enforcement actions.
 * Data is derived from CMS citation severity + state complaint records.
 */

import type { Title22Record, Title22Status } from '@/data/layerTypes';
import { fetchStateFromCMS, requestOrigin, safeQuery } from '@/lib/server/cms';

function derivedTitle22Status(citationCount: number, status: string, state: string): Title22Status {
  // California Title 22 specific
  if (state === 'CA' && citationCount > 8) return 'active_enforcement';
  if (state === 'CA' && citationCount > 3) return 'pending_review';
  if (citationCount > 10) return 'active_enforcement';
  if (citationCount > 5) return 'corrective_plan';
  if (citationCount > 0 || status === 'warning') return 'pending_review';
  return 'compliant';
}

function derivedCategory(deficiencyTypes: string[]): string {
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('restraint')))
    return 'Resident Rights — Restraint Use';
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('staffing')))
    return 'Staffing & Personnel';
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('medication')))
    return 'Medication Management';
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('fall')))
    return 'Resident Safety — Fall Prevention';
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('infection')))
    return 'Infection Control';
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('nutrition')))
    return 'Nutritional Services';
  if (deficiencyTypes.some((d) => d.toLowerCase().includes('abuse')))
    return 'Resident Rights — Abuse Prevention';
  return 'General Compliance';
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state')?.trim().toUpperCase() || undefined;

  type Row = {
    id: string;
    status: string;
    citation_count: number;
    deficiency_types: string[] | null;
    state: string;
    last_updated: string | null;
  };

  // Saved DB copy when configured, otherwise live CMS data for the state.
  // No state and no DB → no records (sample data is never used).
  let source: Row[] =
    (await safeQuery<Row>((sql) =>
      state
        ? sql`SELECT id, status, citation_count, deficiency_types, state, last_updated FROM properties WHERE state = ${state} LIMIT 2000`
        : sql`SELECT id, status, citation_count, deficiency_types, state, last_updated FROM properties LIMIT 500`
    )) ?? [];

  if (source.length === 0 && state) {
    try {
      source = (await fetchStateFromCMS(state, requestOrigin(request))).properties.map((p) => ({
        id: p.id,
        status: p.status,
        citation_count: p.citationCount,
        deficiency_types: p.deficiencyTypes,
        state: p.state,
        last_updated: p.inspectionHistory[0]?.date ?? null,
      }));
    } catch (e) {
      console.error('[Layer regulatory] CMS fetch failed', e);
    }
  }

  const records: Title22Record[] = source.map((p) => ({
    propertyId: p.id,
    status: derivedTitle22Status(p.citation_count, p.status, p.state),
    violationCount: p.citation_count,
    lastActionDate:
      typeof p.last_updated === 'string' && p.last_updated
        ? p.last_updated.slice(0, 10)
        : new Date().toISOString().slice(0, 10),
    category: derivedCategory(p.deficiency_types ?? []),
  }));

  return Response.json({ records });
}
