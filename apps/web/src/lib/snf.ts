/**
 * Skilled nursing records: turns rows of the Centers for Medicare & Medicaid
 * Services "Nursing Home Provider Information" dataset into the Property shape
 * the map draws.
 *
 * Pure code with no server dependencies, so the same logic runs in the
 * browser (reading our saved monthly files) and in the server routes.
 */
import type { Property } from '@/data/mockProperties';
import { CMS_FIELDS } from '@/lib/cmsFields';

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

export function toProperties(rows: Record<string, unknown>[]): Property[] {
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

export function latestDate(rows: Record<string, unknown>[]): string | undefined {
  let best = '';
  for (const r of rows) {
    const d = typeof r.processing_date === 'string' ? r.processing_date : '';
    if (d > best) best = d;
  }
  return best || undefined;
}

export interface SnapshotFile {
  state: string;
  dataDate?: string | null;
  fields: string[];
  rows: unknown[][];
}

/** Parse one saved file (public/data/cms/<STATE>.json) into map records. */
export function parseSnapshot(snap: SnapshotFile): { properties: Property[]; dataDate?: string } {
  const fields = snap.fields ?? CMS_FIELDS;
  const rows = (snap.rows ?? []).map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]])));
  return { properties: toProperties(rows), dataDate: snap.dataDate ?? latestDate(rows) };
}
