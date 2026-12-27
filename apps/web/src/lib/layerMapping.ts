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
/** What the map says about care homes that come from the 2021 national list. */
export const LISTED_2021_NOTE =
  'Source: a national list of licensed assisted living and residential care homes, gathered from state licensing records in 2021 (Stengel, Altosaar, Dittrich and Elhadad, "Assisted Living in the United States: an Open Dataset"). It is not refreshed each month. Homes may have closed, changed names or changed owners since then, and newer homes are missing.';

/**
 * Care home from the 2021 national list: location only. The status field is a
 * placeholder and is never shown as a rating.
 */
export function listedCareHome(
  f: any,
  state: string,
  /** set when the home comes from a state's own current list instead of the 2021 list */
  official?: { note?: string; link?: { label: string; url: string } }
): Property {
  return {
    ...BASE,
    id: `${official ? 'state' : 'listed'}-${state}-${f.id}`,
    name: f.name,
    address: f.address ?? '',
    city: f.city ?? '',
    state,
    lat: f.lat,
    lng: f.lng,
    status: 'clean',
    operator: f.licensee ?? '',
    ownershipChain: f.licensee ?? '',
    layer: 'carehomes',
    detail: {
      facilityType: f.type || 'Licensed care home',
      unrated: true,
      provider: f.licensee ?? '',
      postal: f.zip ?? '',
      county: f.county || undefined,
      phone: f.phone || undefined,
      capacity: typeof f.capacity === 'number' ? f.capacity : undefined,
      licenseNumber: f.licenseNo || undefined,
      sourceNote: official?.note ?? LISTED_2021_NOTE,
      listYear: official ? undefined : '2021',
      links: official?.link ? [official.link] : [],
    },
  };
}

/**
 * Where each province publishes its own long-term care inspection reports.
 * Provinces and territories without a public reports page are left out.
 */
export const PROVINCE_REPORTS: Record<string, { label: string; url: string }> = {
  AB: { label: 'Alberta Inspection and Visit Results', url: 'https://standardsandlicensing.alberta.ca/' },
  BC: {
    label: 'British Columbia Inspection Reports',
    url: 'https://www2.gov.bc.ca/gov/content/health/accessing-health-care/finding-assisted-living-or-residential-care/residential-care-facilities/finding-a-residential-care-facility',
  },
  MB: { label: 'Manitoba Standards Review Reports', url: 'https://www.manitoba.ca/health/pchinfo.html' },
  NB: {
    label: 'New Brunswick Nursing Home Inspections',
    url: 'https://www2.gnb.ca/content/gnb/en/departments/social_development/nursinghomes/content/inspection_nursing_homes.html',
  },
  NS: { label: 'Nova Scotia Inspection Reports', url: 'https://novascotia.ca/dhw/ccs/ltc-inspection-reports/' },
  ON: { label: 'Ontario Inspection Reports', url: 'https://publicreporting.ltchomes.net/en-ca/Default.aspx' },
  QC: {
    label: 'Quebec Quality Evaluation Visit Reports (in French)',
    url: 'https://www.quebec.ca/sante/systeme-et-services-de-sante/organisation-des-services/visites-evaluation-qualite-milieux-vie',
  },
  SK: {
    label: 'Saskatchewan Special Care Home Inspections',
    url: 'https://www.saskatchewan.ca/government/government-structure/ministries/health/other-reports/special-care-home-inspections',
  },
};

/** Canada: location only. The status field is a placeholder and is never shown as a rating. */
export function canadaHome(f: any, province: string): Property {
  // Ontario retirement homes are inspected by a separate regulator.
  const report =
    province === 'ON' && /retirement/i.test(f.type ?? '')
      ? {
          label: 'Ontario Retirement Home Inspection Records',
          url: 'https://www.rhra.ca/en/retirement-home-database/',
        }
      : PROVINCE_REPORTS[province];
  return {
    ...BASE,
    id: `canada-${province}-${f.id}`,
    name: f.name,
    address: f.address ?? '',
    city: f.city ?? '',
    state: province,
    lat: f.lat,
    lng: f.lng,
    status: 'clean',
    operator: f.provider ?? '',
    ownershipChain: f.provider ?? '',
    layer: 'canada',
    detail: {
      facilityType: f.type || 'Nursing or residential care facility',
      unrated: true,
      provider: f.provider ?? '',
      postal: f.postal ?? '',
      phone: f.phone || undefined,
      capacity: typeof f.beds === 'number' ? f.beds : undefined,
      licenseStatus: f.licence || undefined,
      sourceNote:
        f.src === 'mb'
          ? 'Source: Manitoba Health, Licensed Personal Care Homes. Our copy of this list is refreshed once a month.'
          : undefined,
      links: report ? [{ label: `View ${report.label}`, url: report.url }] : [],
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
