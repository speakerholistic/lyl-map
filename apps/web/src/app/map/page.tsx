'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Shield,
  ExternalLink,
  Search,
  X,
  Loader2,
  HelpCircle,
  ChevronLeft,
  ChevronRight,
  Map,
  Filter,
  MousePointerClick,
  Layers,
  BarChart3,
  Bell,
  ArrowLeft,
  ArrowDown,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import type { Property, ComplianceStatus, MapLayer } from '@/data/mockProperties';
import type { LayerId, LayerData } from '@/data/layerTypes';
import {
  buildCitationRecords,
  buildOwnerGroups,
  loadGeographic,
  loadLayer,
  loadMedical,
  loadMobility,
} from '@/lib/clientData';
import UrgencyBanner from '@/components/compliance/UrgencyBanner';
import PropertyProfilePanel from '@/components/compliance/PropertyProfilePanel';
import ComparisonGrid from '@/components/compliance/ComparisonGrid';
import EmailOptIn from '@/components/compliance/EmailOptIn';
import MapLayerControls from '@/components/compliance/MapLayerControls';
import LocationAutocomplete, { type LocationOption } from '@/components/LocationAutocomplete';
import TriageWizard from '@/components/compliance/TriageWizard';
import type { FocusTarget } from '@/components/compliance/ComplianceMapCanvas';
import {
  STATE_BOUNDS,
  STATE_CODES_BY_NAME,
  STATE_NAMES,
  isStateCode,
  PROVINCE_BOUNDS,
  PROVINCE_CODES,
  PROVINCE_NAMES,
  isProvinceCode,
} from '@/data/stateBounds';

const ComplianceMapCanvas = dynamic(() => import('@/components/compliance/ComplianceMapCanvas'), {
  ssr: false,
  loading: () => <MapLoadingState />,
});

function MapLoadingState() {
  return (
    <div className="w-full h-full bg-gray-50 flex flex-col items-center justify-center gap-2">
      <Loader2 className="text-blue-400 animate-spin" size={28} />
      <p className="text-sm text-gray-500">Loading compliance data...</p>
    </div>
  );
}

/** Default whole-US view (matches the map's initial center/zoom). */
const US_VIEW: FocusTarget = { lat: 39.5, lng: -98.35, zoom: 4 };

// ─── Tour steps ────────────────────────────────────────────────────────────────
const TOUR_STEPS = [
  {
    icon: <Map size={28} className="text-blue-600" />,
    title: 'Welcome to LYL Map',
    body: "This tool shows you the official record of skilled nursing homes and hospices across the United States, full inspection records for care homes in California, and care home locations in the other states. Let's walk through how to use it in 5 easy steps.",
    highlight: null,
  },
  {
    icon: <Filter size={28} className="text-blue-600" />,
    title: 'Step 1 — Pick a State',
    body: 'First pick the type of care at the top: Care Homes, Skilled Nursing or Hospice. Then you MUST select a state from the dropdown in the far upper-right corner of the search bar. You can also type a city name in the search box on the left.',
    highlight: 'filter-bar',
    showArrow: true,
  },
  {
    icon: <MousePointerClick size={28} className="text-blue-600" />,
    title: 'Step 2 — Click a Pin',
    body: 'Each pin on the map is a home or provider. Green circles = No problems found, or a high rating. Yellow triangles = Some citations, or a middle rating. Red hexagons = Serious violations, or a low rating. Click any pin to see the full record.',
    highlight: 'map',
  },
  {
    icon: <Layers size={28} className="text-purple-600" />,
    title: 'Step 3 — Turn On Layers',
    body: 'Click the Layers button in the top-right of the map to add extra information: nearby hospitals, fall risk by area, who owns each care home, and how many care homes are clustered together.',
    highlight: 'layers',
  },
  {
    icon: <BarChart3 size={28} className="text-orange-600" />,
    title: 'Step 4 — Compare Care Homes',
    body: 'Scroll down below the map to compare care homes side by side — cost, safety score, staff levels, and how often residents are sent back to the hospital.',
    highlight: 'compare',
  },
  {
    icon: <Bell size={28} className="text-green-600" />,
    title: 'Step 5 — Set Up Alerts',
    body: 'Scroll to the bottom and enter your email to get free notifications when a care home near you receives a new safety violation or inspection result.',
    highlight: 'alerts',
  },
  {
    icon: <Search size={28} className="text-blue-600" />,
    title: "You're Ready!",
    body: 'Start by picking a state from the dropdown in the upper-right corner of the search bar — then click any pin on the map. Click the ? button any time to see this guide again.',
    highlight: null,
  },
];

// ─── Tour modal ───────────────────────────────────────────────────────────────
function TourModal({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const current = TOUR_STEPS[step];
  const isLast = step === TOUR_STEPS.length - 1;
  const showArrow = (current as typeof current & { showArrow?: boolean }).showArrow;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="How to use this map"
      >
        {/* Progress bar */}
        <div className="h-1 bg-gray-100">
          <div
            className="h-full bg-[#2563EB] transition-all duration-300"
            style={{ width: `${((step + 1) / TOUR_STEPS.length) * 100}%` }}
          />
        </div>

        {/* Content */}
        <div className="p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-blue-50 rounded-xl flex items-center justify-center flex-shrink-0">
                {current.icon}
              </div>
              <div>
                <p className="text-xs text-gray-500 font-medium">
                  Step {step + 1} of {TOUR_STEPS.length}
                </p>
                <h2 className="text-base font-bold text-gray-900">{current.title}</h2>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors text-gray-500 hover:text-gray-600"
              aria-label="Close guide"
            >
              <X size={16} />
            </button>
          </div>

          <p className="text-sm text-gray-600 leading-relaxed mb-4">{current.body}</p>

          {/* Arrow callout for Step 1 */}
          {showArrow && (
            <div className="mb-5 rounded-xl border-2 border-blue-400 bg-blue-50 px-4 py-3 flex items-start gap-3">
              <div className="flex flex-col items-center gap-1 flex-shrink-0 pt-0.5">
                {/* Arrow pointing upper-right */}
                <svg
                  width="36"
                  height="36"
                  viewBox="0 0 36 36"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M6 30 L30 6" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />
                  <path
                    d="M14 6 L30 6 L30 22"
                    stroke="#2563EB"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold text-blue-800 mb-0.5">
                  👆 Look to the upper-right corner!
                </p>
                <p className="text-xs text-blue-700 leading-snug">
                  Find the{' '}
                  <span className="font-bold bg-white border border-blue-300 rounded px-1.5 py-0.5 text-blue-800">
                    State ▾
                  </span>{' '}
                  dropdown in the search bar — it's on the right side. Tap it to choose your state
                  and load care homes.
                </p>
              </div>
            </div>
          )}

          {/* Step dots */}
          <div className="flex items-center justify-center gap-1.5 mb-6">
            {TOUR_STEPS.map((_, i) => (
              <button
                key={i}
                onClick={() => setStep(i)}
                className={`rounded-full transition-all ${
                  i === step ? 'w-5 h-2 bg-[#2563EB]' : 'w-2 h-2 bg-gray-200 hover:bg-gray-300'
                }`}
                aria-label={`Go to step ${i + 1}`}
              />
            ))}
          </div>

          {/* Buttons */}
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                onClick={() => setStep((s) => s - 1)}
                className="flex items-center gap-1.5 px-4 py-2.5 text-sm text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors font-medium"
              >
                <ChevronLeft size={14} /> Back
              </button>
            )}
            {isLast ? (
              <button
                onClick={onClose}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-bold text-white bg-[#2563EB] hover:bg-blue-700 rounded-xl transition-colors"
              >
                Start Exploring <Map size={14} />
              </button>
            ) : (
              <button
                onClick={() => setStep((s) => s + 1)}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-bold text-white bg-[#2563EB] hover:bg-blue-700 rounded-xl transition-colors"
              >
                Next <ChevronRight size={14} />
              </button>
            )}
          </div>

          <button
            onClick={onClose}
            className="w-full mt-2 text-xs text-gray-500 hover:text-gray-600 transition-colors py-1"
          >
            Skip tutorial
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Constants ────────────────────────────────────────────────────────────────
/** The map layers. Each reads its own saved data, refreshed once a month. */
const LAYER_ORDER: MapLayer[] = ['carehomes', 'snf', 'hospice'];

const LAYER_CONFIG: Record<
  MapLayer,
  {
    label: string;
    noun: string;
    source: string;
    pill: string;
    /** green / yellow / red meaning for this layer */
    statusLabels: [string, string, string];
    statusLong: [string, string, string];
    /** true when the layer has locations only and no rating (Canada) */
    unrated?: boolean;
    /** word used before the data date in the source line */
    dateWord?: string;
  }
> = {
  carehomes: {
    label: 'Care Homes',
    noun: 'care homes',
    source: 'California Department of Social Services, Community Care Licensing',
    pill: 'State',
    statusLabels: ['No citations', 'Citations', 'License action'],
    statusLong: [
      'Licensed, no citations or substantiated complaints on file',
      'Citations or substantiated complaints on file',
      'On probation, suspended or revocation pending',
    ],
  },
  snf: {
    label: 'Skilled Nursing',
    noun: 'skilled nursing homes',
    source: 'Centers for Medicare & Medicaid Services federal data',
    pill: 'Medicare',
    statusLabels: ['Clean', 'Citations', 'Violations'],
    statusLong: ['Clean', 'Citations', 'Violations'],
  },
  hospice: {
    label: 'Hospice',
    noun: 'hospices',
    source: 'Centers for Medicare & Medicaid Services hospice quality data',
    pill: 'Medicare',
    statusLabels: ['4 to 5 stars', '3 stars or not rated', '1 to 2 stars'],
    statusLong: [
      'Family rating 4 to 5 stars',
      'Family rating 3 stars, or not yet rated',
      'Family rating 1 to 2 stars',
    ],
  },
  canada: {
    label: 'Canada',
    noun: 'nursing and residential care homes',
    source: 'Statistics Canada, Open Database of Healthcare Facilities',
    pill: 'Statistics Canada',
    statusLabels: ['Locations', '', ''],
    statusLong: ['Location only', '', ''],
    unrated: true,
    dateWord: 'released',
  },
};

const CANADA_VIEW: FocusTarget = { lat: 56.0, lng: -96.0, zoom: 4 };

const STATUS_SHAPES: { value: ComplianceStatus; shape: string; color: string }[] = [
  { value: 'clean', shape: '●', color: 'text-green-600' },
  { value: 'warning', shape: '▲', color: 'text-yellow-500' },
  { value: 'critical', shape: '⬡', color: 'text-red-600' },
];

/** The map draws one marker per record; keep very large layers responsive. */
const MAX_PINS = 2500;
const STATUS_RANK: Record<ComplianceStatus, number> = { critical: 0, warning: 1, clean: 2 };

function isMapLayer(v: string | null): v is MapLayer {
  return v === 'carehomes' || v === 'snf' || v === 'hospice';
}

const US_STATES = STATE_CODES_BY_NAME;

/** "ATLANTA" → "Atlanta" for display (data from some sources is all capitals). */
function toTitle(text: string): string {
  return text === text.toUpperCase()
    ? text.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase())
    : text;
}

interface FetchResult {
  /** cms = live CMS API, snapshot = static copy of CMS data, db = saved copy, none = nothing loaded */
  source: 'cms' | 'snapshot' | 'db' | 'none' | 'mock';
  layer?: MapLayer;
  properties: Property[];
  /** CMS processing date of the data (YYYY-MM-DD) */
  dataDate?: string;
  /** set when the saved file names its own source */
  sourceName?: string;
  locationOnly?: boolean;
  locationNote?: string;
  locationTag?: string;
  note?: string;
  error?: string;
}

/** "2026-11-01" → "November 1, 2026" (parsed as a calendar date, no timezone shift) */
function formatDataDate(d?: string): string | null {
  const m = d?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

const LOAD_ERROR_MESSAGE =
  'We could not load this data right now. Please try again in a few minutes.';

/** Reads the saved monthly file for this layer and state. No server, no outside data source. */
async function fetchProperties(state: string, layer: MapLayer): Promise<FetchResult> {
  try {
    return await loadLayer(layer, state);
  } catch {
    return { source: 'none', properties: [], error: LOAD_ERROR_MESSAGE };
  }
}

// ─── Step transition banner ────────────────────────────────────────────────────
function StepTransition({
  stepLabel,
  title,
  subtitle,
  targetId,
  cta,
}: {
  stepLabel: string;
  title: string;
  subtitle: string;
  targetId: string;
  cta: string;
}) {
  return (
    <div
      style={{ background: 'linear-gradient(to right, #2563EB, #1D4ED8)' }}
      className="text-white px-4 md:px-8 py-6"
    >
      <div className="max-w-screen-xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-blue-200 uppercase tracking-widest mb-1">
            {stepLabel}
          </p>
          <h3 className="text-base md:text-lg font-bold">{title}</h3>
          <p className="text-sm text-blue-100 mt-1">{subtitle}</p>
        </div>
        <a
          href={`#${targetId}`}
          className="flex-shrink-0 inline-flex items-center gap-2 bg-white text-blue-700 font-semibold text-sm px-5 py-2.5 rounded-xl hover:bg-blue-50 transition-colors"
        >
          {cta}
          <ArrowDown size={14} />
        </a>
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function MapPage() {
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // committedCity only updates when the user *selects* from the suggestion list,
  // not on every keystroke — used as the stable query key for data fetching
  const [committedCity, setCommittedCity] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | ComplianceStatus>('');
  // Which dataset the pins come from: Care Homes, Skilled Nursing or Hospice
  const [mapLayer, setMapLayer] = useState<MapLayer>('snf');
  const [activeLayers, setActiveLayers] = useState<Set<LayerId>>(new Set());
  const [showTour, setShowTour] = useState(false);
  // Tracks where the map should auto-fly (state center or city centroid)
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  // True once ?state= has been read from the URL, so we don't overwrite it first
  const [urlLoaded, setUrlLoaded] = useState(false);

  const hasUserInput = !!(stateFilter || committedCity || searchQuery.trim());
  // Saved data is stored per state, so records load once a state is chosen
  // (picking a city from the suggestions selects its state).
  const canFetch = !!stateFilter;
  const layerCfg = LAYER_CONFIG[mapLayer];
  const changeLayer = useCallback(
    (next: MapLayer) => {
      // Moving between the United States layers and Canada: the chosen state
      // or province no longer applies, so start that choice again.
      if ((next === 'canada') !== (mapLayer === 'canada')) {
        setStateFilter('');
        setCommittedCity('');
        setSearchQuery('');
      }
      setMapLayer(next);
      setSelectedProperty(null);
      setStatusFilter('');
    },
    [mapLayer]
  );

  // Show tour on first visit
  useEffect(() => {
    try {
      const seen = localStorage.getItem('careguard-tour-seen');
      if (!seen) setShowTour(true);
    } catch {
      setShowTour(true);
    }
  }, []);

  // ── Read ?state= on load to preselect the state ───────────────────────────
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('state');
    const layerFromUrl = new URLSearchParams(window.location.search).get('layer');
    if (isMapLayer(layerFromUrl)) setMapLayer(layerFromUrl);
    const validPlace = layerFromUrl === 'canada' ? isProvinceCode(fromUrl) : isStateCode(fromUrl);
    if (fromUrl && validPlace) setStateFilter(fromUrl.toUpperCase());
    setUrlLoaded(true);
  }, []);

  // ── Keep ?state= in the URL in sync with the dropdown ─────────────────────
  useEffect(() => {
    if (!urlLoaded) return;
    const params = new URLSearchParams(window.location.search);
    const layerParam = mapLayer === 'snf' ? '' : mapLayer;
    if ((params.get('state') ?? '') === stateFilter && (params.get('layer') ?? '') === layerParam)
      return;
    if (stateFilter) params.set('state', stateFilter);
    else params.delete('state');
    if (layerParam) params.set('layer', layerParam);
    else params.delete('layer');
    const qs = params.toString();
    // Update the address bar in place. (The path already includes any site
    // sub-folder, so it must not go through the router, which would add it again.)
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
    );
  }, [stateFilter, mapLayer, urlLoaded]);

  // ── Fit the map to the selected state; "All states" returns to the US view ─
  useEffect(() => {
    if (!urlLoaded) return;
    const isCanada = mapLayer === 'canada';
    const b = stateFilter ? (isCanada ? PROVINCE_BOUNDS : STATE_BOUNDS)[stateFilter] : undefined;
    if (b) {
      setFocusTarget({
        lat: (b.south + b.north) / 2,
        lng: (b.west + b.east) / 2,
        zoom: 7,
        bounds: b,
      });
    } else {
      setFocusTarget(isCanada ? { ...CANADA_VIEW } : { ...US_VIEW });
    }
  }, [stateFilter, mapLayer, urlLoaded]);

  const closeTour = useCallback(() => {
    setShowTour(false);
    try {
      localStorage.setItem('careguard-tour-seen', '1');
    } catch {
      // ignore
    }
  }, []);

  const toggleLayer = useCallback((id: LayerId) => {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const {
    data: fetchResult,
    isLoading,
    refetch: refetchProperties,
  } = useQuery<FetchResult>({
    queryKey: ['properties', mapLayer, stateFilter],
    queryFn: () => fetchProperties(stateFilter, mapLayer),
    enabled: canFetch,
    staleTime: 5 * 60 * 1000,
    // no placeholderData — start truly empty
  });

  // ── Fly to city centroid once properties finish loading ───────────────────
  useEffect(() => {
    if (!searchQuery.trim() || !fetchResult?.properties?.length) return;
    const q = searchQuery.toLowerCase();
    const cityProps = fetchResult.properties.filter(
      (p) => p.city.toLowerCase().includes(q) || q.includes(p.city.toLowerCase())
    );
    if (cityProps.length === 0) return;
    const avgLat = cityProps.reduce((s, p) => s + p.lat, 0) / cityProps.length;
    const avgLng = cityProps.reduce((s, p) => s + p.lng, 0) / cityProps.length;
    setFocusTarget({ lat: avgLat, lng: avgLng, zoom: 11 });
  }, [fetchResult, searchQuery]);

  const { data: geoData, isFetching: geoLoading } = useQuery({
    queryKey: ['layer-geographic', stateFilter],
    queryFn: () => loadGeographic(stateFilter),
    enabled: activeLayers.has('geographic'),
    staleTime: 10 * 60 * 1000,
  });

  const { data: mobData, isFetching: mobLoading } = useQuery({
    queryKey: ['layer-mobility', stateFilter],
    queryFn: () => loadMobility(stateFilter),
    enabled: activeLayers.has('mobility'),
    staleTime: 15 * 60 * 1000,
  });

  const { data: medData, isFetching: medLoading } = useQuery({
    queryKey: ['layer-medical', stateFilter],
    queryFn: () => loadMedical(stateFilter),
    enabled: activeLayers.has('medical'),
    staleTime: 10 * 60 * 1000,
  });

  const allProperties = canFetch ? (fetchResult?.properties ?? []) : [];

  // Regulatory and Ownership are worked out from the records of the type of
  // care being shown, so their rings always match the pins on the map.
  const loadedProperties = fetchResult?.properties;
  const regulatoryRecords = useMemo(
    () =>
      canFetch && loadedProperties && activeLayers.has('regulatory')
        ? buildCitationRecords(loadedProperties)
        : undefined,
    [canFetch, loadedProperties, activeLayers]
  );
  const ownerGroups = useMemo(
    () =>
      canFetch && loadedProperties && activeLayers.has('ownership')
        ? buildOwnerGroups(loadedProperties)
        : undefined,
    [canFetch, loadedProperties, activeLayers]
  );

  const layerData: LayerData = {
    geographic: geoData?.clusters,
    regulatory: regulatoryRecords,
    ownership: ownerGroups,
    mobility: mobData?.zones,
    medical: medData?.providers,
  };

  const layerCounts: Partial<Record<LayerId, number>> = {
    geographic: geoData?.clusters?.length,
    regulatory: regulatoryRecords?.length,
    ownership: ownerGroups?.length,
    mobility: mobData?.zones?.length,
    medical: medData?.providers?.length,
  };

  const layerLoading: Partial<Record<LayerId, boolean>> = {
    geographic: geoLoading,
    regulatory: false,
    ownership: false,
    mobility: mobLoading,
    medical: medLoading,
  };

  // Suggestions for the search box: the cities and homes in the data already loaded
  const searchOptions = useMemo<LocationOption[]>(() => {
    // (`Map` in this file is the map icon, so name the built-in one explicitly)
    const cities = new globalThis.Map<string, { label: string; count: number }>();
    for (const p of allProperties) {
      const key = p.city.trim().toLowerCase();
      if (!key) continue;
      const hit = cities.get(key);
      if (hit) hit.count++;
      else cities.set(key, { label: toTitle(p.city.trim()), count: 1 });
    }
    const cityOptions = [...cities.values()]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((c) => ({
        label: c.label,
        detail: `${c.count.toLocaleString()} listed in this city`,
      }));
    const homeOptions = allProperties.map((p) => ({
      label: p.name,
      detail: `${toTitle(p.city)}, ${p.state}`,
    }));
    return [...cityOptions, ...homeOptions];
  }, [allProperties]);
  const dataSource = canFetch ? (fetchResult?.source ?? 'none') : 'none';
  const loadError = canFetch && !isLoading ? fetchResult?.error : undefined;
  const hasCmsData = dataSource === 'cms' || dataSource === 'snapshot' || dataSource === 'db';
  const dataDateLabel = formatDataDate(fetchResult?.dataDate);
  // Every layer is served from our saved copy, refreshed once a month
  const sourceLabel = fetchResult?.sourceName
    ? `${fetchResult.sourceName}${dataDateLabel ? `, updated ${dataDateLabel}` : ''}`
    : `${layerCfg.source}${dataDateLabel ? `, ${layerCfg.dateWord ?? 'updated'} ${dataDateLabel}` : ''}`;
  const layerNote = canFetch && !isLoading && !loadError ? fetchResult?.note : undefined;
  // Location only: this layer, or this state's saved list, has no inspection results
  const unrated = !!layerCfg.unrated || (canFetch && !!fetchResult?.locationOnly);
  const legendItems = unrated
    ? [
        {
          value: 'clean' as ComplianceStatus,
          shape: '●',
          color: 'text-blue-600',
          label:
            mapLayer === 'canada'
              ? 'Location only. Canada has no national inspection rating. Open a pin for the province inspection reports.'
              : (fetchResult?.locationNote ??
                'Location only, from a 2021 list. Inspection records for this state are not on the map yet. Confirm any home with the state licensing agency.'),
        },
      ]
    : STATUS_SHAPES.map((s, i) => ({ ...s, label: layerCfg.statusLong[i] }));
  const statusFilters: { value: '' | ComplianceStatus; label: string }[] = [
    { value: '', label: 'All' },
    ...(unrated
      ? []
      : STATUS_SHAPES.map((s, i) => ({ value: s.value, label: `${s.shape} ${layerCfg.statusLabels[i]}` }))),
  ];

  const filteredProperties = allProperties.filter((prop) => {
    const q = searchQuery.toLowerCase();
    const city = prop.city.toLowerCase();
    const matchesSearch =
      !q ||
      prop.name.toLowerCase().includes(q) ||
      city.includes(q) ||
      q.includes(city) || // handle "New York City" query matching "New York" record
      prop.state.toLowerCase().includes(q);
    const matchesStatus = unrated || !statusFilter || prop.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  // Pins shown on map — empty until user triggers a search. Very large
  // layers show the most serious records first, up to MAX_PINS.
  const matchedProperties = hasUserInput ? filteredProperties : [];
  const pinsCapped = matchedProperties.length > MAX_PINS;
  const visibleProperties = pinsCapped
    ? [...matchedProperties]
        .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status])
        .slice(0, MAX_PINS)
    : matchedProperties;

  const handlePinClick = useCallback((property: Property) => {
    setSelectedProperty(property);
  }, []);

  // Keyboard and screen reader support: Escape closes the guide or the open
  // profile, and focus moves into a profile when it opens and back when it closes.
  const lastFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showTour) closeTour();
      else if (selectedProperty) setSelectedProperty(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTour, selectedProperty, closeTour]);
  const selectedId = selectedProperty?.id;
  useEffect(() => {
    if (selectedId) {
      const active = document.activeElement as HTMLElement | null;
      if (active && !active.closest('[data-profile-panel]')) lastFocusRef.current = active;
      const t = setTimeout(() => {
        document.querySelector<HTMLElement>('[data-profile-panel]')?.focus();
      }, 50);
      return () => clearTimeout(t);
    }
    if (lastFocusRef.current && document.contains(lastFocusRef.current)) lastFocusRef.current.focus();
    lastFocusRef.current = null;
  }, [selectedId]);

  /** How many homes the keyboard-friendly list shows at once */
  const [listCount, setListCount] = useState(50);
  useEffect(() => setListCount(50), [stateFilter, mapLayer, searchQuery, statusFilter]);
  const statusWord = (prop: Property) =>
    unrated || prop.detail?.unrated
      ? 'Location only'
      : prop.status === 'clean'
        ? 'Clean record'
        : prop.status === 'warning'
          ? 'Citations'
          : 'Violations';

  const hasFilters = searchQuery || stateFilter || statusFilter;
  const cleanCount = matchedProperties.filter((p) => p.status === 'clean').length;
  const warningCount = matchedProperties.filter((p) => p.status === 'warning').length;
  const criticalCount = matchedProperties.filter((p) => p.status === 'critical').length;

  return (
    <div className="min-h-screen bg-white flex flex-col">
      {/* Tour modal */}
      {showTour && <TourModal onClose={closeTour} />}

      {/* ── Top nav ── */}
      <header className="bg-white border-b border-gray-200 px-3 md:px-6 py-3 flex flex-wrap items-center justify-between gap-y-2 flex-shrink-0 z-20">
        <div className="flex items-center gap-2.5">
          <a
            href="https://www.loveyourlongevity.com"
            target="_top"
            className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 transition-colors mr-1"
            aria-label="Back to home"
          >
            <ArrowLeft size={13} />
            <span>Home</span>
          </a>
          <a
            href="https://www.loveyourlongevity.com/library"
            target="_top"
            className="hidden sm:inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 transition-colors mr-1"
          >
            Back to my dashboard
          </a>
          <div className="w-7 h-7 bg-[#2563EB] rounded-lg flex items-center justify-center flex-shrink-0">
            <Shield size={14} className="text-white" />
          </div>
          <span className="text-sm md:text-base font-semibold text-gray-900 whitespace-nowrap">LYL Map</span>
          <span className="hidden sm:inline-flex items-center gap-1 bg-blue-50 text-blue-600 border border-blue-100 rounded-full px-2.5 py-0.5 text-xs font-medium">
            Free Public Access
          </span>
        </div>
        <nav className="flex items-center gap-3 md:gap-4">
          <a
            href="https://www.loveyourlongevity.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden md:inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 transition-colors"
          >
            Privacy Policy <ExternalLink size={10} />
          </a>
          <a
            href="#compare"
            className="hidden sm:block text-xs font-medium text-gray-600 hover:text-gray-900 transition-colors"
          >
            Compare
          </a>
          <a
            href="#assess"
            className="hidden sm:block text-xs font-medium text-gray-600 hover:text-gray-900 transition-colors"
          >
            Assess
          </a>
          {/* Help button */}
          <button
            onClick={() => setShowTour(true)}
            className="inline-flex items-center gap-1.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-full px-3 py-1.5 text-xs font-medium transition-colors"
            aria-label="Help: how to use this map"
            title="How to use this tool"
          >
            <HelpCircle size={13} /> Help
          </button>
          <a
            href="#alerts"
            className="inline-flex items-center gap-1.5 bg-[#EFF6FF] text-blue-700 border border-blue-100 rounded-full px-3 py-1.5 text-xs font-medium hover:bg-blue-100 transition-colors whitespace-nowrap"
          >
            Free Alerts
          </a>
        </nav>
      </header>

      <UrgencyBanner />

      {/* ── Search + Filter bar ── */}
      <div
        className="bg-white border-b border-gray-200 px-3 md:px-6 py-2 flex flex-col gap-2 flex-shrink-0"
        id="filter-bar"
      >
        {/* Layer toggle: which kind of care to show */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Choose the type of care to show on the map"
        >
          {LAYER_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => changeLayer(id)}
              aria-pressed={mapLayer === id}
              className={`px-4 py-2.5 text-base rounded-lg font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 ${
                mapLayer === id
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {LAYER_CONFIG[id].label}
            </button>
          ))}
        </div>

        {/* Row 1: Search + State + Clear (search takes its own line on phones) */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative basis-full sm:basis-0 flex-1 min-w-0">
            <LocationAutocomplete
              value={searchQuery}
              onChange={setSearchQuery}
              onSelect={(city) => {
                setCommittedCity(city);
                setSearchQuery(city);
              }}
              onStateDetected={(state) => {
                setStateFilter(state);
                setCommittedCity('');
              }}
              options={searchOptions}
              region={mapLayer === 'canada' ? 'canada' : 'us'}
              placeholder={
                stateFilter ? 'Type a city or the name of a home' : 'Type a state, city or home name'
              }
              label="Search by state, city or name"
              className="w-full pr-3 py-2.5 text-base text-gray-900 bg-gray-50 border border-gray-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            />
          </div>

          {/* State dropdown — pulses until the user makes their first selection */}
          <div className="relative flex-1 sm:flex-none">
            {!hasUserInput && (
              <span
                className="state-pulse-ring"
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: -3,
                  borderRadius: 10,
                  border: '2px solid #2563EB',
                  pointerEvents: 'none',
                  zIndex: 1,
                }}
              />
            )}
            <select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setCommittedCity('');
              }}
              aria-label={mapLayer === 'canada' ? 'Filter by province or territory' : 'Filter by state'}
              style={
                !hasUserInput
                  ? {
                      borderColor: '#2563EB',
                      backgroundColor: '#EFF6FF',
                      color: '#1d4ed8',
                      fontWeight: 600,
                    }
                  : {}
              }
              className="py-2.5 pl-3 pr-7 text-sm text-gray-800 bg-gray-50 border border-gray-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer w-full sm:w-auto"
            >
              {mapLayer === 'canada' ? (
                <>
                  <option value="">{stateFilter ? 'All provinces' : 'Choose a province'}</option>
                  {PROVINCE_CODES.map((s) => (
                    <option key={s} value={s}>
                      {PROVINCE_NAMES[s]}
                    </option>
                  ))}
                </>
              ) : (
                <>
                  <option value="">{stateFilter ? 'All states' : 'Choose a state'}</option>
                  {US_STATES.map((s) => (
                    <option key={s} value={s}>
                      {STATE_NAMES[s] ?? s}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          {hasFilters && (
            <button
              onClick={() => {
                setSearchQuery('');
                setStateFilter('');
                setStatusFilter('');
                setCommittedCity('');
              }}
              className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 transition-colors flex-shrink-0 p-2 bg-gray-100 rounded-lg"
              aria-label="Clear filters"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Row 2: Status filters + data source badge */}
        <div className="flex flex-wrap items-center gap-2 pb-0.5">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter by compliance status"
          >
            {!unrated && statusFilters.map((f) => (
              <button
                key={f.value}
                onClick={() => setStatusFilter(f.value)}
                aria-pressed={statusFilter === f.value}
                className={`px-3 py-2 text-sm rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap ${
                  statusFilter === f.value
                    ? 'bg-gray-900 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-2 flex-shrink-0">
            {isLoading && <Loader2 size={12} className="text-blue-500 animate-spin" />}
            {canFetch && !loadError && (
              <span className="text-sm font-medium text-gray-700 whitespace-nowrap">
                {matchedProperties.length.toLocaleString()} found
              </span>
            )}
            {!canFetch && (
              <span className="text-xs text-gray-500 italic whitespace-nowrap hidden sm:block">
                {mapLayer === 'canada' ? 'Select a province' : 'Select a state or city'}
              </span>
            )}
            {hasUserInput && hasCmsData && (
              <span
                className={`rounded-full px-2 py-1 text-xs font-medium border whitespace-nowrap ${
                  dataSource === 'cms'
                    ? 'bg-green-50 border-green-100 text-green-700'
                    : 'bg-blue-50 border-blue-100 text-blue-700'
                }`}
                title={fetchResult?.note ?? sourceLabel}
              >
                ● {unrated && mapLayer === 'carehomes' ? (fetchResult?.locationTag ?? '2021 list') : layerCfg.pill}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ── Legend bar ── */}
      <div className="hidden sm:flex flex-wrap bg-white border-b border-gray-200 px-4 md:px-6 py-2 items-center gap-x-3 gap-y-1 flex-shrink-0">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Legend</span>
        <span className="text-gray-200">|</span>
        {legendItems.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5 text-sm text-gray-700">
            <span className={`text-base leading-none ${item.color}`} aria-hidden="true">
              {item.shape}
            </span>
            {item.label}
          </span>
        ))}
        {activeLayers.has('medical') && (
          <>
            <span className="text-gray-200">|</span>
            <span className="text-xs text-gray-500 font-medium">Medical:</span>
            {[
              { s: '✛', c: 'text-red-600', l: 'Hospital' },
              { s: '⌂', c: 'text-blue-600', l: 'Home Health' },
              { s: '♥', c: 'text-purple-600', l: 'Hospice' },
            ].map((item) => (
              <span key={item.l} className="inline-flex items-center gap-1 text-xs text-gray-600">
                <span className={`font-bold ${item.c}`}>{item.s}</span>
                {item.l}
              </span>
            ))}
          </>
        )}
        {hasCmsData && (
          <span className="ml-auto text-xs text-gray-500 hidden md:block">{sourceLabel}</span>
        )}
      </div>

      {/* List view: the same homes as the pins, for keyboard and screen reader users */}
      {hasUserInput && visibleProperties.length > 0 && (
        <details className="border-b border-gray-200 bg-white px-3 md:px-6 py-2" data-home-list>
          <summary className="cursor-pointer text-sm font-semibold text-blue-800 py-1">
            Show these homes as a list ({matchedProperties.length.toLocaleString()})
          </summary>
          <ul className="mt-2 mb-2 max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg" aria-label="Homes shown on the map">
            {visibleProperties.slice(0, listCount).map((prop) => (
              <li key={prop.id}>
                <button
                  type="button"
                  onClick={() => handlePinClick(prop)}
                  className="w-full text-left px-3 py-2.5 text-sm text-gray-900 hover:bg-blue-50 focus:bg-blue-50"
                >
                  <span className="font-semibold">{prop.name}</span>
                  <span className="text-gray-700">
                    {prop.city ? `, ${prop.city}` : ''}. {statusWord(prop)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {visibleProperties.length > listCount && (
            <button
              type="button"
              onClick={() => setListCount((n) => n + 100)}
              className="mb-2 text-sm font-semibold text-blue-800 underline"
            >
              Show 100 more
            </button>
          )}
        </details>
      )}

      {/* ══ STEP 1: MAP — full width, no sidebar ══ */}
      <div
        id="map-section"
        className="relative flex-shrink-0"
        style={{ height: 'clamp(360px, 55vw, 620px)', minHeight: 320 }}
      >
        {/* Map stays mounted while data loads so it keeps its position/zoom */}
        <ComplianceMapCanvas
          properties={visibleProperties}
          onPinClick={handlePinClick}
          selectedId={selectedProperty?.id ?? null}
          activeLayers={activeLayers}
          layerData={layerData}
          onReset={() => setSelectedProperty(null)}
          focusTarget={focusTarget}
        />
        {isLoading && (
          <div className="absolute inset-0 z-20">
            <MapLoadingState />
          </div>
        )}

        {/* ── Journey steps — vertical overlay, left side of map ── */}
        <div className="hidden sm:flex absolute top-3 left-3 z-10 flex-col gap-2">
          {[
            { n: '1', label: 'Explore Map', href: '#filter-bar', dot: 'bg-blue-500' },
            { n: '2', label: 'Compare', href: '#compare', dot: 'bg-purple-500' },
            { n: '3', label: 'Assess Needs', href: '#assess', dot: 'bg-green-500' },
          ].map((s) => (
            <a
              key={s.n}
              href={s.href}
              className="flex items-center gap-2 bg-white/95 backdrop-blur border border-gray-200 rounded-full pl-1.5 pr-4 py-1.5 shadow-sm hover:shadow-md transition-shadow"
            >
              <span
                className={`w-6 h-6 rounded-full ${s.dot} text-white text-xs font-bold flex items-center justify-center flex-shrink-0`}
              >
                {s.n}
              </span>
              <span className="text-xs font-medium text-gray-700 whitespace-nowrap">{s.label}</span>
            </a>
          ))}
        </div>

        {/* Load error — never fall back to sample data */}
        {loadError && (
          <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
            <div
              role="alert"
              className="bg-white/95 backdrop-blur border border-gray-200 rounded-2xl shadow-lg px-6 py-5 max-w-sm text-center mx-4 pointer-events-auto"
            >
              <h3 className="text-sm font-bold text-gray-900 mb-2">
                {layerCfg.label} data unavailable
              </h3>
              <p className="text-xs text-gray-600 leading-relaxed mb-3">{loadError}</p>
              <button
                onClick={() => refetchProperties()}
                className="inline-flex items-center gap-1.5 bg-[#2563EB] text-white text-xs font-semibold px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
              >
                Try again
              </button>
            </div>
          </div>
        )}

        {/* Layer has no saved data for this state (e.g. Care Homes outside California) */}
        {stateFilter && layerNote && allProperties.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
            <div
              role="status"
              className="bg-white/95 backdrop-blur border border-gray-200 rounded-2xl shadow-lg px-6 py-5 max-w-sm text-center mx-4 pointer-events-auto"
            >
              <h3 className="text-sm font-bold text-gray-900 mb-2">{layerCfg.label}</h3>
              <p className="text-xs text-gray-600 leading-relaxed">{layerNote}</p>
            </div>
          </div>
        )}

        {/* Large layers: say so when only part of the list is drawn */}
        {pinsCapped && (
          <div
            role="status"
            className="absolute top-3 left-1/2 -translate-x-1/2 z-10 bg-white/95 backdrop-blur border border-gray-200 rounded-xl shadow-sm px-3 py-2 text-xs text-gray-700 max-w-[90%] text-center"
          >
            Showing {MAX_PINS.toLocaleString()} of {matchedProperties.length.toLocaleString()}{' '}
            {layerCfg.noun}{unrated ? '.' : ', most serious first.'} Search a city to narrow the list.
          </div>
        )}

        {/* Empty-state prompt — no state chosen yet, so no pins are shown */}
        {!stateFilter && !isLoading && !loadError && visibleProperties.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
            <div className="bg-white/95 backdrop-blur border border-gray-200 rounded-2xl shadow-lg px-6 py-5 max-w-sm text-center mx-4 pointer-events-auto">
              <div className="w-12 h-12 bg-blue-50 rounded-xl flex items-center justify-center mx-auto mb-3">
                <Map size={22} className="text-blue-600" />
              </div>
              <h3 className="text-sm font-bold text-gray-900 mb-2">Pick a state to get started</h3>
              {/* Arrow callout pointing upper-right */}
              <div className="flex items-center justify-center gap-2 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2.5 mb-3">
                <svg
                  width="28"
                  height="28"
                  viewBox="0 0 36 36"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="flex-shrink-0"
                >
                  <path d="M6 30 L30 6" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />
                  <path
                    d="M14 6 L30 6 L30 22"
                    stroke="#2563EB"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </svg>
                <p className="text-xs text-blue-800 font-semibold text-left leading-snug">
                  Use the{' '}
                  <span className="bg-white border border-blue-300 rounded px-1 font-bold">
                    State ▾
                  </span>{' '}
                  dropdown in the <span className="underline">upper-right corner</span> of the
                  search bar above
                </p>
              </div>
              <p className="text-xs text-gray-500 leading-relaxed">
                Or type a city name in the search box and pick it from the suggestions. Pins for{' '}
                {layerCfg.noun} will appear once you select a location.
              </p>
            </div>
          </div>
        )}

        <MapLayerControls
          activeLayers={activeLayers}
          onToggle={toggleLayer}
          counts={layerCounts}
          loading={layerLoading}
        />

        {/* Stats badge */}
        {hasUserInput && unrated && (
          <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur border border-gray-200 rounded-xl px-3 py-2 z-10 shadow-sm text-center">
            <span className="text-sm font-semibold text-blue-600">
              {matchedProperties.length.toLocaleString()}
            </span>
            <p className="text-xs text-gray-500">Locations, not rated</p>
          </div>
        )}
        {hasUserInput && !unrated && (
          <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur border border-gray-200 rounded-xl px-3 py-2 flex items-center gap-3 z-10 shadow-sm">
            <div className="text-center">
              <span className="text-sm font-semibold text-green-600">{cleanCount}</span>
              <p className="text-xs text-gray-500">{layerCfg.statusLabels[0]}</p>
            </div>
            <div className="w-px h-7 bg-gray-200" />
            <div className="text-center">
              <span className="text-sm font-semibold text-yellow-600">{warningCount}</span>
              <p className="text-xs text-gray-500">{layerCfg.statusLabels[1]}</p>
            </div>
            <div className="w-px h-7 bg-gray-200" />
            <div className="text-center">
              <span className="text-sm font-semibold text-red-600">{criticalCount}</span>
              <p className="text-xs text-gray-500">{layerCfg.statusLabels[2]}</p>
            </div>
            {activeLayers.has('medical') && medData && (
              <>
                <div className="w-px h-7 bg-gray-200" />
                <div className="text-center">
                  <span className="text-sm font-semibold text-rose-600">
                    {medData.providers?.length ?? 0}
                  </span>
                  <p className="text-xs text-gray-500">Medical</p>
                </div>
              </>
            )}
          </div>
        )}

        {/* Property profile panel */}
        {selectedProperty && (
          <div className="absolute top-0 right-0 h-full z-30 w-full md:w-[380px]">
            <PropertyProfilePanel
              property={selectedProperty}
              onClose={() => setSelectedProperty(null)}
            />
          </div>
        )}
      </div>

      {/* ── Transition: Map → Compare ── */}
      <StepTransition
        stepLabel="Step 2 of 4"
        title="Compare care homes side by side"
        subtitle="Now that you have explored the map, see how costs and safety records stack up."
        targetId="compare"
        cta="Go to Comparison"
      />

      {/* ══ STEP 2: COMPARISON — synced to selected location ══ */}
      <div id="compare">
        {mapLayer !== 'snf' && (
          <p className="max-w-screen-xl mx-auto px-4 md:px-8 pt-6 text-sm text-gray-600">
            Side-by-side comparison uses federal cost, staffing and quality scores, which are
            published for skilled nursing homes only. Switch to{' '}
            <button
              type="button"
              onClick={() => changeLayer('snf')}
              className="text-blue-700 font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
            >
              Skilled Nursing
            </button>{' '}
            to compare.
          </p>
        )}
        <ComparisonGrid
          allProperties={mapLayer === 'snf' ? allProperties : []}
          selectedState={stateFilter}
          selectedCity={committedCity}
        />
      </div>

      {/* ── Transition: Compare → Assess ── */}
      <StepTransition
        stepLabel="Step 3 of 4"
        title="Understand your specific situation"
        subtitle="Answer 3 quick questions so we can recommend the right support for your family."
        targetId="assess"
        cta="Assess My Needs"
      />

      {/* ══ STEP 3: NEEDS ASSESSMENT ══ */}
      <section
        id="assess"
        className="bg-gray-50 border-t border-gray-200 px-4 md:px-6 py-10 md:py-12"
      >
        <div className="max-w-screen-xl mx-auto">
          <div className="mb-8">
            <div className="inline-flex items-center gap-1.5 bg-blue-50 text-blue-600 rounded-full px-3 py-1.5 text-sm font-medium mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
              Needs Assessment
            </div>
            <h2 className="text-xl md:text-2xl font-semibold text-gray-900 tracking-tight">
              What is your situation right now?
            </h2>
            <p className="text-gray-500 text-sm mt-2 max-w-xl">
              Answer three short questions and we will match you with the right resources, scripts,
              and care guidance for your family.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8">
            {/* Wizard */}
            <div className="lg:col-span-2">
              <div className="bg-white border border-gray-200 rounded-2xl p-5 md:p-6 shadow-sm">
                <TriageWizard onTabActivate={() => {}} selectedState={stateFilter} />
              </div>
            </div>

            {/* Context sidebar */}
            <div className="flex flex-col gap-4">
              <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                <h4 className="text-sm font-semibold text-gray-900 mb-3">Why this matters</h4>
                <ul className="flex flex-col gap-2.5">
                  {[
                    'Every situation is different — billing disputes, staffing concerns, and emergency exits all need different approaches.',
                    'We give you the exact words to use when talking to care home staff, billing offices, or state regulators.',
                    'All recommendations come with downloadable scripts and step-by-step guidance.',
                  ].map((txt, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 text-xs text-gray-600 leading-relaxed"
                    >
                      <span className="w-4 h-4 rounded-full bg-blue-50 text-blue-600 font-bold flex items-center justify-center flex-shrink-0 text-xs mt-0.5">
                        {i + 1}
                      </span>
                      {txt}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-amber-800 mb-1">Not sure yet?</p>
                <p className="text-xs text-amber-700 leading-relaxed">
                  Go back and explore more care homes. The assessment will still be here when you
                  are ready.
                </p>
                <a
                  href="#filter-bar"
                  className="inline-flex items-center gap-1 mt-3 text-xs font-semibold text-amber-800 hover:underline"
                >
                  Back to map
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ══ STEP 4: ALERTS ══ */}
      <div id="alerts">
        <EmailOptIn />
      </div>

      <footer className="bg-white border-t border-gray-200 px-4 md:px-6 py-6">
        <div className="max-w-screen-xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#2563EB] rounded-md flex items-center justify-center">
              <Shield size={12} className="text-white" />
            </div>
            <span className="text-sm font-semibold text-gray-900">LYL Map</span>
          </div>
          <span className="text-xs text-gray-500">
            WCAG 2.1 AA · 5-Layer Compliance Stack
          </span>
          <a
            href="https://www.loveyourlongevity.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-gray-500 hover:text-gray-700 transition-colors inline-flex items-center gap-1"
          >
            Privacy Policy <ExternalLink size={10} />
          </a>
        </div>
      </footer>

      <style jsx global>{`
        .state-pulse-ring {
          animation: state-ring-pulse 1.4s ease-in-out infinite;
        }
        @keyframes state-ring-pulse {
          0% {
            opacity: 1;
            transform: scale(1);
          }
          50% {
            opacity: 0.4;
            transform: scale(1.06);
          }
          100% {
            opacity: 1;
            transform: scale(1);
          }
        }
      `}</style>
    </div>
  );
}
