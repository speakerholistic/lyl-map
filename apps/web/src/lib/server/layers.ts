/**
 * Server-side access to the map's saved data, one folder per layer under
 * public/data:
 *   cms/        skilled nursing  (Centers for Medicare & Medicaid Services)
 *   carehomes/  California care homes (Department of Social Services)
 *   hospice/    hospices (Medicare + California Department of Public Health)
 *   canada/     Canadian nursing and residential care locations (Statistics Canada)
 *
 * These files are refreshed once a month by the GitHub workflow
 * .github/workflows/monthly-data-refresh.yml. Nothing here calls an outside
 * data source: visitor requests only ever read the saved files.
 */
import type { MapLayer, Property } from '@/data/mockProperties';
import { canadaHome, careHome, hospice } from '@/lib/layerMapping';
import { loadSnapshot } from '@/lib/server/cms';

export const LAYERS: MapLayer[] = ['carehomes', 'snf', 'hospice', 'canada'];

export function parseLayer(v: string | null | undefined): MapLayer {
  return v === 'carehomes' || v === 'hospice' || v === 'canada' ? v : 'snf';
}

export interface LayerStateData {
  properties: Property[];
  dataDate?: string;
  /** set when a file names its own source (for example a provincial list) */
  source?: string;
  /** false when this layer has no saved data for the state */
  available: boolean;
}



const cache = new Map<string, { at: number; data: LayerStateData }>();
const TTL_MS = 6 * 60 * 60 * 1000;

async function loadFile(layer: 'carehomes' | 'hospice' | 'canada', state: string, origin: string): Promise<LayerStateData> {
  const res = await fetch(`${origin}/data/${layer}/${state}.json`, { signal: AbortSignal.timeout(15000) });
  if (res.status === 404) return { properties: [], available: false };
  if (!res.ok) throw new Error(`Saved ${layer} data ${res.status}`);
  const json = (await res.json()) as { dataDate?: string; source?: string; facilities?: unknown[] };
  const list = Array.isArray(json.facilities) ? json.facilities : [];
  const properties = list.map((f) =>
    layer === 'carehomes' ? careHome(f) : layer === 'canada' ? canadaHome(f, state) : hospice(f, state)
  );
  return { properties, dataDate: json.dataDate ?? undefined, source: json.source, available: true };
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
