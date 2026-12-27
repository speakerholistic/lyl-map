'use client';

/**
 * The map itself, drawn with Leaflet (open source) on OpenStreetMap tiles.
 *
 * No key or account is needed. Leaflet is served from this site's own files
 * (public/vendor/leaflet). Pins are painted on a canvas so that thousands can
 * be shown at once without slowing the page down.
 */
import { useState, useCallback, useEffect, useRef } from 'react';
import type { Property } from '@/data/mockProperties';
import type { LayerId, LayerData } from '@/data/layerTypes';
import type { StateBounds } from '@/data/stateBounds';

/** Where the map should move: fit `bounds` when given, otherwise center + zoom. */
export interface FocusTarget {
  lat: number;
  lng: number;
  zoom: number;
  bounds?: StateBounds;
}

interface Props {
  properties: Property[];
  onPinClick: (property: Property) => void;
  selectedId: string | null;
  activeLayers: Set<LayerId>;
  layerData: LayerData;
  onReset: () => void;
  /** When set, the map moves to this location */
  focusTarget?: FocusTarget | null;
}

/* Leaflet is loaded at run time from our own files, so it has no TypeScript types here. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type LeafletLib = any;
type LeafletMap = any;
type LeafletLayer = any;

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const HOME_VIEW = { lat: 39.5, lng: -98.35, zoom: 4 };
/** Keeps the view on North America while still allowing Alaska, Hawaii and Canada. */
const MAX_BOUNDS: [[number, number], [number, number]] = [
  [5, -190],
  [86, -40],
];

let leafletPromise: Promise<LeafletLib> | null = null;

function loadLeaflet(): Promise<LeafletLib> {
  const w = window as any;
  if (w.L) return Promise.resolve(w.L);
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = `${BASE_PATH}/vendor/leaflet/leaflet.css`;
      document.head.appendChild(css);
      const script = document.createElement('script');
      script.src = `${BASE_PATH}/vendor/leaflet/leaflet.js`;
      script.async = true;
      script.onload = () => (w.L ? resolve(w.L) : reject(new Error('Map library missing')));
      script.onerror = () => {
        leafletPromise = null;
        reject(new Error('Map library failed to load'));
      };
      document.head.appendChild(script);
    });
  }
  return leafletPromise;
}

/**
 * A canvas marker that can be a circle, triangle or octagon, so the three
 * statuses differ by shape as well as by color.
 */
function defineShapeMarker(L: LeafletLib) {
  if (L.ShapeMarker) return;
  L.Canvas.include({
    _updateShapeMarker(layer: any) {
      if (!this._drawing || layer._empty()) return;
      const p = layer._point;
      const ctx = this._ctx;
      const r = Math.max(Math.round(layer._radius), 1);
      const shape = layer.options.shape;
      ctx.beginPath();
      if (shape === 'triangle') {
        ctx.moveTo(p.x, p.y - r);
        ctx.lineTo(p.x + r * 1.1, p.y + r * 0.85);
        ctx.lineTo(p.x - r * 1.1, p.y + r * 0.85);
        ctx.closePath();
      } else if (shape === 'octagon') {
        const k = r * 0.42;
        ctx.moveTo(p.x - k, p.y - r);
        ctx.lineTo(p.x + k, p.y - r);
        ctx.lineTo(p.x + r, p.y - k);
        ctx.lineTo(p.x + r, p.y + k);
        ctx.lineTo(p.x + k, p.y + r);
        ctx.lineTo(p.x - k, p.y + r);
        ctx.lineTo(p.x - r, p.y + k);
        ctx.lineTo(p.x - r, p.y - k);
        ctx.closePath();
      } else {
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2, false);
      }
      this._fillStroke(ctx, layer);
      if (shape === 'circle') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.4, 0, Math.PI * 2, false);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    },
  });
  L.ShapeMarker = L.CircleMarker.extend({
    _updatePath(this: any) {
      this._renderer._updateShapeMarker(this);
    },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface PinLook {
  shape: 'circle' | 'triangle' | 'octagon';
  color: string;
  label: string;
  rank: number;
}

function pinLook(p: Property): PinLook {
  if (p.detail?.unrated)
    return { shape: 'circle', color: '#2563eb', label: '● Location only, not rated', rank: 0 };
  if (p.status === 'critical')
    return { shape: 'octagon', color: '#dc2626', label: '⬡ Serious Violations', rank: 3 };
  if (p.status === 'warning')
    return { shape: 'triangle', color: '#ca8a04', label: '▲ Safety Issues Found', rank: 2 };
  return { shape: 'circle', color: '#16a34a', label: '● Clean Record', rank: 1 };
}

/** Smaller pins when zoomed out, so a whole state is readable; full size up close. */
function baseRadius(zoom: number): number {
  if (zoom <= 5) return 5;
  if (zoom === 6) return 6.5;
  if (zoom === 7) return 8;
  if (zoom === 8) return 9.5;
  return 11;
}

function pinStyle(look: PinLook, selected: boolean, zoom = 9) {
  return {
    radius: selected ? Math.max(baseRadius(zoom) + 4, 13) : baseRadius(zoom),
    fillColor: look.color,
    fillOpacity: 1,
    color: selected ? '#111827' : '#ffffff',
    weight: selected ? 3 : 1.5,
  };
}

type TipLine = { text: string; color?: string; bold?: boolean };

/** Ring colours for the Regulatory layer: a darker ring means more citations. */
const CITATION_RING: Record<string, string> = {
  active_enforcement: '#9a3412',
  corrective_plan: '#ea580c',
  pending_review: '#fb923c',
};

function tip(title: string, lines: TipLine[]): string {
  const rows = lines
    .map(
      (l) =>
        `<div style="color:${l.color ?? '#4b5563'};${l.bold ? 'font-weight:600;' : ''}">${escapeHtml(l.text)}</div>`
    )
    .join('');
  return `<div class="lyl-tip"><div style="font-weight:600;color:#111827;margin-bottom:2px">${escapeHtml(title)}</div>${rows}</div>`;
}

function svgUri(svg: string) {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const MEDICAL = {
  hospital: {
    label: '✛ Acute Hospital',
    color: '#DC2626',
    icon: svgUri(
      `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><rect x="1" y="1" width="20" height="20" rx="3" fill="#EF4444" stroke="white" stroke-width="1.5"/><rect x="9" y="4" width="4" height="14" fill="white"/><rect x="4" y="9" width="14" height="4" fill="white"/></svg>`
    ),
  },
  home_health: {
    label: '⌂ Home Health Agency',
    color: '#2563EB',
    icon: svgUri(
      `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><polygon points="11,1 21,10 18,10 18,21 4,21 4,10 1,10" fill="#3B82F6" stroke="white" stroke-width="1.5"/><rect x="8" y="14" width="6" height="7" fill="white"/></svg>`
    ),
  },
  hospice: {
    label: '♥ Hospice Provider',
    color: '#9333EA',
    icon: svgUri(
      `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><path d="M11,19 C11,19 2,13 2,7.5 C2,4.5 4.4,2.5 7.5,2.5 C9.2,2.5 10.4,3.3 11,4.4 C11.6,3.3 12.8,2.5 14.5,2.5 C17.6,2.5 20,4.5 20,7.5 C20,13 11,19 11,19Z" fill="#A855F7" stroke="white" stroke-width="1.5"/></svg>`
    ),
  },
} as const;

const TOOLTIP = { direction: 'top', offset: [0, -10], opacity: 1, sticky: false } as const;

export default function ComplianceMapCanvas({
  properties,
  onPinClick,
  selectedId,
  activeLayers,
  layerData,
  onReset,
  focusTarget,
}: Props) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<LeafletLib | null>(null);
  const rendererRef = useRef<any>(null);
  const pinLayerRef = useRef<LeafletLayer | null>(null);
  const overlayLayerRef = useRef<LeafletLayer | null>(null);
  const pinsRef = useRef(new Map<string, { marker: any; look: PinLook }>());
  const ringLayerRef = useRef<LeafletLayer | null>(null);
  /** rings drawn round pins by the Regulatory and Ownership layers */
  const ringsRef = useRef<Array<{ marker: any; extra: number }>>([]);
  /** extra lines those layers add to a pin's label */
  const ringNotesRef = useRef(new Map<string, TipLine[]>());
  const selectedRef = useRef<string | null>(null);
  const onPinClickRef = useRef(onPinClick);
  onPinClickRef.current = onPinClick;

  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [locating, setLocating] = useState(false);

  // ── Create the map once ───────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled || !holderRef.current || mapRef.current) return;
        defineShapeMarker(L);
        leafletRef.current = L;
        const map = L.map(holderRef.current, {
          center: [HOME_VIEW.lat, HOME_VIEW.lng],
          zoom: HOME_VIEW.zoom,
          minZoom: 3,
          maxZoom: 18,
          maxBounds: MAX_BOUNDS,
          maxBoundsViscosity: 0.8,
          zoomControl: false,
          preferCanvas: true,
          // Scrolling the page should not zoom the map by accident: the wheel
          // only zooms after the visitor clicks on the map.
          scrollWheelZoom: false,
        });
        L.control.zoom({ position: 'bottomleft' }).addTo(map);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          className: 'lyl-tiles',
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
        }).addTo(map);
        map.on('click', () => map.scrollWheelZoom.enable());
        // Resize the pins to suit the new zoom level
        map.on('zoomend', () => {
          const zoom = map.getZoom();
          pinsRef.current.forEach(({ marker, look }, id) => {
            marker.setRadius(pinStyle(look, id === selectedRef.current, zoom).radius);
          });
          ringsRef.current.forEach(({ marker, extra }) => marker.setRadius(baseRadius(zoom) + extra));
        });
        map.on('mouseout', () => map.scrollWheelZoom.disable());

        rendererRef.current = L.canvas({ padding: 0.5, tolerance: 6 });
        overlayLayerRef.current = L.layerGroup().addTo(map);
        ringLayerRef.current = L.layerGroup().addTo(map);
        pinLayerRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;
        (window as any).__lylMap = map;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // ── Keep the map sized to its box ─────────────────────────────────────────
  useEffect(() => {
    if (!ready || !holderRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => mapRef.current?.invalidateSize());
    observer.observe(holderRef.current);
    return () => observer.disconnect();
  }, [ready]);

  // ── Pins ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    const L = leafletRef.current;
    const group = pinLayerRef.current;
    if (!ready || !L || !group) return;
    group.clearLayers();
    pinsRef.current.clear();

    // Draw the most serious records last so they sit on top
    const ordered = properties
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => ({ p, look: pinLook(p) }))
      .sort((a, b) => a.look.rank - b.look.rank);

    for (const { p, look } of ordered) {
      const selected = p.id === selectedRef.current;
      const marker = new L.ShapeMarker([p.lat, p.lng], {
        renderer: rendererRef.current,
        shape: look.shape,
        bubblingMouseEvents: false,
        ...pinStyle(look, selected, mapRef.current?.getZoom()),
      });
      marker.bindTooltip(
        () =>
          tip(p.name, [
            {
              text: p.detail?.unrated
                ? `${p.city}, ${p.state}`
                : `${p.city}, ${p.state} · ${p.citationCount} citation${p.citationCount !== 1 ? 's' : ''}`,
            },
            { text: look.label, color: look.color === '#ca8a04' ? '#b45309' : look.color, bold: true },
            ...(ringNotesRef.current.get(p.id) ?? []),
          ]),
        TOOLTIP
      );
      marker.on('click', () => onPinClickRef.current(p));
      marker.addTo(group);
      pinsRef.current.set(p.id, { marker, look });
    }
    const current = selectedRef.current ? pinsRef.current.get(selectedRef.current) : undefined;
    current?.marker.bringToFront();
  }, [ready, properties]);

  // ── Regulatory and Ownership layers: rings round the pins ─────────────────
  const citationRecords = layerData.regulatory;
  const ownerGroups = layerData.ownership;
  useEffect(() => {
    const L = leafletRef.current;
    const group = ringLayerRef.current;
    if (!ready || !L || !group) return;
    group.clearLayers();
    ringsRef.current = [];
    ringNotesRef.current = new Map();
    const zoom = mapRef.current?.getZoom() ?? 9;
    const note = (id: string, line: TipLine) => {
      const lines = ringNotesRef.current.get(id) ?? [];
      lines.push(line);
      ringNotesRef.current.set(id, lines);
    };
    const ring = (id: string, color: string, extra: number, weight: number) => {
      const pin = pinsRef.current.get(id);
      if (!pin) return;
      const marker = L.circleMarker(pin.marker.getLatLng(), {
        renderer: rendererRef.current,
        radius: baseRadius(zoom) + extra,
        fill: false,
        color,
        weight,
        opacity: 1,
        interactive: false,
      }).addTo(group);
      ringsRef.current.push({ marker, extra });
    };

    if (activeLayers.has('regulatory')) {
      for (const record of citationRecords ?? []) {
        if (!pinsRef.current.has(record.propertyId)) continue;
        const color = CITATION_RING[record.status] ?? CITATION_RING.pending_review;
        ring(record.propertyId, color, 3.5, 3);
        note(record.propertyId, {
          text: `Regulatory: ${record.violationCount} citation${record.violationCount !== 1 ? 's' : ''} on record`,
          color: '#9a3412',
          bold: true,
        });
      }
    }

    if (activeLayers.has('ownership')) {
      const both = activeLayers.has('regulatory');
      for (const chain of ownerGroups ?? []) {
        for (const id of chain.propertyIds) {
          if (!pinsRef.current.has(id)) continue;
          ring(id, chain.accentColor, both ? 7.5 : 4, 3);
          note(id, {
            text: `Owner: ${chain.chainName} (${chain.portfolioSize} homes in this state)`,
            color: '#6d28d9',
            bold: true,
          });
        }
      }
    }
  }, [ready, properties, activeLayers, citationRecords, ownerGroups]);

  // ── Selected pin: highlight it and move the map to it ─────────────────────
  useEffect(() => {
    if (!ready) return;
    const previous = selectedRef.current ? pinsRef.current.get(selectedRef.current) : undefined;
    if (previous) {
      const zoom = mapRef.current?.getZoom();
      previous.marker.setStyle(pinStyle(previous.look, false, zoom));
      previous.marker.setRadius(pinStyle(previous.look, false, zoom).radius);
    }
    selectedRef.current = selectedId;
    const next = selectedId ? pinsRef.current.get(selectedId) : undefined;
    if (next) {
      const map = mapRef.current;
      map.setView(next.marker.getLatLng(), Math.max(map.getZoom(), 13));
      next.marker.setStyle(pinStyle(next.look, true, map.getZoom()));
      next.marker.setRadius(pinStyle(next.look, true, map.getZoom()).radius);
      next.marker.bringToFront();
    }
  }, [ready, selectedId]);

  // ── Move to a state, province or city ─────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !focusTarget) return;
    const b = focusTarget.bounds;
    if (b) {
      map.fitBounds(
        [
          [b.south, b.west],
          [b.north, b.east],
        ],
        { padding: [24, 24] }
      );
    } else {
      map.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom);
    }
  }, [ready, focusTarget]);

  // ── Extra overlays chosen in the Map Layers panel ─────────────────────────
  useEffect(() => {
    const L = leafletRef.current;
    const group = overlayLayerRef.current;
    if (!ready || !L || !group) return;
    group.clearLayers();

    if (activeLayers.has('mobility')) {
      for (const zone of layerData.mobility ?? []) {
        const color =
          zone.deconditioningScore > 70
            ? '#EF4444'
            : zone.deconditioningScore > 50
              ? '#F59E0B'
              : '#10B981';
        L.circleMarker([Number(zone.lat), Number(zone.lng)], {
          renderer: rendererRef.current,
          radius: 9,
          fillColor: color,
          fillOpacity: 0.7,
          color: '#ffffff',
          weight: 2,
        })
          .bindTooltip(
            tip(zone.countyName, [
              { text: `Fall & Mobility Risk Score: ${zone.deconditioningScore}/100`, color, bold: true },
              {
                text: `${zone.pctOver65}% age 65+ · ${zone.pctMobilityLimited}% with mobility challenges`,
              },
            ]),
            TOOLTIP
          )
          .addTo(group);
      }
    }

    if (activeLayers.has('geographic')) {
      for (const cluster of layerData.geographic ?? []) {
        const hasCritical = cluster.criticalCount > 0;
        const icon = L.divIcon({
          className: '',
          iconSize: [40, 40],
          iconAnchor: [20, 20],
          html: `<div style="width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(8,145,178,0.2);border:1.5px ${hasCritical ? 'dashed #DC2626' : 'solid #0891B2'};color:#0E7490;font:700 13px system-ui,sans-serif">${escapeHtml(cluster.count)}</div>`,
        });
        L.marker([Number(cluster.lat), Number(cluster.lng)], { icon, interactive: true, keyboard: false })
          .bindTooltip(
            tip('Density Cluster', [
              { text: `${cluster.count} care homes in region` },
              {
                text: `${cluster.criticalCount} critical violations`,
                color: hasCritical ? '#DC2626' : undefined,
              },
            ]),
            TOOLTIP
          )
          .addTo(group);
      }
    }

    if (activeLayers.has('medical')) {
      for (const provider of layerData.medical ?? []) {
        const kind = MEDICAL[provider.providerType as keyof typeof MEDICAL] ?? MEDICAL.hospice;
        const icon = L.icon({ iconUrl: kind.icon, iconSize: [24, 24], iconAnchor: [12, 12] });
        const lines: Array<{ text: string; color?: string; bold?: boolean }> = [
          {
            text: `${provider.city}, ${provider.state}${provider.county ? ` · ${provider.county}` : ''}`,
          },
          { text: kind.label, color: kind.color, bold: true },
        ];
        if (provider.nonprofit) lines.push({ text: 'Non-Profit Provider', color: '#059669' });
        L.marker([Number(provider.lat), Number(provider.lng)], { icon, keyboard: false })
          .bindTooltip(tip(provider.name, lines), TOOLTIP)
          .addTo(group);
      }
    }
  }, [ready, activeLayers, layerData]);

  // ── Buttons on top of the map ─────────────────────────────────────────────
  const goHome = useCallback(() => {
    mapRef.current?.setView([HOME_VIEW.lat, HOME_VIEW.lng], HOME_VIEW.zoom);
  }, []);

  const handleMyLocation = useCallback(() => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        mapRef.current?.setView([pos.coords.latitude, pos.coords.longitude], 12);
        setLocating(false);
      },
      () => setLocating(false),
      { timeout: 8000 }
    );
  }, []);

  const handleReset = useCallback(() => {
    onReset();
    goHome();
  }, [goHome, onReset]);

  const button =
    'flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold border shadow-sm whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600';

  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <div
        ref={holderRef}
        // zIndex 0 keeps the map's own layers underneath the page's panels and buttons
        style={{ position: 'relative', zIndex: 0, width: '100%', height: '100%', background: '#eef2f6' }}
        role="application"
        aria-label="Map of care homes. Use the list and filters above to choose what is shown."
      />

      {failed && (
        <div className="absolute inset-0 flex items-center justify-center bg-gray-50 z-10">
          <p className="text-sm text-gray-700 px-6 text-center">
            The map could not load. Please refresh the page to try again.
          </p>
        </div>
      )}

      {ready && (
        <div
          className="absolute right-3 flex flex-col items-end gap-1.5"
          style={{ bottom: 30, zIndex: 20 }}
        >
          <button
            onClick={handleMyLocation}
            disabled={locating}
            title="Zoom to my location"
            className={`${button} bg-white border-gray-300 text-gray-700 ${locating ? 'opacity-70' : ''}`}
          >
            <span aria-hidden="true">📍</span>
            {locating ? 'Locating…' : 'My Location'}
          </button>
          <button
            onClick={goHome}
            title="Zoom out to see the whole country"
            className={`${button} bg-blue-50 border-blue-300 text-blue-700`}
          >
            <span aria-hidden="true">🗺</span>
            Zoom Out
          </button>
          {selectedId && (
            <button
              onClick={handleReset}
              title="Deselect care home and reset view"
              className={`${button} bg-orange-50 border-orange-200 text-orange-700`}
            >
              <span aria-hidden="true">↺</span>
              Reset View
            </button>
          )}
        </div>
      )}
    </div>
  );
}
