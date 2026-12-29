/**
 * Everything the map shows is read here, in the visitor's browser, from the
 * saved files under /data. Those files are refreshed once a month by the
 * GitHub workflow "Monthly map data refresh".
 *
 * Nothing in this file calls an outside data source or needs a server, so the
 * map can be hosted as plain files (for example on GitHub Pages).
 */
import type { MapLayer, Property } from '@/data/mockProperties';
import type {
  DensityCluster,
  MedicalProvider,
  MobilityRiskZone,
  OwnershipChain,
  Title22Record,
  Title22Status,
} from '@/data/layerTypes';
import { SEED_MOBILITY_DATA } from '@/data/mobilitySeed';
import { NAMED_LOCAL_PROVIDERS } from '@/data/namedProviders';
import { canadaHome, careHome, hospice, listedCareHome } from '@/lib/layerMapping';
import { parseSnapshot, type SnapshotFile } from '@/lib/snf';

/** Set at build time when the site is served from a sub-folder. */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export function dataUrl(path: string): string {
  return `${BASE_PATH}/data/${path}`;
}

export interface LayerResult {
  /** snapshot = our saved monthly copy, none = nothing to show */
  source: 'snapshot' | 'none';
  layer: MapLayer;
  properties: Property[];
  dataDate?: string;
  /** set when the saved file names its own source */
  sourceName?: string;
  note?: string;
  error?: string;
  /** true when the records are locations only, with no inspection results */
  locationOnly?: boolean;
  /** legend wording and short tag for location-only records */
  locationNote?: string;
  locationTag?: string;
}

const FOLDER: Record<MapLayer, string> = {
  snf: 'cms',
  carehomes: 'carehomes',
  hospice: 'hospice',
  canada: 'canada',
};

export const NOTES = {
  chooseState: 'Choose a state to load the map.',
  chooseProvince: 'Choose a province or territory to load the map.',
  noCareHomes: 'No care home locations are saved for this state yet.',
  noState: 'No saved data for this state yet.',
  noProvince: 'No saved locations for this province or territory yet.',
};

interface LayerFile {
  dataDate?: string | null;
  source?: string;
  /** state lists that carry no inspection results */
  locationOnly?: boolean;
  note?: string;
  link?: { label: string; url: string };
  facilities?: unknown[];
}

/** One saved file, fetched at most once per visit. Rejected loads are retried. */
const fileCache = new Map<string, Promise<unknown | null>>();

function loadFile(path: string): Promise<unknown | null> {
  let pending = fileCache.get(path);
  if (!pending) {
    // 'no-cache' makes the browser check with the server every visit, so pins
    // are never left over from before the latest monthly refresh.
    pending = fetch(dataUrl(path), { cache: 'no-cache' }).then(async (res) => {
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${path} ${res.status}`);
      // Hosts that answer missing files with an HTML page still count as "not found"
      const type = res.headers.get('content-type') ?? '';
      if (type.includes('text/html')) return null;
      return res.json();
    });
    pending.catch(() => fileCache.delete(path));
    fileCache.set(path, pending);
  }
  return pending;
}

/** Saved records for one layer and state (or province). Throws if the file cannot be read. */
export async function loadLayer(layer: MapLayer, rawState: string): Promise<LayerResult> {
  const state = rawState.trim().toUpperCase();
  const none = (note: string): LayerResult => ({ source: 'none', layer, properties: [], note });

  if (!/^[A-Z]{2}$/.test(state))
    return none(layer === 'canada' ? NOTES.chooseProvince : NOTES.chooseState);
  // Care homes: a state with its own current official file uses it. Every
  // other state falls back to the 2021 national list, which is location only.
  if (layer === 'carehomes') {
    const official = (await loadFile(`carehomes/${state}.json`)) as LayerFile | null;
    // A state's own current list that has no inspection results in it
    if (official?.locationOnly) {
      const homes = Array.isArray(official.facilities) ? official.facilities : [];
      if (homes.length === 0) return none(NOTES.noCareHomes);
      return {
        source: 'snapshot',
        layer,
        properties: homes.map((f) => listedCareHome(f, state, { note: official.note, link: official.link })),
        dataDate: official.dataDate ?? undefined,
        sourceName: official.source,
        locationOnly: true,
        locationNote:
          'Location only, from the state\'s own list of licensed homes. Inspection records for this state are not on the map yet. Open a pin for details.',
        locationTag: 'State list',
      };
    }
    if (!official) {
      const listed = (await loadFile(`carehomes-2021/${state}.json`)) as LayerFile | null;
      const homes = Array.isArray(listed?.facilities) ? listed!.facilities! : [];
      if (homes.length === 0) return none(NOTES.noCareHomes);
      return {
        source: 'snapshot',
        layer,
        properties: homes.map((f) => listedCareHome(f, state)),
        sourceName: 'National list of licensed care homes, gathered from state records in 2021',
        locationOnly: true,
      };
    }
  }

  const json = await loadFile(`${FOLDER[layer]}/${state}.json`);
  if (!json) return none(layer === 'canada' ? NOTES.noProvince : NOTES.noState);

  if (layer === 'snf') {
    const parsed = parseSnapshot(json as SnapshotFile);
    if (parsed.properties.length === 0) return none(NOTES.noState);
    return {
      source: 'snapshot',
      layer,
      properties: parsed.properties.map((p) => ({ ...p, layer: 'snf' as const })),
      dataDate: parsed.dataDate,
    };
  }

  const file = json as LayerFile;
  const list = Array.isArray(file.facilities) ? file.facilities : [];
  const properties = list.map((f) =>
    layer === 'carehomes' ? careHome(f) : layer === 'canada' ? canadaHome(f, state) : hospice(f, state)
  );
  return {
    source: 'snapshot',
    layer,
    properties,
    dataDate: file.dataDate ?? undefined,
    sourceName: file.source,
  };
}

/** Skilled nursing records for a state, used by the extra map overlays. Never throws. */
async function snfFor(state: string): Promise<Property[]> {
  if (!state) return [];
  try {
    return (await loadLayer('snf', state)).properties;
  } catch {
    return [];
  }
}

// ─── Overlay 1: regional density ─────────────────────────────────────────────
// Grid bucket size in decimal degrees (~55 miles lat, ~45 miles lng at 40°N)
const BUCKET_LAT = 0.8;
const BUCKET_LNG = 1.0;

export function buildClusters(
  properties: Array<{ lat: number; lng: number; status: string }>
): DensityCluster[] {
  const buckets = new Map<
    string,
    { lats: number[]; lngs: number[]; count: number; criticalCount: number }
  >();
  for (const p of properties) {
    const bLat = Math.floor(p.lat / BUCKET_LAT) * BUCKET_LAT;
    const bLng = Math.floor(p.lng / BUCKET_LNG) * BUCKET_LNG;
    const key = `${bLat.toFixed(1)},${bLng.toFixed(1)}`;
    if (!buckets.has(key)) buckets.set(key, { lats: [], lngs: [], count: 0, criticalCount: 0 });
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
    radius: Math.min(8 + b.count * 3, 40),
  }));
}

// ─── Overlay 2: regulatory status ────────────────────────────────────────────
function derivedTitle22Status(citationCount: number, status: string, state: string): Title22Status {
  if (state === 'CA' && citationCount > 8) return 'active_enforcement';
  if (state === 'CA' && citationCount > 3) return 'pending_review';
  if (citationCount > 10) return 'active_enforcement';
  if (citationCount > 5) return 'corrective_plan';
  if (citationCount > 0 || status === 'warning') return 'pending_review';
  return 'compliant';
}

function derivedCategory(deficiencyTypes: string[]): string {
  const has = (word: string) => deficiencyTypes.some((d) => d.toLowerCase().includes(word));
  if (has('restraint')) return 'Resident Rights — Restraint Use';
  if (has('staffing')) return 'Staffing & Personnel';
  if (has('medication')) return 'Medication Management';
  if (has('fall')) return 'Resident Safety — Fall Prevention';
  if (has('infection')) return 'Infection Control';
  if (has('nutrition')) return 'Nutritional Services';
  if (has('abuse')) return 'Resident Rights — Abuse Prevention';
  return 'General Compliance';
}

export function buildRegulatory(properties: Property[]): Title22Record[] {
  return properties.map((p) => {
    const last = p.inspectionHistory[0]?.date;
    return {
      propertyId: p.id,
      status: derivedTitle22Status(p.citationCount, p.status, p.state),
      violationCount: p.citationCount,
      lastActionDate: last ? last.slice(0, 10) : new Date().toISOString().slice(0, 10),
      category: derivedCategory(p.deficiencyTypes ?? []),
    };
  });
}

// ─── Overlay 3: ownership chains ─────────────────────────────────────────────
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

export function buildOwnershipChains(
  properties: Array<{ id: string; operator: string; ownershipChain?: string }>
): OwnershipChain[] {
  const chainMap = new Map<string, { propertyIds: string[]; operator: string }>();
  for (const p of properties) {
    const chainName = (p.ownershipChain ?? p.operator ?? 'Independent Operator')
      .split('→')[0]
      .trim();
    if (!chainMap.has(chainName)) chainMap.set(chainName, { propertyIds: [], operator: p.operator });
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

/**
 * The named owner of a home, when the saved record has one. Skilled nursing
 * homes carry Medicare's chain name, California care homes carry the licensee.
 * Hospice records only say the kind of owner (for example "For-profit"), which
 * is not a name, so they return null.
 */
export function ownerName(p: { ownershipChain?: string; layer?: string }): string | null {
  const raw = (p.ownershipChain ?? '').trim();
  if (!raw || p.layer === 'hospice') return null;
  if (p.layer === 'carehomes') return raw;
  const chain = raw.match(/^(.*?) — \d+ facilit/);
  return chain ? chain[1].trim() : null;
}

/** Owners with two or more homes among the records given, largest first. */
export function buildOwnerGroups(
  properties: Array<{ id: string; ownershipChain?: string; layer?: string }>
): OwnershipChain[] {
  const groups = new Map<string, { name: string; ids: string[] }>();
  for (const p of properties) {
    const name = ownerName(p);
    if (!name) continue;
    const key = name.toUpperCase();
    if (!groups.has(key)) groups.set(key, { name, ids: [] });
    groups.get(key)!.ids.push(p.id);
  }
  return Array.from(groups.values())
    .filter((g) => g.ids.length >= 2)
    .sort((a, b) => b.ids.length - a.ids.length)
    .map((g, i) => ({
      chainName: g.name,
      portfolioSize: g.ids.length,
      entityType: 'Unknown',
      propertyIds: g.ids,
      accentColor: CHAIN_COLORS[i % CHAIN_COLORS.length],
    }));
}

/** Homes with at least one citation on their saved record. */
export function buildCitationRecords(properties: Property[]): Title22Record[] {
  return buildRegulatory(properties).filter((r) => r.violationCount > 0);
}

// ─── Overlay loaders used by the map page ────────────────────────────────────
export async function loadGeographic(state: string): Promise<{ clusters: DensityCluster[] }> {
  return { clusters: buildClusters(await snfFor(state)) };
}

export async function loadRegulatory(state: string): Promise<{ records: Title22Record[] }> {
  return { records: buildRegulatory(await snfFor(state)) };
}

export async function loadOwnership(state: string): Promise<{ chains: OwnershipChain[] }> {
  return { chains: buildOwnershipChains(await snfFor(state)) };
}

export async function loadMobility(state: string): Promise<{ zones: MobilityRiskZone[] }> {
  const st = state.toUpperCase();
  const zones = st ? SEED_MOBILITY_DATA.filter((z) => z.state === st) : SEED_MOBILITY_DATA;
  return { zones: zones.length > 0 ? zones : SEED_MOBILITY_DATA };
}

export async function loadMedical(
  state: string
): Promise<{ providers: MedicalProvider[]; counts: Record<string, number> }> {
  const st = state.toUpperCase();
  const providers = st
    ? NAMED_LOCAL_PROVIDERS.filter((p) => p.state.toUpperCase() === st)
    : NAMED_LOCAL_PROVIDERS;
  const count = (type: string) => providers.filter((p) => p.providerType === type).length;
  return {
    providers,
    counts: {
      hospital: count('hospital'),
      home_health: count('home_health'),
      hospice: count('hospice'),
    },
  };
}

/** How many skilled nursing homes in a state carry the "serious violations" status. */
export async function countCritical(state: string): Promise<number> {
  return (await snfFor(state)).filter((p) => p.status === 'critical').length;
}
