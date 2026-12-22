/**
 * Server-side access to the map's saved data, one folder per layer under
 * public/data:
 *   cms/        skilled nursing  (Centers for Medicare & Medicaid Services)
 *   carehomes/  California care homes (Department of Social Services)
 *   hospice/    hospices (Medicare + California Department of Public Health)
 *
 * These files are refreshed once a month by the GitHub workflow
 * .github/workflows/monthly-data-refresh.yml. Nothing here calls an outside
 * data source: visitor requests only ever read the saved files.
 */
import type { ComplianceStatus, MapLayer, Property, MeasureScore } from '@/data/mockProperties';
import { loadSnapshot } from '@/lib/server/cms';

export const LAYERS: MapLayer[] = ['carehomes', 'snf', 'hospice'];

export function parseLayer(v: string | null | undefined): MapLayer {
  return v === 'carehomes' || v === 'hospice' ? v : 'snf';
}

export interface LayerStateData {
  properties: Property[];
  dataDate?: string;
  /** false when this layer has no saved data for the state */
  available: boolean;
}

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
function careHome(f: any): Property {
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

function hospice(f: any, state: string): Property {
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

const cache = new Map<string, { at: number; data: LayerStateData }>();
const TTL_MS = 6 * 60 * 60 * 1000;

async function loadFile(layer: 'carehomes' | 'hospice', state: string, origin: string): Promise<LayerStateData> {
  const res = await fetch(`${origin}/data/${layer}/${state}.json`, { signal: AbortSignal.timeout(15000) });
  if (res.status === 404) return { properties: [], available: false };
  if (!res.ok) throw new Error(`Saved ${layer} data ${res.status}`);
  const json = (await res.json()) as { dataDate?: string; facilities?: unknown[] };
  const list = Array.isArray(json.facilities) ? json.facilities : [];
  const properties = list.map((f) => (layer === 'carehomes' ? careHome(f) : hospice(f, state)));
  return { properties, dataDate: json.dataDate ?? undefined, available: true };
}

/** Saved records for one layer and state. Never calls an outside data source. */
export async function loadLayerState(layer: MapLayer, rawState: string, origin: string): Promise<LayerStateData> {
  const state = rawState.trim().toUpperCase();
  const key = `${layer}:${state}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  let data: LayerStateData;
  if (layer === 'snf') {
    const snap = await loadSnapshot(state, origin);
    data = {
      properties: snap.properties.map((p) => ({ ...p, layer: 'snf' as const })),
      dataDate: snap.dataDate,
      available: snap.properties.length > 0,
    };
  } else {
    data = await loadFile(layer, state, origin);
  }
  if (data.properties.length > 0) cache.set(key, { at: Date.now(), data });
  return data;
}
