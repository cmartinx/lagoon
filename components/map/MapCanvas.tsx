'use client';

import html2canvas from 'html2canvas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnyLayer, GeoJSONSource, Map as MapBoxMap, RasterTileSource } from 'mapbox-gl';

import { CoordinateDisplay } from '@/components/map/CoordinateDisplay';
import { CompassBar } from '@/components/map/CompassBar';
import { LayerToolbar } from '@/components/map/controls/LayerToolbar';
import { ReplayTimeline } from '@/components/map/controls/ReplayTimeline';
import { TacticalPresets } from '@/components/map/controls/TacticalPresets';
import { MotionTracker } from '@/components/map/MotionTracker';
import { ThreatPips } from '@/components/map/ThreatPips';
import { mapLayerConfigs } from '@/components/map/layers';
import { buildEventColumns } from '@/components/map/eventColumns';
import type { LayerConfig, LayerToggleKey } from '@/components/map/layers/types';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useMapLayers } from '@/hooks/useMapLayers';
import { layerCategories, type LayerCategory } from '@/lib/layers/categories';
import { layerZoomConfigById, type LayerZoomConfig } from '@/lib/layers/zoom-config';
import { useDataStore } from '@/lib/store/data-store';
import { loadPreferences, savePreferences } from '@/lib/state/layer-preferences';
import { chokepointsFeatureCollection, tradeRoutesFeatureCollection } from '@/lib/data/trade-routes';
import { computeChokepointStatus, tradeGeoWithStress } from '@/lib/data/trade-stress';
import { nightPolygon } from '@/lib/geo/sun';
import { formatChange, formatQuote, getCachedQuote } from '@/hooks/useCommodityPrices';
import type { CommodityId } from '@/lib/data/trade-routes';
import { cn, toNumber } from '@/lib/utils';
import type { ViewMode } from '@/lib/view-mode';

const mapToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? '';

interface MapCanvasProps {
  viewMode: ViewMode;
  interactive?: boolean;
  onMapReadyChange?: (ready: boolean) => void;
  desiredView?: { lat: number; lng: number; zoom: number } | null;
  onViewStateChange?: (view: { lat: number; lng: number; zoom: number }) => void;
  onActiveLayersChange?: (layers: LayerToggleKey[]) => void;
  panelOpen?: boolean;
  onMapIntelSelect?: (data: {
    id: string;
    title: string;
    source: string;
    timestamp: string;
    description: string;
    layer?: string;
    facts?: Array<{ label: string; value: string }>;
    link?: string;
    lat?: number;
    lng?: number;
  }) => void;
  onOpenOpsAtCenter?: (target: { lat: number; lng: number; radiusKm: number; label?: string }) => void;
  onCameraSelect?: (camera: MapCameraSelection) => void;
  onChokepointSelect?: (chokepointId: string) => void;
  // Lets the page switch a layer on from outside the map (e.g. opening the camera browser).
  requestedLayer?: { key: LayerToggleKey; nonce: number } | null;
  onLayerInteracted?: () => void;
  // Landing mode: the same globe, slowly turning, satellite-dark, with the tactical labels and HUD put away.
  cinematic?: boolean;
}

interface CriticalEvent {
  id: string;
  lat: number;
  lng: number;
  alertLevel: 'critical' | 'warning';
  shortLabel: string;
}

interface RadarFrame {
  time: number;
  path: string;
}

const ALL_LAYER_KEYS: LayerToggleKey[] = [
  'conflicts',
  'earthquakes',
  'fires',
  'outbreaks',
  'flights',
  'weather-alerts',
  'news-events',
  'gdelt-conflict',
  'gdelt-unrest',
  'gdelt-disaster',
  'gdelt-breaking',
  'gdacs-disasters',
  'maritime',
  'cameras',
  'volcanoes',
  'jamming',
  'internet-outages',
  'aurora',
  'cables',
  'bases',
  'nuclear',
  'pipelines',
  'satellite',
  'radar',
  'aqi',
  'radiation',
  'scanners',
  'flood',
  'power',
  'border-wait',
  'trade-routes',
];

const OPACITY_KEYS = [
  'circle-opacity',
  'line-opacity',
  'fill-opacity',
  'heatmap-opacity',
  'icon-opacity',
  'text-opacity',
  'raster-opacity',
] as const;

const CATEGORY_BY_SHORTCUT = Object.fromEntries(
  layerCategories.map((category) => [Number(category.shortcut), category.id]),
) as Record<number, LayerCategory['id']>;

const REPLAY_LAYER_IDS = new Set<LayerToggleKey>(['fires', 'earthquakes', 'conflicts']);
const REPLAY_WINDOW_MS = 24 * 60 * 60_000;
const CONNECTION_SOURCE_ID = 'lagoon-connections-source';
const CONNECTION_LAYER_ID = 'lagoon-connection-lines';


function buildDefaultToggles(isMobile = false): Record<LayerToggleKey, boolean> {
  const toggles = Object.fromEntries(ALL_LAYER_KEYS.map((key) => [key, false])) as Record<LayerToggleKey, boolean>;

  for (const category of layerCategories) {
    for (const layer of category.layers) {
      toggles[layer.id] = isMobile ? Boolean(layer.mobileDefaultOn) : layer.defaultOn;
    }
  }

  return toggles;
}

function buildTogglesFromActiveLayers(activeLayers: LayerToggleKey[]) {
  const next = Object.fromEntries(ALL_LAYER_KEYS.map((key) => [key, false])) as Record<LayerToggleKey, boolean>;
  for (const layer of activeLayers) {
    if (layer in next) {
      next[layer] = true;
    }
  }
  return next;
}

function parseDateTimeToMs(date: string, time?: string): number | null {
  if (!date) return null;
  const normalizedTime = (time ?? '').replace(':', '').padStart(4, '0').slice(0, 4);
  const hh = normalizedTime.slice(0, 2);
  const mm = normalizedTime.slice(2, 4);
  const parsed = Date.parse(`${date}T${hh}:${mm}:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFeatureTimestamp(feature: GeoJSON.Feature): number | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const layerId = String(props.layerId ?? '');

  if (layerId === 'earthquakes') {
    const quakeMs = toNumber(props.time, Number.NaN);
    return Number.isFinite(quakeMs) ? quakeMs : null;
  }

  if (layerId === 'fires') {
    const date = String(props.date ?? props.acq_date ?? '');
    const time = String(props.time ?? props.acq_time ?? '');
    const fireMs = parseDateTimeToMs(date, time);
    if (fireMs) return fireMs;
  }

  if (layerId === 'conflicts') {
    const date = String(props.date ?? props.event_date ?? '');
    const conflictMs = parseDateTimeToMs(date, '1200');
    if (conflictMs) return conflictMs;
  }

  const candidates: unknown[] = [
    props.timestamp,
    props.publishedAt,
    props.updatedAt,
    props.observedAt,
    props.date,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string' && candidate.trim()) {
      const parsed = Date.parse(candidate);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function filterReplayFeatures(
  features: GeoJSON.Feature[],
  replayCursorMs: number,
  replayStartMs: number,
): GeoJSON.Feature[] {
  return features.filter((feature) => {
    const layerId = String(feature.properties?.layerId ?? '') as LayerToggleKey;
    if (!REPLAY_LAYER_IDS.has(layerId)) return true;

    const eventMs = parseFeatureTimestamp(feature);
    if (eventMs == null) {
      return true;
    }
    return eventMs >= replayStartMs && eventMs <= replayCursorMs;
  });
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function distanceKm(aLng: number, aLat: number, bLng: number, bLat: number) {
  const earthRadiusKm = 6371;
  const dLat = toRadians(bLat - aLat);
  const dLng = toRadians(bLng - aLng);
  const lat1 = toRadians(aLat);
  const lat2 = toRadians(bLat);

  const haversine =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);

  return 2 * earthRadiusKm * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function asPointFeature(feature: GeoJSON.Feature) {
  if (feature.geometry.type !== 'Point') return null;
  const [lng, lat] = feature.geometry.coordinates;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { lng, lat };
}

function getVisualTypeForLayer(layerId: string) {
  if (layerId === 'earthquakes') return 'earthquake';
  if (layerId === 'conflicts') return 'conflict';
  if (layerId === 'fires') return 'fire';
  if (layerId === 'volcanoes') return 'volcano';
  if (layerId === 'outbreaks') return 'outbreak';
  if (layerId === 'internet-outages') return 'internet-outage';
  if (layerId === 'nuclear') return 'nuclear';
  return null;
}


function buildMilitaryGrid(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];

  for (let lng = -180; lng <= 180; lng += 10) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [lng, -85],
          [lng, 85],
        ],
      },
      properties: {
        label: `${Math.abs(lng)}°${lng >= 0 ? 'E' : 'W'}`,
      },
    });
  }

  for (let lat = -80; lat <= 80; lat += 10) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-180, lat],
          [180, lat],
        ],
      },
      properties: {
        label: `${Math.abs(lat)}°${lat >= 0 ? 'N' : 'S'}`,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

function getLayerOpacityPaintValue(layer: LayerConfig, key: (typeof OPACITY_KEYS)[number]) {
  const value = layer.paint[key];
  return typeof value === 'number' ? value : 1;
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatRelativeMinutes(fromTs: number) {
  const diffMs = Date.now() - fromTs;
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'Just now';
  const minutes = Math.max(1, Math.round(diffMs / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}


const COLUMN_SOURCE_ID = 'lagoon-event-columns';
const RING_SOURCE_ID = 'lagoon-event-rings';
const CINEMATIC_SATELLITE_ID = 'lagoon-cinematic-satellite';

// Columns, their ripple rings and the landing-mode satellite layer, all native to the map.
function addEventColumnLayers(map: MapBoxMap) {
  const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  const firstSymbol = map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id;

  if (!map.getSource(CINEMATIC_SATELLITE_ID)) {
    map.addSource(CINEMATIC_SATELLITE_ID, { type: 'raster', url: 'mapbox://mapbox.satellite', tileSize: 256 });
    map.addLayer(
      {
        id: CINEMATIC_SATELLITE_ID,
        type: 'raster',
        source: CINEMATIC_SATELLITE_ID,
        paint: {
          'raster-opacity': 0,
          'raster-opacity-transition': { duration: 1100, delay: 0 },
          // Dimmed and desaturated so it sits in the graphite palette instead of reading as a photo.
          'raster-brightness-max': 0.3,
          'raster-saturation': -0.6,
          'raster-contrast': 0.1,
        },
      } as AnyLayer,
      firstSymbol,
    );
  }

  // Every flat event dot lies on the surface instead of facing the screen, so it foreshortens with the globe.
  for (const config of mapLayerConfigs) {
    if (config.type === 'circle' && map.getLayer(config.id)) {
      map.setPaintProperty(config.id, 'circle-pitch-alignment', 'map');
    }
  }

  map.addSource(RING_SOURCE_ID, { type: 'geojson', data: empty });
  map.addLayer({
    id: RING_SOURCE_ID,
    type: 'circle',
    source: RING_SOURCE_ID,
    paint: {
      'circle-pitch-alignment': 'map',
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': 1.4,
      'circle-radius': 4,
      'circle-stroke-opacity': 0,
    },
  } as AnyLayer);

  map.addSource(COLUMN_SOURCE_ID, { type: 'geojson', data: empty });
  map.addLayer({
    id: COLUMN_SOURCE_ID,
    type: 'fill-extrusion',
    source: COLUMN_SOURCE_ID,
    paint: {
      'fill-extrusion-color': ['get', 'color'],
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.95,
      'fill-extrusion-vertical-gradient': false,
      // Lit from within, so a column reads as light on the night side and never as a grey pipe.
      'fill-extrusion-emissive-strength': 1,
      'fill-extrusion-ambient-occlusion-intensity': 0,
    },
  } as AnyLayer);
}


function safeSetPaint(map: MapBoxMap, layerId: string, property: string, value: unknown) {
  if (!map.getLayer(layerId)) return;
  try {
    map.setPaintProperty(layerId, property as any, value as any);
  } catch {
    // Ignore paint properties unsupported by a given layer.
  }
}

// Fields that are plumbing or already shown elsewhere on the intel card.
const INTEL_HIDDEN_KEYS = new Set([
  'layerId', 'sourceId', 'source', 'title', 'name', 'place', 'color', 'id', 'url', 'link', 'imageUrl', 'snapshot',
  'embed', 'icon', 'cluster', 'cluster_id', 'point_count', 'point_count_abbreviated', 'refreshSeconds', 'sample',
]);

const INTEL_LABELS: Record<string, string> = {
  eventType: 'Event type', fatalities: 'Fatalities', magnitude: 'Magnitude', depth: 'Depth (km)', frp: 'Fire radiative power',
  confidence: 'Confidence', vesselName: 'Vessel', vesselType: 'Vessel type', speed: 'Speed', heading: 'Heading',
  aisOff: 'Stationary', callsign: 'Callsign', altitude: 'Altitude', country: 'Country', location: 'Location',
  notes: 'Notes', time: 'Time', date: 'Date', lastUpdated: 'Last updated', badRatio: 'Jamming ratio', level: 'Level',
};

function tradeQuoteLine(commodity: string): string {
  const quote = getCachedQuote(commodity as CommodityId);
  if (!quote) return '';
  return `<div class="tac-popup-meta">${escapeHtml(quote.name)}: ${escapeHtml(formatQuote(quote))} ${escapeHtml(formatChange(quote.changePct))}</div>`;
}

function intelLabel(key: string): string {
  if (INTEL_LABELS[key]) return INTEL_LABELS[key];
  const spaced = key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function intelValue(key: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    // Epoch milliseconds read better as a date.
    if (value > 946_684_800_000 && value < 4_102_444_800_000) return new Date(value).toISOString().replace('T', ' ').slice(0, 16) + 'Z';
    return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  const text = String(value);
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

function intelFacts(props: Record<string, unknown>): Array<{ label: string; value: string }> {
  return Object.entries(props)
    .filter(([key, value]) => !INTEL_HIDDEN_KEYS.has(key) && value !== null && value !== undefined && value !== '')
    .filter(([, value]) => typeof value !== 'object')
    .slice(0, 14)
    .map(([key, value]) => ({ label: intelLabel(key), value: intelValue(key, value) }));
}

// Use the event's own time when it has one; "now" only as a last resort.
function intelTimestamp(props: Record<string, unknown>): string {
  for (const key of ['time', 'timestamp', 'date', 'lastUpdated', 'updated']) {
    const raw = props[key];
    if (typeof raw !== 'number' && typeof raw !== 'string') continue;
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() > 2000) return parsed.toISOString();
  }
  return new Date().toISOString();
}

// Graphite basemap. Land must sit clearly above water in brightness or the continents disappear;
// coastlines and borders carry the green accent so geography reads at a glance.
const BASEMAP = {
  water: '#070909',
  land: '#1b1f1e',
  landAlt: '#222726',
  border: 'rgba(52, 211, 153, 0.55)',
  borderMinor: 'rgba(52, 211, 153, 0.26)',
  coast: 'rgba(110, 231, 183, 0.5)',
  road: 'rgba(255, 255, 255, 0.07)',
  label: '#b9c4bf',
  labelMajor: '#e4ebe8',
  halo: 'rgba(5, 7, 7, 0.9)',
};

function applyTacticalBasemapStyle(map: MapBoxMap) {
  const style = map.getStyle();
  const layers = style.layers ?? [];

  for (const layer of layers) {
    const id = layer.id.toLowerCase();

    // In Mapbox's dark style the land itself is the background layer; water is drawn on top of it.
    if (layer.type === 'background') {
      safeSetPaint(map, layer.id, 'background-color', BASEMAP.land);
      continue;
    }

    if (layer.type === 'fill' && /(water|ocean|lake|river|stream)/.test(id)) {
      safeSetPaint(map, layer.id, 'fill-color', BASEMAP.water);
      safeSetPaint(map, layer.id, 'fill-opacity', 1);
      continue;
    }

    if (layer.type === 'line' && /(waterway|river|stream)/.test(id)) {
      safeSetPaint(map, layer.id, 'line-color', BASEMAP.water);
      continue;
    }

    if (layer.type === 'fill' && /(land|landcover|landuse|park|national)/.test(id)) {
      safeSetPaint(map, layer.id, 'fill-color', BASEMAP.landAlt);
      safeSetPaint(map, layer.id, 'fill-opacity', 0.55);
      continue;
    }

    if (layer.type === 'line' && /(admin|boundary|country|state)/.test(id)) {
      const major = /admin-0|country/.test(id) && !/bg/.test(id);
      safeSetPaint(map, layer.id, 'line-color', major ? BASEMAP.border : BASEMAP.borderMinor);
      safeSetPaint(map, layer.id, 'line-opacity', major ? 0.9 : 0.6);
      safeSetPaint(map, layer.id, 'line-width', major ? 0.9 : 0.5);
      continue;
    }

    if (layer.type === 'line' && /(road|bridge|tunnel|street|motorway|trunk)/.test(id)) {
      safeSetPaint(map, layer.id, 'line-color', BASEMAP.road);
      continue;
    }

    if (layer.type === 'symbol' && /(label|place|settlement|city|state|country|continent|water|marine|poi)/.test(id)) {
      const major = /(country|continent|state)/.test(id);
      const water = /(water|marine)/.test(id);
      safeSetPaint(map, layer.id, 'text-color', water ? 'rgba(110, 231, 183, 0.4)' : major ? BASEMAP.labelMajor : BASEMAP.label);
      safeSetPaint(map, layer.id, 'text-opacity', water ? 0.8 : major ? 0.85 : 0.7);
      safeSetPaint(map, layer.id, 'text-halo-color', BASEMAP.halo);
      safeSetPaint(map, layer.id, 'text-halo-width', 1.2);
      safeSetPaint(map, layer.id, 'icon-opacity', 0.45);
    }
  }

  // Coastline stroke from the style's own water polygons, placed under labels and data layers.
  try {
    if (!map.getLayer('lagoon-coastline') && map.getSource('composite')) {
      const firstSymbol = layers.find((layer) => layer.type === 'symbol')?.id;
      map.addLayer(
        {
          id: 'lagoon-coastline',
          type: 'line',
          source: 'composite',
          'source-layer': 'water',
          paint: {
            'line-color': BASEMAP.coast,
            'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.5, 5, 0.9, 10, 1.2],
            'line-opacity': 0.75,
            'line-blur': 0.4,
          },
        },
        firstSymbol,
      );
    }
  } catch (error) {
    console.warn('[MAP] coastline layer skipped —', error instanceof Error ? error.message : error);
  }

  // Atmosphere and space around the map globe, matched to the landing globe.
  try {
    map.setFog({
      color: 'rgb(10, 22, 17)',
      'high-color': 'rgb(24, 92, 66)',
      'horizon-blend': 0.05,
      'space-color': 'rgb(5, 5, 5)',
      'star-intensity': 0.5,
    } as Parameters<MapBoxMap['setFog']>[0]);
  } catch (error) {
    console.warn('[MAP] fog skipped —', error instanceof Error ? error.message : error);
  }
}

export interface MapCameraSelection {
  id: string;
  title: string;
  lat: number;
  lng: number;
  source: string;
  imageUrl?: string;
  city?: string;
  route?: string;
  region?: string;
}

const TRADE_LAYER_IDS = ['trade-routes-glow', 'trade-routes-line', 'trade-routes-flow', 'trade-chokepoints', 'trade-chokepoint-labels'];

export function MapCanvas({
  viewMode,
  interactive = true,
  onMapReadyChange,
  desiredView,
  onViewStateChange,
  onActiveLayersChange,
  panelOpen = false,
  onMapIntelSelect,
  onOpenOpsAtCenter,
  onLayerInteracted,
  onCameraSelect,
  onChokepointSelect,
  requestedLayer,
  cinematic = false,
}: MapCanvasProps) {
  const mapboxRef = useRef<any>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapBoxMap | null>(null);
  const seenPulseRef = useRef<Set<string>>(new Set());
  const hoveredFeatureByLayerRef = useRef<Record<string, string | number | null>>({});
  const reducedMotionRef = useRef(false);
  const onViewStateChangeRef = useRef(onViewStateChange);
  const onActiveLayersChangeRef = useRef(onActiveLayersChange);
  const onMapIntelSelectRef = useRef(onMapIntelSelect);
  const onOpenOpsAtCenterRef = useRef(onOpenOpsAtCenter);
  const onCameraSelectRef = useRef(onCameraSelect);
  const tradeDashTimerRef = useRef<number | null>(null);
  const nightTimerRef = useRef<number | null>(null);
  const onChokepointSelectRef = useRef(onChokepointSelect);
  const togglesRef = useRef<Record<LayerToggleKey, boolean>>(buildDefaultToggles(false));
  const connectionDashTimerRef = useRef<number | null>(null);
  const connectionDashPhaseRef = useRef(0);
  const displayGeoRef = useRef<GeoJSON.FeatureCollection>({
    type: 'FeatureCollection',
    features: [],
  });
  const readyRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [toggles, setToggles] = useState<Record<LayerToggleKey, boolean>>(() =>
    buildDefaultToggles(typeof window !== 'undefined' && window.innerWidth < 768),
  );
  const [online, setOnline] = useState<boolean>(true);
  const [showGrid, setShowGrid] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<LayerCategory['id'] | null>(null);
  const [bearing, setBearing] = useState(0);
  const [cursor, setCursor] = useState({ lat: 0, lng: 0, zoom: 1.55 });
  const [mapCenter, setMapCenter] = useState({ lat: 22, lng: 10 });
  const [mapError, setMapError] = useState<string | null>(null);
  const [radarFrameIndex, setRadarFrameIndex] = useState(0);
  const [replayEnabled, setReplayEnabled] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayProgress, setReplayProgress] = useState(100);
  const [replayAnchorMs, setReplayAnchorMs] = useState(() => Date.now());
  const appliedDesiredViewRef = useRef<string | null>(null);

  const { geo, loading, error, refresh } = useMapLayers(20_000);
  const radar = useDataStore((state) => state.radar);
  const aqiGeo = useDataStore((state) => state.aqiGeo);
  const radiationGeo = useDataStore((state) => state.radiationGeo);
  const scannerGeo = useDataStore((state) => state.scannerGeo);
  const floodGeo = useDataStore((state) => state.floodGeo);
  const powerGeo = useDataStore((state) => state.powerGeo);
  const dotCameraGeo = useDataStore((state) => state.dotCameraGeo);

  const mergedGeo = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: [
        ...geo.features.filter((feature) => String(feature.properties?.layerId ?? '') !== 'cameras'),
        ...aqiGeo.features,
        ...radiationGeo.features,
        ...scannerGeo.features,
        ...floodGeo.features,
        ...powerGeo.features,
        ...dotCameraGeo.features,
      ],
    }),
    [
      geo.features,
      aqiGeo.features,
      radiationGeo.features,
      scannerGeo.features,
      floodGeo.features,
      powerGeo.features,
      dotCameraGeo.features,
    ],
  );

  const activeLayerKeys = useMemo(
    () =>
      (Object.entries(toggles) as Array<[LayerToggleKey, boolean]>)
        .filter(([, enabled]) => enabled)
        .map(([key]) => key),
    [toggles],
  );

  const replayCursorMs = replayAnchorMs - REPLAY_WINDOW_MS + (replayProgress / 100) * REPLAY_WINDOW_MS;
  const replayStartMs = replayAnchorMs - REPLAY_WINDOW_MS;

  const displayGeo = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!replayEnabled) {
      return mergedGeo;
    }

    return {
      type: 'FeatureCollection',
      features: filterReplayFeatures(mergedGeo.features, replayCursorMs, replayStartMs),
    };
  }, [mergedGeo, replayCursorMs, replayEnabled, replayStartMs]);

  useEffect(() => {
    displayGeoRef.current = displayGeo;
  }, [displayGeo]);

  const matchingLayerIdsByKey = useMemo(() => {
    const entries = ALL_LAYER_KEYS.map((key) => [key, mapLayerConfigs.filter((config) => config.match === key)]);
    return Object.fromEntries(entries) as Record<LayerToggleKey, LayerConfig[]>;
  }, []);

  const clickLayerIds = useMemo(() => mapLayerConfigs.map((config) => config.id), []);

  const criticalEvents = useMemo<CriticalEvent[]>(() => {
    const sourceFeatures = replayEnabled
      ? filterReplayFeatures(geo.features, replayCursorMs, replayStartMs)
      : geo.features;

    return sourceFeatures
      .flatMap((feature) => {
        if (feature.geometry.type !== 'Point') return [];

        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const layerId = String(props.layerId ?? '');
        const [lng, lat] = feature.geometry.coordinates;

        if (layerId === 'earthquakes') {
          const magnitude = toNumber(props.magnitude, 0);
          if (magnitude >= 4) {
            return [
              {
                id: String(feature.id ?? `${lat}-${lng}-${layerId}`),
                lat,
                lng,
                alertLevel: (magnitude >= 6 ? 'critical' : 'warning') as CriticalEvent['alertLevel'],
                shortLabel: `M${magnitude.toFixed(1)}`,
              },
            ];
          }
        }

        if (layerId === 'conflicts') {
          const fatalities = toNumber(props.fatalities, 0);
          if (fatalities > 0) {
            return [
              {
                id: String(feature.id ?? `${lat}-${lng}-${layerId}`),
                lat,
                lng,
                alertLevel: (fatalities >= 10 ? 'critical' : 'warning') as CriticalEvent['alertLevel'],
                shortLabel: `${fatalities} KIA`,
              },
            ];
          }
        }

        if (layerId === 'fires') {
          const frp = toNumber(props.frp, 0);
          if (frp >= 50) {
            return [
              {
                id: String(feature.id ?? `${lat}-${lng}-${layerId}`),
                lat,
                lng,
                alertLevel: (frp >= 100 ? 'critical' : 'warning') as CriticalEvent['alertLevel'],
                shortLabel: 'FIRE',
              },
            ];
          }
        }

        return [];
      })
      .slice(0, 80);
  }, [geo.features, replayCursorMs, replayEnabled, replayStartMs]);

  const applyLayerVisibilityForKey = useCallback(
    (map: MapBoxMap, key: LayerToggleKey, enabled: boolean) => {
      const config = layerZoomConfigById[key];
      const zoom = map.getZoom();
      const withinZoom = zoom >= config.minZoom && zoom <= config.maxZoom;
      const shouldShow = enabled && withinZoom;

      for (const layer of matchingLayerIdsByKey[key]) {
        if (!map.getLayer(layer.id)) continue;

        if (config.fadeIn) {
          for (const opacityKey of OPACITY_KEYS) {
            if (!(opacityKey in layer.paint)) continue;
            const maxOpacity = getLayerOpacityPaintValue(layer, opacityKey);
            map.setPaintProperty(layer.id, opacityKey, [
              'interpolate',
              ['linear'],
              ['zoom'],
              config.minZoom - 0.5,
              0,
              config.minZoom,
              maxOpacity,
            ]);
          }
        }

        map.setLayoutProperty(layer.id, 'visibility', shouldShow ? 'visible' : 'none');
      }

      if (key === 'satellite' && map.getLayer('satellite-raster-layer')) {
        map.setLayoutProperty('satellite-raster-layer', 'visibility', shouldShow ? 'visible' : 'none');
      }

      if (key === 'radar' && map.getLayer('rainviewer-radar-layer')) {
        map.setLayoutProperty('rainviewer-radar-layer', 'visibility', shouldShow ? 'visible' : 'none');
      }

      if (key === 'trade-routes') {
        for (const layerId of TRADE_LAYER_IDS) {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, 'visibility', shouldShow ? 'visible' : 'none');
          }
        }
      }

      if (key === 'cameras') {
        const showClusters = enabled && zoom < 10;
        if (map.getLayer('camera-clusters')) {
          map.setLayoutProperty('camera-clusters', 'visibility', showClusters ? 'visible' : 'none');
        }
        if (map.getLayer('camera-cluster-count')) {
          map.setLayoutProperty('camera-cluster-count', 'visibility', showClusters ? 'visible' : 'none');
        }
      }
    },
    [matchingLayerIdsByKey],
  );

  const applyAllLayerVisibility = useCallback(
    (map: MapBoxMap, nextToggles: Record<LayerToggleKey, boolean>) => {
      for (const key of ALL_LAYER_KEYS) {
        applyLayerVisibilityForKey(map, key, nextToggles[key]);
      }
    },
    [applyLayerVisibilityForKey],
  );

  const ensureSatelliteLayer = useCallback((map: MapBoxMap) => {
    const sourceId = 'satellite-raster-source';
    const layerId = 'satellite-raster-layer';

    const today = new Date().toISOString().slice(0, 10);
    const template = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${today}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`;

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [template],
        tileSize: 256,
      });
    }

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: 'raster',
        source: sourceId,
        paint: {
          'raster-opacity': 0.68,
          'raster-fade-duration': 120,
        },
        layout: {
          visibility: 'none',
        },
      });
    }
  }, []);

  const ensureRadarLayer = useCallback((map: MapBoxMap, tileUrl?: string) => {
    const sourceId = 'rainviewer-radar-source';
    const layerId = 'rainviewer-radar-layer';

    if (!tileUrl) return;

    const source = map.getSource(sourceId) as RasterTileSource | undefined;
    if (!source) {
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
      });
    } else {
      source.setTiles([tileUrl]);
    }

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: 'raster',
        source: sourceId,
        paint: {
          'raster-opacity': 0.55,
          'raster-fade-duration': 300,
        },
        layout: {
          visibility: 'none',
        },
      });
    }
  }, []);

  const ensureGridLayer = useCallback((map: MapBoxMap) => {
    if (!map.getSource('military-grid')) {
      map.addSource('military-grid', {
        type: 'geojson',
        data: buildMilitaryGrid(),
      });
    }

    if (!map.getLayer('military-grid-lines')) {
      map.addLayer({
        id: 'military-grid-lines',
        type: 'line',
        source: 'military-grid',
        paint: {
          'line-color': 'rgba(52, 211, 153, 0.06)',
          'line-width': 0.5,
          'line-dasharray': [4, 8],
        },
        layout: {
          visibility: 'none',
        },
      });
    }
  }, []);

  const ensureConnectionLayer = useCallback((map: MapBoxMap) => {
    if (!map.getSource(CONNECTION_SOURCE_ID)) {
      map.addSource(CONNECTION_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!map.getLayer(CONNECTION_LAYER_ID)) {
      map.addLayer({
        id: CONNECTION_LAYER_ID,
        type: 'line',
        source: CONNECTION_SOURCE_ID,
        paint: {
          'line-color': 'rgba(52, 211, 153, 0.34)',
          'line-width': 1,
          'line-opacity': 0.75,
          'line-dasharray': [2, 3],
        },
        layout: {
          visibility: 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
      });
    }
  }, []);

  const clearConnectionLines = useCallback((map: MapBoxMap) => {
    const source = map.getSource(CONNECTION_SOURCE_ID) as GeoJSONSource | undefined;
    source?.setData({ type: 'FeatureCollection', features: [] });
    if (map.getLayer(CONNECTION_LAYER_ID)) {
      map.setLayoutProperty(CONNECTION_LAYER_ID, 'visibility', 'none');
    }
  }, []);

  const updateConnectionLines = useCallback(
    (map: MapBoxMap, feature: GeoJSON.Feature, layerId: string) => {
      if (feature.geometry.type !== 'Point') return;
      if (!['gdelt-conflict', 'gdelt-disaster', 'conflicts'].includes(layerId)) return;

      const [anchorLng, anchorLat] = feature.geometry.coordinates;
      const nearbyCandidates = displayGeoRef.current.features.filter((candidate) => {
        if (candidate.geometry.type !== 'Point') return false;
        if (candidate.id === feature.id) return false;
        const candidateLayer = String(candidate.properties?.layerId ?? '');
        if (!['gdelt-conflict', 'gdelt-disaster', 'conflicts'].includes(candidateLayer)) return false;
        const [lng, lat] = candidate.geometry.coordinates;
        return distanceKm(anchorLng, anchorLat, lng, lat) <= 200;
      });

      const lineFeatures = nearbyCandidates.slice(0, 10).map((candidate, idx) => {
        const [targetLng, targetLat] = (candidate.geometry as GeoJSON.Point).coordinates;
        return {
          type: 'Feature',
          id: `connection-${idx}`,
          geometry: {
            type: 'LineString',
            coordinates: [
              [anchorLng, anchorLat],
              [targetLng, targetLat],
            ],
          },
          properties: {},
        } satisfies GeoJSON.Feature;
      });

      const source = map.getSource(CONNECTION_SOURCE_ID) as GeoJSONSource | undefined;
      if (!source) return;

      source.setData({
        type: 'FeatureCollection',
        features: lineFeatures,
      });

      map.setLayoutProperty(CONNECTION_LAYER_ID, 'visibility', lineFeatures.length ? 'visible' : 'none');
    },
    [],
  );

  const triggerSonarPulse = useCallback(
    (map: MapBoxMap, coords: [number, number], color = '#34d399', echo = true) => {
      if (reducedMotionRef.current) return;

      const pulseId = `pulse-${Date.now()}-${Math.round(Math.random() * 1000)}`;

      map.addSource(pulseId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: coords,
          },
          properties: {},
        },
      });

      map.addLayer({
        id: `${pulseId}-ring`,
        type: 'circle',
        source: pulseId,
        paint: {
          'circle-radius': 0,
          'circle-color': 'transparent',
          'circle-stroke-width': 2,
          'circle-stroke-color': color,
          'circle-opacity': 0.8,
        },
      });

      const duration = 2_000;
      const maxRadius = 80;
      let start: number | null = null;

      const animate = (timestamp: number) => {
        if (!map.getLayer(`${pulseId}-ring`)) return;

        if (!start) start = timestamp;
        const progress = Math.min((timestamp - start) / duration, 1);
        const eased = 1 - (1 - progress) ** 3;

        map.setPaintProperty(`${pulseId}-ring`, 'circle-radius', maxRadius * eased);
        map.setPaintProperty(`${pulseId}-ring`, 'circle-stroke-opacity', 1 - eased);

        if (progress < 1) {
          requestAnimationFrame(animate);
        } else {
          if (map.getLayer(`${pulseId}-ring`)) map.removeLayer(`${pulseId}-ring`);
          if (map.getSource(pulseId)) map.removeSource(pulseId);
        }
      };

      requestAnimationFrame(animate);

      if (echo) {
        window.setTimeout(() => {
          if (!map.getStyle()) return;
          if (map.getSource(pulseId)) return;
          triggerSonarPulse(map, coords, color, false);
        }, 400);
      }
    },
    [],
  );

  useEffect(() => {
    reducedMotionRef.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  useEffect(() => {
    readyRef.current = ready;
  }, [ready]);

  useEffect(() => {
    onViewStateChangeRef.current = onViewStateChange;
  }, [onViewStateChange]);

  useEffect(() => {
    onActiveLayersChangeRef.current = onActiveLayersChange;
  }, [onActiveLayersChange]);

  useEffect(() => {
    onMapIntelSelectRef.current = onMapIntelSelect;
  }, [onMapIntelSelect]);

  useEffect(() => {
    onOpenOpsAtCenterRef.current = onOpenOpsAtCenter;
  }, [onOpenOpsAtCenter]);

  useEffect(() => {
    onCameraSelectRef.current = onCameraSelect;
  }, [onCameraSelect]);

  useEffect(() => {
    onChokepointSelectRef.current = onChokepointSelect;
  }, [onChokepointSelect]);

  useEffect(() => {
    if (!requestedLayer) return;
    setToggles((current) => (current[requestedLayer.key] ? current : { ...current, [requestedLayer.key]: true }));
  }, [requestedLayer]);

  useEffect(() => {
    togglesRef.current = toggles;
  }, [toggles]);

  useEffect(() => {
    const prefs = loadPreferences();
    if (!prefs) return;

    const next = buildDefaultToggles(window.innerWidth < 768);
    for (const layer of prefs.activeLayers) {
      next[layer] = true;
    }

    setToggles(next);
  }, []);

  useEffect(() => {
    const activeLayers = (Object.entries(toggles) as Array<[LayerToggleKey, boolean]>)
      .filter(([, enabled]) => enabled)
      .map(([key]) => key);

    const activeCategories = layerCategories
      .filter((category) => category.layers.some((layer) => toggles[layer.id]))
      .map((category) => category.id);

    savePreferences({
      activeLayers,
      activeCategories,
      canaryExpanded: false,
      lastZoom: cursor.zoom,
      lastCenter: [mapCenter.lng, mapCenter.lat],
      lastVisit: Date.now(),
    });

    onActiveLayersChangeRef.current?.(activeLayers);
  }, [cursor.zoom, mapCenter.lat, mapCenter.lng, toggles]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current || !mapToken) {
      return;
    }

    let cancelled = false;
    const tokenPreview = mapToken.slice(0, 12);
    const containerRect = mapContainerRef.current.getBoundingClientRect();
    if (containerRect.width === 0 || containerRect.height === 0) {
      console.warn('[MAP] container has zero size before init', containerRect);
    }
    console.log(`[MAP] init token=${tokenPreview}… style=mapbox://styles/mapbox/dark-v11`);

    void import('mapbox-gl').then((mapboxModule) => {
      if (cancelled || mapRef.current || !mapContainerRef.current) return;

      const mapbox = mapboxModule.default;
      mapbox.accessToken = mapToken;
      mapboxRef.current = mapbox;

      const map = new mapbox.Map({
        container: mapContainerRef.current,
        style: 'mapbox://styles/mapbox/dark-v11',
        center: [10, 22],
        zoom: 1.55,
        attributionControl: false,
        antialias: true,
      });

      mapRef.current = map;
      map.on('error', (event) => {
        const payload = event as {
          error?: { message?: string; status?: number };
          sourceId?: string;
          type?: string;
        };
        const message = payload.error?.message ?? 'Unknown Mapbox error';
        const status = payload.error?.status;
        const authStyleError =
          status === 401 ||
          status === 403 ||
          /access token|unauthorized|forbidden|style|tiles/i.test(message);
        // Only a broken token or style is fatal. A single failed tile or optional overlay is routine,
        // so it is logged as a warning instead of raising the dev error badge.
        if (authStyleError) {
          console.error('[MAP]', { message, status, sourceId: payload.sourceId, type: payload.type });
          setMapError('Map tiles failed to load. Verify NEXT_PUBLIC_MAPBOX_TOKEN and map style access.');
        } else {
          console.warn('[MAP]', { message, status, sourceId: payload.sourceId, type: payload.type });
        }
      });

      map.on('load', () => {
        setMapError(null);
        applyTacticalBasemapStyle(map);
        map.addSource('lagoon-geo', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
          generateId: true,
        });

        map.addSource('lagoon-cameras', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
          generateId: true,
          cluster: true,
          clusterMaxZoom: 10,
          clusterRadius: 50,
        });

        for (const config of mapLayerConfigs) {
          map.addLayer({
            id: config.id,
            type: config.type,
            source: 'lagoon-geo',
            filter: ['==', ['get', 'layerId'], config.match],
            paint: config.paint,
            layout: {
              ...(config.layout ?? {}),
              visibility: 'none',
            },
          } as AnyLayer);
        }

        if (map.getLayer('camera-layer')) {
          map.removeLayer('camera-layer');
        }

        map.addLayer({
          id: 'camera-clusters',
          type: 'circle',
          source: 'lagoon-cameras',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': '#34d399',
            'circle-opacity': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              0.9,
              0.5,
            ],
            'circle-radius': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              [
                '*',
                [
                  'step',
                  ['get', 'point_count'],
                  14,
                  10,
                  18,
                  50,
                  24,
                  200,
                  30,
                ],
                1.2,
              ],
              [
                'step',
                ['get', 'point_count'],
                14,
                10,
                18,
                50,
                24,
                200,
                30,
              ],
            ],
            'circle-blur': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              0.3,
              0.06,
            ],
            'circle-stroke-width': 1,
            'circle-stroke-color': '#0a0a0a',
            'circle-radius-transition': { duration: 200, delay: 0 },
            'circle-blur-transition': { duration: 200, delay: 0 },
          },
          layout: {
            visibility: 'none',
          },
        });

        map.addLayer({
          id: 'camera-cluster-count',
          type: 'symbol',
          source: 'lagoon-cameras',
          filter: ['has', 'point_count'],
          layout: {
            'text-field': '{point_count_abbreviated}',
            'text-size': 10,
            'text-font': ['DIN Pro Medium', 'Arial Unicode MS Bold'],
            visibility: 'none',
          },
          paint: {
            'text-color': '#0a0a0a',
          },
        });

        map.addLayer({
          id: 'camera-layer',
          type: 'circle',
          source: 'lagoon-cameras',
          filter: ['!', ['has', 'point_count']],
          minzoom: 10,
          paint: {
            'circle-color': '#34d399',
            'circle-radius': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              6.75,
              4.5,
            ],
            'circle-opacity': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              1,
              0.5,
            ],
            'circle-blur': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              0.35,
              0.06,
            ],
            'circle-stroke-width': 1,
            'circle-stroke-color': '#0a0a0a',
            'circle-radius-transition': { duration: 200, delay: 0 },
            'circle-blur-transition': { duration: 200, delay: 0 },
          },
          layout: {
            visibility: 'none',
          },
        });

        ensureSatelliteLayer(map);
        ensureGridLayer(map);
        ensureRadarLayer(map, 'https://tilecache.rainviewer.com/v2/radar/0/256/{z}/{x}/{y}/6/1_1.png');
        ensureConnectionLayer(map);

        // Night side of the planet, from the real sun position, refreshed every minute.
        try {
          map.addSource('lagoon-night', { type: 'geojson', data: nightPolygon() });
          map.addLayer(
            {
              id: 'lagoon-night-shade',
              type: 'fill',
              source: 'lagoon-night',
              paint: { 'fill-color': '#000000', 'fill-opacity': 0.34, 'fill-antialias': false },
            } as never,
            map.getLayer('lagoon-coastline') ? 'lagoon-coastline' : undefined,
          );
          nightTimerRef.current = window.setInterval(() => {
            (map.getSource('lagoon-night') as GeoJSONSource | undefined)?.setData(nightPolygon());
          }, 60_000);
        } catch (error) {
          console.warn('[MAP] night shade skipped —', error instanceof Error ? error.message : error);
        }

        // Commodity trade lanes: a soft glow, a steady line, and a dashed layer whose dashes march
        // along the lane to show direction of flow. Fanned out by commodity so shared lanes stay legible.
        try {
          map.addSource('lagoon-trade-routes', { type: 'geojson', data: tradeRoutesFeatureCollection() });
          map.addSource('lagoon-trade-chokepoints', { type: 'geojson', data: chokepointsFeatureCollection() });

          const laneOffset = ['interpolate', ['linear'], ['zoom'], 0, ['*', ['-', ['get', 'lane'], 2.5], 0.9], 6, ['*', ['-', ['get', 'lane'], 2.5], 2.4]];
          const tradeBefore = map.getLayer('camera-clusters') ? 'camera-clusters' : undefined;

          map.addLayer(
            {
              id: 'trade-routes-glow',
              type: 'line',
              source: 'lagoon-trade-routes',
              layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
              paint: {
                'line-color': ['get', 'color'],
                'line-width': ['interpolate', ['linear'], ['zoom'], 0, 3, 6, 7],
                'line-opacity': 0.12,
                'line-blur': 3,
                'line-offset': laneOffset,
              },
            } as never,
            tradeBefore,
          );
          map.addLayer(
            {
              id: 'trade-routes-line',
              type: 'line',
              source: 'lagoon-trade-routes',
              layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
              paint: {
                'line-color': ['get', 'color'],
                'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.7, 6, 1.4],
                'line-opacity': 0.38,
                'line-offset': laneOffset,
              },
            } as never,
            tradeBefore,
          );
          map.addLayer(
            {
              id: 'trade-routes-flow',
              type: 'line',
              source: 'lagoon-trade-routes',
              layout: { 'line-join': 'round', visibility: 'none' },
              paint: {
                // A lane running through a disrupted chokepoint turns red.
                'line-color': ['match', ['get', 'stress'], 'disrupted', '#ef4444', ['get', 'color']],
                'line-width': ['interpolate', ['linear'], ['zoom'], 0, 1.3, 6, 2.4],
                'line-opacity': 0.95,
                'line-dasharray': [0, 4, 3],
                'line-offset': laneOffset,
              },
            } as never,
            tradeBefore,
          );
          map.addLayer(
            {
              id: 'trade-chokepoints',
              type: 'circle',
              source: 'lagoon-trade-chokepoints',
              layout: { visibility: 'none' },
              paint: {
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 3.5, 6, 7],
                'circle-color': 'rgba(10, 10, 10, 0.9)',
                'circle-stroke-color': ['coalesce', ['get', 'stressColor'], '#f4f4f5'],
                'circle-stroke-width': ['match', ['get', 'stress'], 'disrupted', 2.6, 'watch', 2, 1.4],
              },
            } as never,
            tradeBefore,
          );
          map.addLayer(
            {
              id: 'trade-chokepoint-labels',
              type: 'symbol',
              source: 'lagoon-trade-chokepoints',
              minzoom: 2.2,
              layout: {
                visibility: 'none',
                'text-field': ['upcase', ['get', 'name']],
                'text-size': 10,
                'text-letter-spacing': 0.12,
                'text-offset': [0, 1.1],
                'text-anchor': 'top',
                'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
              },
              paint: {
                'text-color': '#f4f4f5',
                'text-halo-color': 'rgba(5, 7, 7, 0.95)',
                'text-halo-width': 1.4,
                'text-opacity': 0.9,
              },
            } as never,
            tradeBefore,
          );

          // March the dashes forward. Each step shifts the gap/dash pattern by half a unit.
          const tradeDashSteps: number[][] = [
            [0, 4, 3],
            [0.5, 4, 2.5],
            [1, 4, 2],
            [1.5, 4, 1.5],
            [2, 4, 1],
            [2.5, 4, 0.5],
            [3, 4, 0],
            [0, 0.5, 3, 3.5],
            [0, 1, 3, 3],
            [0, 1.5, 3, 2.5],
            [0, 2, 3, 2],
            [0, 2.5, 3, 1.5],
            [0, 3, 3, 1],
            [0, 3.5, 3, 0.5],
          ];
          if (!reducedMotionRef.current) {
            let tradeDashStep = 0;
            tradeDashTimerRef.current = window.setInterval(() => {
              if (!map.getLayer('trade-routes-flow')) return;
              if (map.getLayoutProperty('trade-routes-flow', 'visibility') !== 'visible') return;
              tradeDashStep = (tradeDashStep + 1) % tradeDashSteps.length;
              safeSetPaint(map, 'trade-routes-flow', 'line-dasharray', tradeDashSteps[tradeDashStep]);
            }, 70);
          }

          const tradePopup = new mapbox.Popup({ closeButton: false, closeOnClick: false, className: 'tactical-popup', offset: 12 });
          const showTradePopup = (lngLat: { lng: number; lat: number }, html: string) => {
            map.getCanvas().style.cursor = 'pointer';
            tradePopup.setLngLat([lngLat.lng, lngLat.lat]).setHTML(html).addTo(map);
          };
          const hideTradePopup = () => {
            map.getCanvas().style.cursor = '';
            tradePopup.remove();
          };
          map.on('mousemove', 'trade-routes-glow', (event) => {
            const props = (event.features?.[0]?.properties ?? {}) as Record<string, unknown>;
            showTradePopup(
              event.lngLat,
              `<div class="tac-popup-source">TRADE LANE · INDICATIVE</div>
               <div class="tac-popup-main" style="color:${escapeHtml(String(props.color ?? '#f4f4f5'))}">${escapeHtml(String(props.commodityLabel ?? 'Commodity'))}</div>
               <div class="tac-popup-meta">${escapeHtml(String(props.from ?? ''))} → ${escapeHtml(String(props.to ?? ''))}</div>${tradeQuoteLine(String(props.commodity ?? ''))}${props.stress === 'disrupted' ? '<div class="tac-popup-meta" style="color:#ef4444">RUNS THROUGH A DISRUPTED CHOKEPOINT</div>' : ''}`,
            );
          });
          map.on('mouseleave', 'trade-routes-glow', hideTradePopup);
          map.on('mousemove', 'trade-chokepoints', (event) => {
            const props = (event.features?.[0]?.properties ?? {}) as Record<string, unknown>;
            showTradePopup(
              event.lngLat,
              `<div class="tac-popup-source">CHOKEPOINT</div>
               <div class="tac-popup-main">${escapeHtml(String(props.name ?? ''))}</div>
               <div class="tac-popup-meta">${escapeHtml(String(props.note ?? ''))}</div>
               <div class="tac-popup-meta" style="color:${escapeHtml(String(props.stressColor ?? '#34d399'))}">${escapeHtml(String(props.stress ?? 'calm').toUpperCase())} · ${Number(props.eventCount ?? 0)} conflict reports nearby · click for detail</div>`,
            );
          });
          map.on('mouseleave', 'trade-chokepoints', hideTradePopup);
          map.on('click', 'trade-chokepoints', (event) => {
            const id = (event.features?.[0]?.properties as Record<string, unknown> | undefined)?.chokepointId;
            if (typeof id === 'string') onChokepointSelectRef.current?.(id);
          });
        } catch (error) {
          console.warn('[MAP] trade lanes skipped —', error instanceof Error ? error.message : error);
        }

        try {
          addEventColumnLayers(map);
        } catch (error) {
          console.warn('[MAP] event columns skipped —', error instanceof Error ? error.message : error);
        }
        // Columns are sized in metres for the current zoom, so rebuild while zooming (throttled), not only at the end.
        let lastColumnBuild = 0;
        map.on('zoom', () => {
          const now = performance.now();
          if (now - lastColumnBuild < 120) return;
          lastColumnBuild = now;
          updateEventColumnsRef.current();
        });
        map.on('zoomend', () => updateEventColumnsRef.current());

        const updateTelemetry = () => {
          const center = map.getCenter();
          const nextView = { lat: center.lat, lng: center.lng, zoom: map.getZoom() };

          setBearing(((map.getBearing() % 360) + 360) % 360);
          setMapCenter({ lat: center.lat, lng: center.lng });
          setCursor((current) => ({ ...current, zoom: nextView.zoom }));
          onViewStateChangeRef.current?.(nextView);
          applyAllLayerVisibility(map, togglesRef.current);
        };

        map.on('move', updateTelemetry);
        map.on('rotate', updateTelemetry);
        map.on('zoom', updateTelemetry);
        map.on('mousemove', (event) => {
          setCursor({ lat: event.lngLat.lat, lng: event.lngLat.lng, zoom: map.getZoom() });
        });

        map.on('contextmenu', (event) => {
          onOpenOpsAtCenterRef.current?.({
            lat: event.lngLat.lat,
            lng: event.lngLat.lng,
            radiusKm: 25,
            label: 'Map context point',
          });
        });

        map.on('click', 'camera-clusters', (event) => {
          const feature = event.features?.[0];
          const clusterId = Number((feature?.properties as Record<string, unknown> | undefined)?.cluster_id);
          if (!Number.isFinite(clusterId)) return;
          const source = map.getSource('lagoon-cameras') as GeoJSONSource & {
            getClusterExpansionZoom?: (clusterId: number, cb: (error: Error | null, zoom: number) => void) => void;
          };
          source?.getClusterExpansionZoom?.(clusterId, (error, zoomLevel) => {
            if (error || typeof zoomLevel !== 'number') return;
            map.easeTo({
              center: event.lngLat,
              zoom: zoomLevel,
              duration: 300,
            });
          });
        });

        map.on('click', clickLayerIds as string[], (event) => {
          const feature = event.features?.[0];
          if (!feature) return;

          const props = (feature.properties ?? {}) as Record<string, unknown>;
          const coordinates = feature.geometry.type === 'Point' ? feature.geometry.coordinates : undefined;
          const layerId = String(props.layerId ?? '');

          if (coordinates) {
            const clickColorByLayer: Partial<Record<LayerToggleKey, string>> = {
              fires: '#f97316',
              earthquakes: '#f59e0b',
              conflicts: '#ef4444',
              cameras: '#34d399',
              outbreaks: '#a855f7',
              'gdelt-conflict': '#ef4444',
              'gdelt-unrest': '#f59e0b',
              'gdelt-disaster': '#f97316',
              'gdelt-breaking': '#34d399',
              'internet-outages': '#ef4444',
              'border-wait': '#f59e0b',
            };
            triggerSonarPulse(
              map,
              [coordinates[0], coordinates[1]],
              clickColorByLayer[layerId as LayerToggleKey] ?? '#34d399',
              false,
            );
          }

          // Cameras open their live feed directly; everything else opens the intel file.
          if (layerId === 'cameras' && coordinates && onCameraSelectRef.current) {
            onCameraSelectRef.current({
              id: String(props.id ?? feature.id ?? ''),
              title: String(props.title ?? 'Live camera'),
              lat: coordinates[1],
              lng: coordinates[0],
              source: String(props.source ?? 'Traffic camera'),
              imageUrl: typeof props.imageUrl === 'string' ? props.imageUrl : undefined,
              city: typeof props.city === 'string' ? props.city : undefined,
              route: typeof props.route === 'string' ? props.route : undefined,
              region: typeof props.region === 'string' ? props.region : undefined,
            });
            return;
          }

          onMapIntelSelectRef.current?.({
            id: String(feature.id ?? `${Date.now()}`),
            title: String(props.title ?? props.place ?? props.event ?? props.vesselName ?? props.name ?? props.eventType ?? 'Event'),
            source: String(props.source ?? props.sourceId ?? 'Lagoon'),
            timestamp: intelTimestamp(props),
            description: '',
            layer: layerId,
            facts: intelFacts(props),
            link: typeof props.url === 'string' ? props.url : typeof props.link === 'string' ? props.link : undefined,
            lat: coordinates?.[1],
            lng: coordinates?.[0],
          });
        });

        const hoverPopup = new mapbox.Popup({
          closeButton: false,
          closeOnClick: false,
          className: 'tactical-popup',
          offset: 12,
        });
        let hoverTimer: number | null = null;

        const clearLayerHover = (layerId: string, sourceId: 'lagoon-geo' | 'lagoon-cameras') => {
          const hoveredId = hoveredFeatureByLayerRef.current[layerId];
          if (hoveredId != null) {
            map.setFeatureState({ source: sourceId, id: hoveredId }, { hover: false });
          }
          hoveredFeatureByLayerRef.current[layerId] = null;
        };

        const registerHoverLayer = (
          layerId: string,
          sourceId: 'lagoon-geo' | 'lagoon-cameras',
          renderHtml: (props: Record<string, unknown>, lng: number, lat: number) => string,
          onHover?: (feature: GeoJSON.Feature) => void,
          onLeave?: () => void,
        ) => {
          map.on('mouseenter', layerId, () => {
            map.getCanvas().style.cursor = 'crosshair';
          });

          map.on('mousemove', layerId, (event) => {
            const feature = event.features?.[0];
            if (!feature || feature.id == null || feature.geometry.type !== 'Point') return;

            const [lng, lat] = feature.geometry.coordinates;
            const props = (feature.properties ?? {}) as Record<string, unknown>;

            const previous = hoveredFeatureByLayerRef.current[layerId];
            if (previous != null && previous !== feature.id) {
              map.setFeatureState({ source: sourceId, id: previous }, { hover: false });
            }
            hoveredFeatureByLayerRef.current[layerId] = feature.id;
            map.setFeatureState({ source: sourceId, id: feature.id }, { hover: true });

            if (hoverTimer) window.clearTimeout(hoverTimer);
            hoverTimer = window.setTimeout(() => {
              hoverPopup.setLngLat([lng, lat]).setHTML(renderHtml(props, lng, lat)).addTo(map);
            }, 100);

            onHover?.(feature as GeoJSON.Feature);
          });

          map.on('mouseleave', layerId, () => {
            map.getCanvas().style.cursor = '';
            if (hoverTimer) {
              window.clearTimeout(hoverTimer);
              hoverTimer = null;
            }
            hoverPopup.remove();
            clearLayerHover(layerId, sourceId);
            onLeave?.();
          });
        };

        registerHoverLayer('fire-layer', 'lagoon-geo', (props, lng, lat) => {
          const frp = Math.round(toNumber(props.frp, 0));
          const detectedAt = `${String(props.date ?? '')} ${String(props.time ?? '').padStart(4, '0')}`.trim();
          const detectedLabel = detectedAt !== '' ? detectedAt : 'Recently detected';
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">NASA FIRMS</div>
              <div class="tac-popup-main">FRP ${frp} · ${Math.abs(lat).toFixed(3)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lng).toFixed(3)}°${lng >= 0 ? 'E' : 'W'}</div>
              <div class="tac-popup-meta">${escapeHtml(detectedLabel)}</div>
            </div>
          `;
        });

        registerHoverLayer('earthquake-layer', 'lagoon-geo', (props) => {
          const magnitude = toNumber(props.magnitude, 0).toFixed(1);
          const depth = Math.round(toNumber(props.depth, 0));
          const place = String(props.place ?? props.title ?? 'Unknown location');
          const quakeTime = toNumber(props.time, Number.NaN);
          const age = Number.isFinite(quakeTime) ? formatRelativeMinutes(quakeTime) : 'Recent';
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">USGS</div>
              <div class="tac-popup-main">M ${magnitude} · Depth ${depth}km</div>
              <div class="tac-popup-meta">${escapeHtml(place)}</div>
              <div class="tac-popup-meta">${escapeHtml(age)}</div>
            </div>
          `;
        });

        registerHoverLayer('conflict-layer', 'lagoon-geo', (props) => {
          const source = String(props.sourceId ?? 'ACLED').toUpperCase();
          const eventType = String(props.eventType ?? 'Conflict event');
          const location = [String(props.location ?? ''), String(props.country ?? '')].filter(Boolean).join(', ');
          const fatalities = Math.max(0, Math.round(toNumber(props.fatalities, 0)));
          const when = String(props.date ?? 'Today');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">${escapeHtml(source)}</div>
              <div class="tac-popup-main">${escapeHtml(eventType)}</div>
              <div class="tac-popup-meta">${escapeHtml(location || 'Unknown location')}</div>
              <div class="tac-popup-meta">${fatalities} fatalities · ${escapeHtml(when)}</div>
            </div>
          `;
        },
        (feature) => updateConnectionLines(map, feature, 'conflicts'),
        () => clearConnectionLines(map));

        registerHoverLayer('camera-layer', 'lagoon-cameras', (props) => {
          const source = String(props.source ?? props.sourceId ?? 'Camera').toUpperCase();
          const title = String(props.title ?? props.name ?? 'Camera feed');
          const location = [String(props.city ?? ''), String(props.state ?? props.region ?? '')].filter(Boolean).join(', ');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">${escapeHtml(source)}</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml(location || 'Live camera')}</div>
              <div class="tac-popup-meta">Click to view feed</div>
            </div>
          `;
        });

        registerHoverLayer('volcano-layer', 'lagoon-geo', (props) => {
          const name = String(props.name ?? props.title ?? 'Volcano');
          const level = String(props.alertLevel ?? props.status ?? 'Monitoring');
          const last = String(props.lastEruption ?? props.lastActivity ?? 'Recent activity');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">VOLCANO MONITOR</div>
              <div class="tac-popup-main">${escapeHtml(name)}</div>
              <div class="tac-popup-meta">Alert: ${escapeHtml(level)}</div>
              <div class="tac-popup-meta">${escapeHtml(last)}</div>
            </div>
          `;
        });

        registerHoverLayer('flight-layer', 'lagoon-geo', (props) => {
          const callsign = String(props.callsign ?? props.icao24 ?? 'Unknown');
          const from = String(props.originCountry ?? props.origin ?? '');
          const to = String(props.destination ?? '');
          const altitude = Math.round(toNumber(props.altitude, 0));
          const speed = Math.round(toNumber(props.velocity, toNumber(props.speed, 0)));
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">OPENSKY</div>
              <div class="tac-popup-main">${escapeHtml(callsign)}</div>
              <div class="tac-popup-meta">${escapeHtml([from, to].filter(Boolean).join(' → ') || 'Route unavailable')}</div>
              <div class="tac-popup-meta">${altitude.toLocaleString()}m · ${speed.toLocaleString()}kt</div>
            </div>
          `;
        });

        registerHoverLayer('maritime-layer', 'lagoon-geo', (props) => {
          const vessel = String(props.vesselName ?? props.name ?? props.mmsi ?? 'Vessel');
          const vesselType = String(props.type ?? props.vesselType ?? 'Unknown type');
          const flag = String(props.flag ?? props.country ?? '');
          const speed = Math.round(toNumber(props.speed, 0));
          const heading = Math.round(toNumber(props.heading, 0));
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">AIS</div>
              <div class="tac-popup-main">${escapeHtml(vessel)}</div>
              <div class="tac-popup-meta">${escapeHtml([vesselType, flag].filter(Boolean).join(' · ') || 'Metadata unavailable')}</div>
              <div class="tac-popup-meta">${speed.toLocaleString()}kt · ${heading}°</div>
            </div>
          `;
        });

        registerHoverLayer('scanner-layer', 'lagoon-geo', (props) => {
          const title = String(props.title ?? 'Scanner feed');
          const listeners = Math.round(toNumber(props.listeners, 0));
          const state = String(props.state ?? '');
          const county = String(props.county ?? '');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">BROADCASTIFY</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml([county, state].filter(Boolean).join(', ') || 'Unknown region')}</div>
              <div class="tac-popup-meta">${listeners.toLocaleString()} listeners</div>
            </div>
          `;
        });

        registerHoverLayer('power-layer', 'lagoon-geo', (props) => {
          const county = String(props.county ?? props.title ?? 'County');
          const outages = Math.round(toNumber(props.outages, toNumber(props.customersOut, 0)));
          const outagePercent = toNumber(props.outagePercent, 0).toFixed(1);
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">ODIN</div>
              <div class="tac-popup-main">${escapeHtml(county)}</div>
              <div class="tac-popup-meta">${outages.toLocaleString()} outages · ${outagePercent}%</div>
            </div>
          `;
        });

        registerHoverLayer('news-event-layer', 'lagoon-geo', (props) => {
          const source = String(props.sourceId ?? 'GDELT').toUpperCase();
          const title = String(props.title ?? props.name ?? 'News event');
          const locationName = String(props.locationName ?? props.country ?? '');
          const timestamp = String(props.timestamp ?? '');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">${escapeHtml(source)}</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml(locationName || 'Location unknown')}</div>
              <div class="tac-popup-meta">${escapeHtml(timestamp ? formatRelativeMinutes(Date.parse(timestamp)) : 'Recent')}</div>
            </div>
          `;
        });

        registerHoverLayer('gdelt-conflict-layer', 'lagoon-geo', (props) => {
          const title = String(props.title ?? 'Conflict event');
          const location = String(props.locationName ?? props.country ?? '');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">GDELT CONFLICT</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml(location || 'Unknown location')}</div>
            </div>
          `;
        },
        (feature) => updateConnectionLines(map, feature, 'gdelt-conflict'),
        () => clearConnectionLines(map));

        registerHoverLayer('gdelt-unrest-layer', 'lagoon-geo', (props) => {
          const title = String(props.title ?? 'Unrest event');
          const location = String(props.locationName ?? props.country ?? '');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">GDELT UNREST</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml(location || 'Unknown location')}</div>
            </div>
          `;
        });

        registerHoverLayer('gdelt-disaster-layer', 'lagoon-geo', (props) => {
          const title = String(props.title ?? 'Disaster event');
          const location = String(props.locationName ?? props.country ?? '');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">GDELT DISASTER</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml(location || 'Unknown location')}</div>
            </div>
          `;
        },
        (feature) => updateConnectionLines(map, feature, 'gdelt-disaster'),
        () => clearConnectionLines(map));

        registerHoverLayer('gdelt-breaking-layer', 'lagoon-geo', (props) => {
          const title = String(props.title ?? 'Breaking event');
          const location = String(props.locationName ?? props.country ?? '');
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">GDELT BREAKING</div>
              <div class="tac-popup-main">${escapeHtml(title)}</div>
              <div class="tac-popup-meta">${escapeHtml(location || 'Unknown location')}</div>
            </div>
          `;
        });

        registerHoverLayer('outbreak-layer', 'lagoon-geo', (props) => {
          const disease = String(props.disease ?? props.title ?? 'Outbreak');
          const country = String(props.country ?? '');
          const publishedAt = String(props.publishedAt ?? '');
          const when = publishedAt ? formatRelativeMinutes(Date.parse(publishedAt)) : 'Recent';
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">WHO DON</div>
              <div class="tac-popup-main">${escapeHtml(disease)}</div>
              <div class="tac-popup-meta">${escapeHtml(country || 'Unknown country')}</div>
              <div class="tac-popup-meta">Published ${escapeHtml(when)}</div>
            </div>
          `;
        });

        registerHoverLayer('internet-outage-layer', 'lagoon-geo', (props) => {
          const country = String(props.country ?? 'Unknown');
          const drop = toNumber(props.dropPercent, 0).toFixed(1);
          const startedAt = String(props.startedAt ?? '');
          const since = startedAt ? formatRelativeMinutes(Date.parse(startedAt)) : 'Recently';
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">IODA</div>
              <div class="tac-popup-main">Internet outage detected</div>
              <div class="tac-popup-meta">${escapeHtml(country)} — ${drop}% drop</div>
              <div class="tac-popup-meta">Since ${escapeHtml(since)}</div>
            </div>
          `;
        });

        registerHoverLayer('border-wait-layer', 'lagoon-geo', (props) => {
          const port = String(props.title ?? 'Border port');
          const state = String(props.state ?? '');
          const passenger = Math.round(toNumber(props.passengerWait, 0));
          const pedestrian = Math.round(toNumber(props.pedestrianWait, 0));
          const lanes = Math.round(toNumber(props.lanesOpen, 0));
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">CBP BORDER</div>
              <div class="tac-popup-main">${escapeHtml(port)}${state ? `, ${escapeHtml(state)}` : ''}</div>
              <div class="tac-popup-meta">Passenger ${passenger} min · Pedestrian ${pedestrian} min</div>
              <div class="tac-popup-meta">${lanes.toLocaleString()} lanes open</div>
            </div>
          `;
        });

        registerHoverLayer('camera-clusters', 'lagoon-cameras', (props) => {
          const count = Math.round(toNumber(props.point_count, 0));
          return `
            <div class="tac-popup">
              <div class="tac-popup-source">CAMERA CLUSTER</div>
              <div class="tac-popup-main">${count.toLocaleString()} cameras</div>
              <div class="tac-popup-meta">Click to expand</div>
            </div>
          `;
        });

        updateTelemetry();
        applyAllLayerVisibility(map, togglesRef.current);

        if (!reducedMotionRef.current) {
          connectionDashTimerRef.current = window.setInterval(() => {
            if (!map.getLayer(CONNECTION_LAYER_ID)) return;
            connectionDashPhaseRef.current = (connectionDashPhaseRef.current + 1) % 4;
            const phase = connectionDashPhaseRef.current;
            const dashSequence: number[][] = [
              [2, 3],
              [0.5, 2, 2, 3],
              [1, 2, 2, 3],
              [1.5, 2, 2, 3],
            ];
            safeSetPaint(map, CONNECTION_LAYER_ID, 'line-dasharray', dashSequence[phase]);
          }, 260);
        }

        map.resize();
        readyRef.current = true;
        setReady(true);
        onMapReadyChange?.(true);
      });
    });

    return () => {
      cancelled = true;
      if (connectionDashTimerRef.current) {
        window.clearInterval(connectionDashTimerRef.current);
      }
      if (tradeDashTimerRef.current) {
        window.clearInterval(tradeDashTimerRef.current);
        tradeDashTimerRef.current = null;
      }
      if (nightTimerRef.current) {
        window.clearInterval(nightTimerRef.current);
        nightTimerRef.current = null;
      }
      readyRef.current = false;
      mapRef.current?.remove();
      mapRef.current = null;
      mapboxRef.current = null;
      setReady(false);
      onMapReadyChange?.(false);
    };
  }, [
    applyTacticalBasemapStyle,
    applyAllLayerVisibility,
    clearConnectionLines,
    clickLayerIds,
    ensureConnectionLayer,
    ensureGridLayer,
    ensureRadarLayer,
    ensureSatelliteLayer,
    onMapReadyChange,
    triggerSonarPulse,
    updateConnectionLines,
  ]);

  const ringCountRef = useRef(0);
  const updateEventColumnsRef = useRef<() => void>(() => {});
  updateEventColumnsRef.current = () => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const enabled = new Set(Object.entries(togglesRef.current).filter(([, on]) => on).map(([key]) => key));
    // The landing globe shows every event layer, whatever the dashboard toggles say.
    const shown = cinematicRef.current ? new Set(['earthquakes', 'conflicts', 'gdelt-conflict', 'weather-alerts', 'volcanoes', 'outbreaks', 'gdacs-disasters']) : enabled;
    const { columns, rings } = buildEventColumns(displayGeoRef.current.features, shown, map.getZoom());
    (map.getSource(COLUMN_SOURCE_ID) as GeoJSONSource | undefined)?.setData(columns);
    (map.getSource(RING_SOURCE_ID) as GeoJSONSource | undefined)?.setData(rings);
    ringCountRef.current = rings.features.length;
  };

  const cinematicRef = useRef(cinematic);
  useEffect(() => {
    cinematicRef.current = cinematic;
    if (ready) updateEventColumnsRef.current();
  }, [cinematic, ready, displayGeo, toggles]);

  // Ripple rings: one shared phase, offset per event, so serious events breathe out of step.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || reducedMotionRef.current) return;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = window.requestAnimationFrame(tick);
      // No rings, no repaint: an idle map must stay idle.
      if (ringCountRef.current === 0 || now - last < 50 || !map.getLayer(RING_SOURCE_ID)) return;
      last = now;
      const phase = (now / 3200) % 1;
      const t = ['%', ['+', phase, ['get', 'offset']], 1];
      map.setPaintProperty(RING_SOURCE_ID, 'circle-radius', ['+', 4, ['*', ['+', 10, ['*', 22, ['get', 'severity']]], t]]);
      map.setPaintProperty(RING_SOURCE_ID, 'circle-stroke-opacity', ['*', 0.7, ['-', 1, t]]);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  // Landing mode swaps the tactical basemap for a dim satellite globe: labels, borders and roads fade out.
  const basemapOpacityRef = useRef<Map<string, unknown>>(new Map());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const saved = basemapOpacityRef.current;
    const duration = { duration: 1100, delay: cinematic ? 0 : 250 };

    for (const layer of map.getStyle().layers ?? []) {
      const id = layer.id;
      // Only the basemap's own vector layers; our data layers and trade lanes stay as they are.
      if (!('source' in layer) || layer.source !== 'composite' || id === 'lagoon-coastline') continue;
      const keys: string[] =
        layer.type === 'symbol' ? ['text-opacity', 'icon-opacity'] : layer.type === 'line' ? ['line-opacity'] : [];
      for (const key of keys) {
        const savedKey = `${id}:${key}`;
        if (!saved.has(savedKey)) saved.set(savedKey, map.getPaintProperty(id, key as 'text-opacity') ?? 1);
        safeSetPaint(map, id, `${key}-transition`, duration);
        safeSetPaint(map, id, key, cinematic ? 0 : saved.get(savedKey));
      }
    }
    safeSetPaint(map, CINEMATIC_SATELLITE_ID, 'raster-opacity', cinematic ? 1 : 0);
    // The landing globe uses the full height (no header gap); let the canvas follow the container.
    const resize = window.setTimeout(() => map.resize(), 380);
    return () => window.clearTimeout(resize);
  }, [cinematic, ready]);

  // A slow turn while nobody is touching the landing globe.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !cinematic || reducedMotionRef.current) return;
    let timer = 0;
    let paused = false;
    const pause = () => {
      paused = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        paused = false;
      }, 4000);
    };
    map.on('mousedown', pause);
    map.on('touchstart', pause);
    map.on('wheel', pause);
    const spin = window.setInterval(() => {
      if (paused || map.isMoving() || map.getZoom() > 3.5) return;
      const center = map.getCenter();
      map.easeTo({ center: [center.lng - 2, center.lat], duration: 1000, easing: (n) => n });
    }, 1000);
    return () => {
      window.clearInterval(spin);
      window.clearTimeout(timer);
      map.off('mousedown', pause);
      map.off('touchstart', pause);
      map.off('wheel', pause);
    };
  }, [cinematic, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    if (interactive) {
      map.dragPan.enable();
      map.scrollZoom.enable();
      map.boxZoom.enable();
      map.keyboard.enable();
      map.doubleClickZoom.enable();
      map.touchZoomRotate.enable();
    } else {
      map.dragPan.disable();
      map.scrollZoom.disable();
      map.boxZoom.disable();
      map.keyboard.disable();
      map.doubleClickZoom.disable();
      map.touchZoomRotate.disable();
    }
  }, [interactive, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const timer = window.setTimeout(() => map.resize(), 120);
    return () => window.clearTimeout(timer);
  }, [ready, panelOpen]);

  // Paper trades, drawn where their trigger happened: a ring at the quake or chokepoint behind each
  // rule-driven trade. Pretend positions only. Refreshed slowly, since the ledger moves at daily closes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let cancelled = false;
    let popup: { remove: () => void } | null = null;

    const draw = async () => {
      try {
        const response = await fetch('/api/research/paper', { cache: 'no-store' });
        if (!response.ok || cancelled) return;
        const places = ((await response.json()) as { paper?: { places?: Array<Record<string, unknown>> } }).paper?.places ?? [];
        const data: GeoJSON.FeatureCollection = {
          type: 'FeatureCollection',
          features: places.map((place) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [Number(place.lng), Number(place.lat)] },
            properties: {
              label: String(place.label ?? ''),
              status: String(place.status ?? ''),
              result: place.pnl === null || place.pnl === undefined ? '' : `${Number(place.pnl) >= 0 ? '+' : '-'}$${Math.abs(Number(place.pnl)).toFixed(2)}`,
            },
          })),
        };
        if (cancelled) return;
        const existing = map.getSource('lagoon-paper-trades') as GeoJSONSource | undefined;
        if (existing) {
          existing.setData(data);
          return;
        }
        const mapbox = (await import('mapbox-gl')).default;
        if (cancelled || map.getSource('lagoon-paper-trades')) return;
        const tip = new mapbox.Popup({ closeButton: false, closeOnClick: false, className: 'tactical-popup', offset: 12 });
        popup = tip;
        map.addSource('lagoon-paper-trades', { type: 'geojson', data });
        map.addLayer({
          id: 'paper-trades',
          type: 'circle',
          source: 'lagoon-paper-trades',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 6, 6, 11],
            'circle-color': 'rgba(10, 10, 10, 0.55)',
            'circle-stroke-color': ['match', ['get', 'status'], 'open', '#34d399', 'pending', '#a7f3d0', '#a1a1aa'],
            'circle-stroke-width': ['match', ['get', 'status'], 'open', 2.4, 1.4],
          },
        } as never);
        map.addLayer({
          id: 'paper-trade-labels',
          type: 'symbol',
          source: 'lagoon-paper-trades',
          minzoom: 1.5,
          layout: {
            'text-field': ['concat', 'PAPER · ', ['upcase', ['get', 'label']]],
            'text-size': 10,
            'text-letter-spacing': 0.1,
            'text-offset': [0, -1.5],
            'text-anchor': 'bottom',
            'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
          },
          paint: { 'text-color': '#d1fae5', 'text-halo-color': 'rgba(5, 7, 7, 0.95)', 'text-halo-width': 1.4 },
        } as never);
        map.on('mousemove', 'paper-trades', (event) => {
          const props = (event.features?.[0]?.properties ?? {}) as Record<string, unknown>;
          map.getCanvas().style.cursor = 'pointer';
          tip
            .setLngLat(event.lngLat)
            .setHTML(
              `<div class="tac-popup-source">PAPER TRADE · PRETEND MONEY</div>
               <div class="tac-popup-main">${escapeHtml(String(props.label ?? ''))}</div>
               <div class="tac-popup-meta">${escapeHtml(String(props.status ?? '').toUpperCase())}${props.result ? ` · ${escapeHtml(String(props.result))}` : ''}</div>`,
            )
            .addTo(map);
        });
        map.on('mouseleave', 'paper-trades', () => {
          map.getCanvas().style.cursor = '';
          tip.remove();
        });
      } catch (error) {
        console.warn('[MAP] paper trades skipped —', error instanceof Error ? error.message : error);
      }
    };

    void draw();
    const timer = window.setInterval(() => void draw(), 10 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      popup?.remove();
    };
  }, [ready]);

  // Fold live conflict reports into the trade lanes and chokepoints whenever the event data changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const { routes, chokepoints } = tradeGeoWithStress(computeChokepointStatus(geo.features));
    (map.getSource('lagoon-trade-routes') as GeoJSONSource | undefined)?.setData(routes);
    (map.getSource('lagoon-trade-chokepoints') as GeoJSONSource | undefined)?.setData(chokepoints);
  }, [geo.features, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    map.easeTo({
      padding: { right: panelOpen ? 420 : 0 },
      duration: panelOpen ? 300 : 200,
      animate: true,
    });
  }, [panelOpen, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const primarySource = map.getSource('lagoon-geo') as GeoJSONSource | undefined;
    const cameraSource = map.getSource('lagoon-cameras') as GeoJSONSource | undefined;
    if (!primarySource) return;

    const cameraFeatures = displayGeo.features.filter((feature) => String(feature.properties?.layerId ?? '') === 'cameras');
    const nonCameraFeatures = displayGeo.features.filter((feature) => String(feature.properties?.layerId ?? '') !== 'cameras');

    primarySource.setData({
      type: 'FeatureCollection',
      features: nonCameraFeatures,
    });

    cameraSource?.setData({
      type: 'FeatureCollection',
      features: cameraFeatures,
    });
  }, [displayGeo, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    applyAllLayerVisibility(map, toggles);
  }, [applyAllLayerVisibility, ready, toggles]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !radar.frames.length) return;

    const frame = radar.frames[radarFrameIndex % radar.frames.length] as RadarFrame;
    const tileUrl = `${radar.host}${frame.path}/256/{z}/{x}/{y}/6/1_1.png`;
    ensureRadarLayer(map, tileUrl);
  }, [ensureRadarLayer, radarFrameIndex, radar.frames, radar.host, ready]);

  useEffect(() => {
    if (!toggles.radar || radar.frames.length <= 1) return;

    let timer: number | null = null;
    let cancelled = false;

    const loop = () => {
      if (cancelled) return;
      setRadarFrameIndex((current) => (current + 1) % radar.frames.length);
      timer = window.setTimeout(loop, 500);
    };

    timer = window.setTimeout(loop, 500);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [radar.frames.length, toggles.radar]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const timer = window.setInterval(() => {
      const t = Date.now() / 1000;
      const firePulse = 0.07 + ((Math.sin(t * 2.1) + 1) / 2) * 0.08;
      const quakePulse = 0.06 + ((Math.sin(t * 2.0 + 0.8) + 1) / 2) * 0.07;
      const conflictPulse = 0.05 + ((Math.sin(t * 2.4 + 1.4) + 1) / 2) * 0.08;
      const cameraPulse = 0.04 + ((Math.sin(t * 1.8 + 2.1) + 1) / 2) * 0.06;

      if (map.getLayer('fire-layer')) {
        map.setPaintProperty('fire-layer', 'circle-blur', [
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          0.35,
          firePulse,
        ]);
      }
      if (map.getLayer('earthquake-layer')) {
        map.setPaintProperty('earthquake-layer', 'circle-blur', [
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          0.35,
          quakePulse,
        ]);
      }
      if (map.getLayer('conflict-layer')) {
        map.setPaintProperty('conflict-layer', 'circle-blur', [
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          0.35,
          conflictPulse,
        ]);
      }
      if (map.getLayer('camera-layer')) {
        map.setPaintProperty('camera-layer', 'circle-blur', [
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          0.35,
          cameraPulse,
        ]);
      }
    }, 420);

    return () => window.clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    if (map.getLayer('military-grid-lines')) {
      map.setLayoutProperty('military-grid-lines', 'visibility', showGrid ? 'visible' : 'none');
    }
  }, [ready, showGrid]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !desiredView) return;

    const signature = `${desiredView.lat.toFixed(4)}:${desiredView.lng.toFixed(4)}:${desiredView.zoom.toFixed(2)}`;
    if (appliedDesiredViewRef.current === signature) return;

    appliedDesiredViewRef.current = signature;
    map.flyTo({
      center: [desiredView.lng, desiredView.lat],
      zoom: desiredView.zoom,
      duration: 1200,
      essential: true,
      curve: 1.3,
      speed: 0.9,
    });
  }, [desiredView, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const newEvents = criticalEvents.filter((event) => !seenPulseRef.current.has(event.id));
    if (!newEvents.length) return;

    for (const event of newEvents.slice(0, 8)) {
      seenPulseRef.current.add(event.id);
      triggerSonarPulse(map, [event.lng, event.lat], event.alertLevel === 'critical' ? '#ef4444' : '#34d399');
    }
  }, [criticalEvents, ready, triggerSonarPulse]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const onlineHandler = () => setOnline(true);
    const offlineHandler = () => setOnline(false);

    window.addEventListener('online', onlineHandler);
    window.addEventListener('offline', offlineHandler);

    return () => {
      window.removeEventListener('online', onlineHandler);
      window.removeEventListener('offline', offlineHandler);
    };
  }, []);

  const handleToggle = useCallback((key: LayerToggleKey) => {
    onLayerInteracted?.();
    setToggles((current) => ({
      ...current,
      [key]: !current[key],
    }));
  }, [onLayerInteracted]);

  const handleToggleCategoryAll = useCallback((categoryId: LayerCategory['id']) => {
    onLayerInteracted?.();
    const category = layerCategories.find((item) => item.id === categoryId);
    if (!category) return;

    setToggles((current) => {
      const allActive = category.layers.every((layer) => current[layer.id]);
      const next = { ...current };
      for (const layer of category.layers) {
        next[layer.id] = !allActive;
      }
      return next;
    });
  }, [onLayerInteracted]);

  const handleApplyPreset = useCallback(
    (preset: {
      view: { lat: number; lng: number; zoom: number };
      activeLayers: LayerToggleKey[];
    }) => {
      onLayerInteracted?.();
      setExpandedCategory(null);
      setReplayEnabled(false);
      setReplayPlaying(false);
      setReplayProgress(100);

      setToggles(buildTogglesFromActiveLayers(preset.activeLayers));
      mapRef.current?.flyTo({
        center: [preset.view.lng, preset.view.lat],
        zoom: preset.view.zoom,
        duration: 1200,
        essential: true,
      });
    },
    [onLayerInteracted],
  );

  const handleToggleReplayEnabled = useCallback(() => {
    setReplayEnabled((current) => {
      const next = !current;
      if (next) {
        setReplayAnchorMs(Date.now());
        setReplayProgress(100);
      } else {
        setReplayPlaying(false);
      }
      return next;
    });
  }, []);

  const handleToggleReplayPlaying = useCallback(() => {
    if (!replayEnabled) return;
    if (replayProgress >= 100) {
      setReplayProgress(0);
    }
    setReplayPlaying((current) => !current);
  }, [replayEnabled, replayProgress]);

  useEffect(() => {
    if (!replayEnabled || !replayPlaying) return;

    const timer = window.setInterval(() => {
      setReplayProgress((current) => Math.min(100, current + 2));
    }, 300);

    return () => window.clearInterval(timer);
  }, [replayEnabled, replayPlaying]);

  useEffect(() => {
    if (replayPlaying && replayProgress >= 100) {
      setReplayPlaying(false);
    }
  }, [replayPlaying, replayProgress]);

  const handleScreenshot = useCallback(async () => {
    const root = document.getElementById('lagoon-root');
    if (!root) return;

    const canvas = await html2canvas(root, {
      backgroundColor: '#0a0a0a',
      useCORS: true,
      logging: false,
      scale: window.devicePixelRatio > 1 ? 1.5 : 1,
    });

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(10, 10, 10,0.75)';
      ctx.fillRect(canvas.width - 420, canvas.height - 42, 420, 32);
      ctx.fillStyle = '#34d399';
      ctx.font = '16px monospace';
      ctx.fillText(`LAGOON — ${new Date().toISOString()}`, canvas.width - 410, canvas.height - 20);
    }

    const url = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = url;
    link.download = `lagoon_${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    link.click();
  }, []);

  useKeyboardShortcuts({
    enabled: interactive && !cinematic,
    onToggleCategory: (index) => {
      const categoryId = CATEGORY_BY_SHORTCUT[index];
      if (!categoryId) return;
      setExpandedCategory((current) => (current === categoryId ? null : categoryId));
    },
    onToggleCategoryAll: (index) => {
      const categoryId = CATEGORY_BY_SHORTCUT[index];
      if (!categoryId) return;
      handleToggleCategoryAll(categoryId);
    },
    onToggleSatellite: () => handleToggle('satellite'),
    onToggleGrid: () => setShowGrid((current) => !current),
    onToggleRadar: () => handleToggle('radar'),
    onToggleAqi: () => handleToggle('aqi'),
    onOpenOps: () => {
      const center = mapRef.current?.getCenter();
      if (!center) return;
      onOpenOpsAtCenter?.({ lat: center.lat, lng: center.lng, radiusKm: 25, label: 'Viewport center' });
    },
    onRefresh: () => {
      void refresh();
    },
    onFullscreen: () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen();
      } else {
        void document.exitFullscreen();
      }
    },
    onEscape: () => setExpandedCategory(null),
  });

  const mapGridOpacity = cursor.zoom < 8 ? Math.max(0, Math.min(1, (8 - cursor.zoom) / 4)) : 0;

  const replayCounts = useMemo(() => {
    return displayGeo.features.reduce(
      (acc, feature) => {
        const layerId = String(feature.properties?.layerId ?? '');
        if (layerId === 'fires') acc.fires += 1;
        if (layerId === 'earthquakes') acc.quakes += 1;
        if (layerId === 'conflicts') acc.conflicts += 1;
        return acc;
      },
      { fires: 0, quakes: 0, conflicts: 0 },
    );
  }, [displayGeo.features]);

  return (
    <section className={cn('map-root relative h-full min-h-0 flex-1 border-r border-white/10 bg-bg-secondary', cinematic && 'is-cinematic')}>
      <div
        ref={mapContainerRef}
        className={cn('map-container h-full w-full', viewMode === 'nvg' && 'nvg-map', viewMode === 'thermal' && 'thermal-map')}
        style={{ position: 'absolute', inset: 0 }}
      />
      <div className="map-grid-overlay" style={{ opacity: mapGridOpacity }} />
      <div className="scanner-sweep tactical-desktop-only" />

      {!mapToken && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 p-4 text-center text-sm text-amber-300">
          Missing NEXT_PUBLIC_MAPBOX_TOKEN. Add it to `.env.local` to render the map.
        </div>
      )}

      {mapError ? (
        <div className="panel absolute left-1/2 top-16 z-30 w-[min(90vw,560px)] -translate-x-1/2 border border-amber-500/35 bg-black/70 px-3 py-2 text-center text-xs text-amber-200">
          {mapError}
        </div>
      ) : null}

      {!online ? (
        <div className="panel absolute left-1/2 top-16 z-20 -translate-x-1/2 border border-red-500/30 bg-red-500/15 px-3 py-1 text-xs uppercase tracking-wide text-red-300">
          Connection lost. Displaying last known data.
        </div>
      ) : null}

      <CompassBar bearing={bearing} />

      <ThreatPips map={mapRef.current} criticalEvents={criticalEvents} />
      <MotionTracker
        events={criticalEvents.map((event) => ({
          id: event.id,
          lat: event.lat,
          lng: event.lng,
          level: event.alertLevel,
        }))}
        mapCenter={mapCenter}
        zoom={cursor.zoom}
      />

      <TacticalPresets
        currentView={{ lat: mapCenter.lat, lng: mapCenter.lng, zoom: cursor.zoom }}
        activeLayers={activeLayerKeys}
        onApplyPreset={handleApplyPreset}
      />

      <ReplayTimeline
        enabled={replayEnabled}
        playing={replayPlaying}
        progress={replayProgress}
        cursorMs={replayCursorMs}
        counts={replayCounts}
        onToggleEnabled={handleToggleReplayEnabled}
        onTogglePlaying={handleToggleReplayPlaying}
        onProgressChange={setReplayProgress}
      />

      <LayerToolbar
        toggles={toggles}
        onToggle={handleToggle}
        onToggleCategoryAll={handleToggleCategoryAll}
        externalExpandedCategory={expandedCategory}
        onExpandedCategoryChange={setExpandedCategory}
      />

      {viewMode === 'thermal' ? (
        <div className="thermal-hud tactical-desktop-only">
          <div className="thermal-hud-block">FLIR   WHOT</div>
          <div className="thermal-hud-block">Z {cursor.zoom.toFixed(1)}x</div>
          <div className="thermal-hud-block">LAT {cursor.lat.toFixed(4)}  LON {cursor.lng.toFixed(4)}</div>
          <div className="thermal-hud-right">
            <div>UTC {new Date().toISOString().slice(11, 19)}</div>
            <div>AZ {Math.round(bearing)}°</div>
          </div>
        </div>
      ) : null}

      <CoordinateDisplay lat={cursor.lat} lng={cursor.lng} zoom={cursor.zoom} />
    </section>
  );
}
