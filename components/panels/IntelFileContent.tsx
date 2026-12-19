'use client';

import { useMemo } from 'react';

import { AffectedContracts } from '@/components/contracts/AffectedContracts';
import { HeadlineList, LiveVideoSection, QuoteRows } from '@/components/panels/SituationSections';
import { useHeadlines } from '@/hooks/useHeadlines';
import { useMarketQuotes } from '@/hooks/useMarketQuotes';
import { computeChokepointStatus } from '@/lib/data/trade-stress';
import { instrumentsForCommodities, isConflictLayer, isDisasterLayer } from '@/lib/markets/instruments';
import { keywordsFromText, relatedHeadlines } from '@/lib/news/related';
import { camerasFromGeo, distanceKm, formatDistance, nearestCameras, type BrowsableCamera } from '@/lib/cameras/browse';
import { useDataStore } from '@/lib/store/data-store';

interface IntelFileData {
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
}

interface IntelFileContentProps {
  data: IntelFileData | null;
  onOpenOps?: () => void;
  onLocate?: (view: { lat: number; lng: number; zoom: number }) => void;
  onOpenCamera?: (camera: BrowsableCamera, list: BrowsableCamera[]) => void;
}

const NEARBY_RADIUS_KM = 150;
const CHOKEPOINT_REACH_KM = 600;

const LAYER_LABELS: Record<string, string> = {
  conflicts: 'Conflict',
  earthquakes: 'Earthquake',
  fires: 'Fire',
  volcanoes: 'Volcano',
  outbreaks: 'Outbreak',
  flights: 'Flight',
  maritime: 'Vessel',
  'weather-alerts': 'Weather alert',
  'news-events': 'News event',
  news: 'News',
  'gdelt-conflict': 'Conflict report',
  'gdelt-unrest': 'Unrest report',
  'gdelt-disaster': 'Disaster report',
  'gdelt-breaking': 'Breaking report',
  'gdacs-disasters': 'Disaster',
  'internet-outages': 'Internet outage',
  'border-wait': 'Border crossing',
  jamming: 'GPS interference',
  bases: 'Military base',
  nuclear: 'Nuclear facility',
  cables: 'Undersea cable',
  pipelines: 'Pipeline',
  power: 'Power outage',
  radiation: 'Radiation monitor',
  scanners: 'Radio scanner',
  aqi: 'Air quality',
  flood: 'Flood gauge',
  aurora: 'Aurora',
};

// Kinds of thing a prediction contract can turn on. Flights, vessels and fixed sites are left out.
const CONTRACT_LAYERS = new Set([
  'conflicts', 'earthquakes', 'fires', 'volcanoes', 'outbreaks', 'weather-alerts', 'news-events', 'news', 'gdelt-conflict', 'gdelt-unrest',
  'gdelt-disaster', 'gdelt-breaking', 'gdacs-disasters', 'internet-outages', 'jamming', 'radiation',
]);

function magnitudeOf(data: IntelFileData): number | null {
  const fact = data.facts?.find((item) => /magnitude/i.test(item.label))?.value;
  const match = /(\d+(?:\.\d+)?)/.exec(fact ?? '') ?? /\bM\s?(\d(?:\.\d)?)\b/.exec(data.title);
  const value = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(value) && value > 0 && value <= 10 ? value : null;
}

function layerLabel(layer?: string): string {
  if (!layer) return 'Event';
  return LAYER_LABELS[layer] ?? layer.replace(/-/g, ' ');
}

function formatDTG(timestamp: string): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  const day = d.getUTCDate().toString().padStart(2, '0');
  const hours = d.getUTCHours().toString().padStart(2, '0');
  const mins = d.getUTCMinutes().toString().padStart(2, '0');
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${day}${hours}${mins}Z ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function safeLink(link?: string): string | null {
  if (!link) return null;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

// One card layout for anything you can click: what it is, when, where, the facts, and what is around it.
export function IntelFileContent({ data, onOpenOps, onLocate, onOpenCamera }: IntelFileContentProps) {
  const mapGeo = useDataStore((state) => state.mapGeo);
  const dotCameraGeo = useDataStore((state) => state.dotCameraGeo);

  const hasPosition = typeof data?.lat === 'number' && typeof data?.lng === 'number';
  const lat = data?.lat ?? 0;
  const lng = data?.lng ?? 0;

  const nearby = useMemo(() => {
    if (!hasPosition) return [];
    const counts = new Map<string, number>();

    for (const feature of mapGeo.features) {
      if (feature.geometry?.type !== 'Point') continue;
      const [featureLng, featureLat] = feature.geometry.coordinates;
      if (distanceKm({ lat, lng }, { lat: featureLat, lng: featureLng }) > NEARBY_RADIUS_KM) continue;
      const layer = String(feature.properties?.layerId ?? '');
      if (!layer || layer === 'cameras') continue;
      counts.set(layer, (counts.get(layer) ?? 0) + 1);
    }

    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [hasPosition, lat, lng, mapGeo.features]);

  const nearbyCameras = useMemo(() => {
    if (!hasPosition) return [];
    return nearestCameras(camerasFromGeo(dotCameraGeo), { lat, lng }, 9).filter(
      (camera) => distanceKm({ lat, lng }, camera) <= NEARBY_RADIUS_KM,
    );
  }, [dotCameraGeo, hasPosition, lat, lng]);

  const market = useMarketQuotes();
  const headlines = useHeadlines();
  const conflict = isConflictLayer(data?.layer);
  const disaster = isDisasterLayer(data?.layer);

  // A conflict report near a chokepoint brings up the benchmarks for the lanes that run through it.
  const benchmarkQuotes = useMemo(() => {
    if (!conflict) return [];
    const commodities = hasPosition
      ? computeChokepointStatus([])
          .filter((status) => distanceKm({ lat, lng }, status.chokepoint) <= CHOKEPOINT_REACH_KM)
          .flatMap((status) => status.routes.map((route) => route.commodity))
      : [];
    const ids = instrumentsForCommodities([...new Set(commodities)], true);
    return market.quotes.filter((quote) => ids.includes(quote.id));
  }, [conflict, hasPosition, lat, lng, market.quotes]);

  const locationText = data?.facts?.find((fact) => /location|country|place|region/i.test(fact.label))?.value;
  const related = useMemo(
    () => (data && data.layer !== 'news' ? relatedHeadlines(headlines, keywordsFromText(data.title, locationText), 4) : []),
    [data, headlines, locationText],
  );

  if (!data) {
    return <div className="p-4 text-xs text-text-secondary">Nothing selected. Click any marker on the map.</div>;
  }

  const videoSubject = (locationText ?? data.title).replace(/^.*\bof\b\s*/i, '').slice(0, 50).trim();

  const link = safeLink(data.link);

  return (
    <div className="intel-card">
      <div className="intel-card-top">
        <span className="intel-card-type">{layerLabel(data.layer)}</span>
        <span className="intel-card-time">{formatDTG(data.timestamp)}</span>
      </div>

      <h2 className="intel-card-title">{data.title}</h2>

      <div className="intel-card-where">
        <span>{data.source}</span>
        {hasPosition ? (
          <span>
            {Math.abs(lat).toFixed(4)}°{lat >= 0 ? 'N' : 'S'} {Math.abs(lng).toFixed(4)}°{lng >= 0 ? 'E' : 'W'}
          </span>
        ) : null}
      </div>

      {data.facts && data.facts.length > 0 ? (
        <dl className="intel-card-facts">
          {data.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {data.description ? <p className="intel-card-text">{data.description}</p> : null}

      {link ? (
        <a className="intel-card-link" href={link} target="_blank" rel="noopener noreferrer">
          Open source article ↗
        </a>
      ) : null}

      {data.layer && CONTRACT_LAYERS.has(data.layer) ? (
        <>
          <div className="intel-card-section">Prediction contracts this may affect</div>
          <AffectedContracts
            event={{
              id: `${data.layer}:${data.id}`,
              layer: data.layer,
              title: data.title,
              lat: hasPosition ? lat : null,
              lng: hasPosition ? lng : null,
              magnitude: magnitudeOf(data),
              time: Date.parse(data.timestamp) || null,
            }}
          />
        </>
      ) : null}

      {benchmarkQuotes.length > 0 ? (
        <>
          <div className="intel-card-section">Benchmarks to watch</div>
          <QuoteRows quotes={benchmarkQuotes} />
        </>
      ) : null}

      {related.length > 0 ? (
        <>
          <div className="intel-card-section">Related headlines</div>
          <HeadlineList headlines={related} />
        </>
      ) : null}

      {(conflict || disaster) && videoSubject.length >= 3 ? (
        <>
          <div className="intel-card-section">Live video</div>
          <LiveVideoSection
            query={`${videoSubject} ${disaster ? layerLabel(data.layer).toLowerCase() : ''} live`.replace(/\s+/g, ' ')}
            context={data.title}
          />
        </>
      ) : null}

      {hasPosition ? (
        <>
          <div className="intel-card-section">Within {NEARBY_RADIUS_KM} km</div>
          {nearby.length === 0 && nearbyCameras.length === 0 ? (
            <p className="intel-card-muted">Nothing else reported nearby.</p>
          ) : (
            <ul className="intel-card-nearby">
              {nearby.map(([layer, count]) => (
                <li key={layer}>
                  <strong>{count.toLocaleString()}</strong> {layerLabel(layer).toLowerCase()}
                  {count === 1 ? '' : 's'}
                </li>
              ))}
              {nearbyCameras.length > 0 ? (
                <li>
                  <button type="button" onClick={() => onOpenCamera?.(nearbyCameras[0], nearbyCameras)}>
                    <strong>{nearbyCameras.length}</strong> camera{nearbyCameras.length === 1 ? '' : 's'}, nearest{' '}
                    {formatDistance(distanceKm({ lat, lng }, nearbyCameras[0]))} away →
                  </button>
                </li>
              ) : null}
            </ul>
          )}

          <div className="intel-card-actions">
            {onLocate ? (
              <button type="button" onClick={() => onLocate({ lat, lng, zoom: 9 })}>
                Locate
              </button>
            ) : null}
            {onOpenOps ? (
              <button type="button" onClick={onOpenOps}>
                Operational picture →
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
