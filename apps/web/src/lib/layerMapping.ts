/**
 * Turns the compact records saved by the monthly import scripts into the
 * Property shape the map draws. No server dependencies: used by the API and,
 * for the very large California care homes file, directly in the browser.
 */
import type { ComplianceStatus, Property, MeasureScore } from '@/data/mockProperties';

/** Cal Health Find: California Department of Public Health facility lookup. */
export const CAL_HEALTH_FIND_URL = 'https://www.cdph.ca.gov/Programs/CHCQ/LCP/CalHealthFind/Pages/Home.aspx';

const BASE: Omit<Property, 'id' | 'name' | 'address' | 'city' | 'state' | 'lat' | 'lng' | 'status'> = {
  citationCount: 0,
  deficiencyTypes: [],
  staffingRatio: 'Not reported',
  cnaPattern: '',
  weekendCoverage: '',
  fallRate: 0,
  rehospitalizationRate: 0,
  pressureInjuryRate: 0,
  monthlyFee: 0,
  operator: '',
  ownershipChain: '',
  revenuePerBed: 0,
  remoteMonitorRank: 'medium',
  inspectionHistory: [],
  valueScore: 0,
  qualityScore: 0,
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export function careHome(f: any): Property {
  const citations = (f.citationsA ?? 0) + (f.citationsB ?? 0);
  const status: ComplianceStatus = /probation|suspend|revocation/i.test(f.licenseStatus ?? '')
    ? 'critical'
    : citations > 0 || (f.substantiated ?? 0) > 0
      ? 'warning'
      : 'clean';
  const flags: string[] = [];
  if (status === 'critical') flags.push(`License status: ${f.licenseStatus}`);
  if (f.citationsA) flags.push(`${f.citationsA} Type A citation${f.citationsA === 1 ? '' : 's'}`);
  if (f.citationsB) flags.push(`${f.citationsB} Type B citation${f.citationsB === 1 ? '' : 's'}`);
  if (f.substantiated) flags.push(`${f.substantiated} substantiated complaint allegation${f.substantiated === 1 ? '' : 's'}`);
  return {
    ...BASE,
    id: `ca-${f.id}`,
    name: f.name,
    address: f.address,
    city: f.city,
    state: 'CA',
    lat: f.lat,
    lng: f.lng,
    status,
    citationCount: citations,
    deficiencyTypes: flags,
    operator: f.licensee ?? '',
    ownershipChain: f.licensee ?? '',
    layer: 'carehomes',
    detail: {
      facilityType: f.kind === 'arf' ? 'Adult Residential (adults 18 to 59)' : 'Residential Care for the Elderly',
      county: f.county,
      capacity: f.capacity,
      licenseStatus: f.licenseStatus,
      licensedSince: f.licensedSince,
      lastVisit: f.lastVisit,
      visits: f.visits,
      substantiated: f.substantiated ?? 0,
      totalAllegations: f.totalAllegations ?? 0,
      citationsA: f.citationsA ?? 0,
      citationsB: f.citationsB ?? 0,
      links: f.detailUrl
        ? [{ label: 'View Official State Inspection & Citation Notes', url: f.detailUrl }]
        : [],
    },
  };
}

export function hospice(f: any, state: string): Property {
  const stars: number | null = typeof f.stars === 'number' ? f.stars : null;
  // Colour reflects the family caregiver star rating only. It is not a violation record.
  const status: ComplianceStatus = stars == null ? 'warning' : stars >= 4 ? 'clean' : stars >= 3 ? 'warning' : 'critical';
  const links: { label: string; url: string }[] = [];
  if (state === 'CA')
    links.push({ label: 'View State Deficiency Reports on Cal Health Find', url: CAL_HEALTH_FIND_URL });
  return {
    ...BASE,
    id: `hospice-${f.id}`,
    name: f.name,
    address: f.address,
    city: f.city,
    state,
    lat: f.lat,
    lng: f.lng,
    status,
    operator: f.ownership ?? '',
    ownershipChain: f.ownership ?? '',
    qualityScore: stars ? Math.round((stars / 5) * 100) : 0,
    layer: 'hospice',
    detail: {
      facilityType: 'Hospice',
      county: f.county,
      phone: f.phone,
      stars,
      quality: (f.quality ?? []) as MeasureScore[],
      survey: (f.survey ?? []) as MeasureScore[],
      certified: f.certified,
      links,
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
