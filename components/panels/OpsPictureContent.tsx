'use client';

import { useEffect, useMemo, useState } from 'react';

import { cn } from '@/lib/utils';

interface OpsTarget {
  lat: number;
  lng: number;
  radiusKm: number;
  label?: string;
}

interface OpsPictureContentProps {
  target: OpsTarget | null;
  onPlayAudio: (audio: {
    feedName: string;
    location: string;
    listeners?: number;
    streamUrl: string;
    type: 'scanner' | 'atc';
  }) => void;
}

type SectionKey =
  | 'cameras'
  | 'audio'
  | 'weather'
  | 'environmental'
  | 'activity'
  | 'flights'
  | 'infrastructure'
  | 'signals'
  | 'news'
  | 'satellite';

interface SectionState {
  status: 'loading' | 'loaded' | 'empty' | 'error';
  data: Array<Record<string, unknown>>;
  message?: string;
}

const sectionOrder: Array<{ key: SectionKey; label: string }> = [
  { key: 'cameras', label: 'CAMERAS' },
  { key: 'audio', label: 'AUDIO' },
  { key: 'weather', label: 'WEATHER' },
  { key: 'environmental', label: 'ENVIRONMENTAL' },
  { key: 'activity', label: 'ACTIVITY' },
  { key: 'flights', label: 'FLIGHTS' },
  { key: 'infrastructure', label: 'INFRASTRUCTURE' },
  { key: 'signals', label: 'SIGNALS' },
  { key: 'news', label: 'NEWS' },
  { key: 'satellite', label: 'SATELLITE' },
];

function initialSectionState(): Record<SectionKey, SectionState> {
  return {
    cameras: { status: 'loading', data: [] },
    audio: { status: 'loading', data: [] },
    weather: { status: 'loading', data: [] },
    environmental: { status: 'loading', data: [] },
    activity: { status: 'loading', data: [] },
    flights: { status: 'loading', data: [] },
    infrastructure: { status: 'loading', data: [] },
    signals: { status: 'loading', data: [] },
    news: { status: 'loading', data: [] },
    satellite: { status: 'loading', data: [] },
  };
}

function ensureArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
}

function normalizeSections(payload: Record<string, unknown>) {
  const cameras = ensureArray(payload.cameras);
  const dotCameras = ensureArray((payload.dotCameras as Record<string, unknown> | undefined)?.cameras);

  const scanners = ensureArray((payload.scannerFeeds as Record<string, unknown> | undefined)?.feeds);
  const airports = ensureArray((payload.atcFeeds as Record<string, unknown> | undefined)?.airports);
  const atcRows = airports.flatMap((airport) => {
    const feeds = ensureArray(airport.feeds);
    return feeds.map((feed) => ({
      type: 'atc',
      name: `${String(airport.name ?? airport.icao ?? 'ATC')} · ${String(feed.label ?? 'Feed')}`,
      streamUrl: feed.streamUrl,
      location: airport.icao,
    }));
  });
  const scannerRows = scanners.map((feed) => ({
    type: 'scanner',
    name: feed.name,
    location: `${String(feed.county ?? '')} ${String(feed.state ?? '')}`,
    streamUrl: feed.streamUrl,
    listeners: feed.listeners,
  }));

  const weather = [
    {
      title: 'Radar',
      status: ((payload.radar as Record<string, unknown> | undefined)?.radar as Record<string, unknown> | undefined)
        ?.past
        ? 'Active'
        : 'Unavailable',
    },
    {
      title: 'Weather Alerts',
      status: ((payload.weather as Record<string, unknown> | undefined)?.result as Record<string, unknown> | undefined)
        ?.alerts
        ? 'Live'
        : 'Unknown',
    },
  ];

  const environmental = [
    ...ensureArray((payload.radiation as Record<string, unknown> | undefined)?.measurements),
    ...ensureArray((payload.airQuality as Record<string, unknown> | undefined)?.stations),
    ...ensureArray((payload.waterGauges as Record<string, unknown> | undefined)?.gauges),
    ...ensureArray((payload.powerOutages as Record<string, unknown> | undefined)?.outages),
  ];

  const activity = [...ensureArray(payload.conflicts), ...ensureArray(payload.quakes), ...ensureArray(payload.fires)];

  const flights = ensureArray(payload.flights);
  const infrastructure = ensureArray((payload.infrastructure as Record<string, unknown> | undefined)?.facilities);

  const signals = [payload.gpsJamming, payload.internetStatus, payload.powerOutages]
    .filter(Boolean)
    .map((signal, idx) => ({ id: `signal-${idx}`, ...(signal as Record<string, unknown>) }));

  const news = ensureArray(payload.news);
  const satellite = [payload.satellite].filter(Boolean) as Array<Record<string, unknown>>;

  return {
    cameras: [...cameras, ...dotCameras],
    audio: [...scannerRows, ...atcRows],
    weather,
    environmental,
    activity,
    flights,
    infrastructure,
    signals,
    news,
    satellite,
  } as Record<SectionKey, Array<Record<string, unknown>>>;
}

export function OpsPictureContent({ target, onPlayAudio }: OpsPictureContentProps) {
  const [sections, setSections] = useState<Record<SectionKey, SectionState>>(initialSectionState);
  const [collapsed, setCollapsed] = useState<Record<SectionKey, boolean>>(() =>
    Object.fromEntries(sectionOrder.map((section) => [section.key, false])) as Record<SectionKey, boolean>,
  );

  useEffect(() => {
    if (!target) return;

    let cancelled = false;
    const timers: number[] = [];
    setSections(initialSectionState());

    fetch(`/api/ops-picture?lat=${target.lat}&lng=${target.lng}&radius=${target.radiusKm}`)
      .then((response) => {
        if (!response.ok) throw new Error(`Failed with ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        if (cancelled) return;

        const normalized = normalizeSections(payload as Record<string, unknown>);

        sectionOrder.forEach((section, index) => {
          const timer = window.setTimeout(() => {
            if (cancelled) return;
            const rows = normalized[section.key];
            setSections((current) => ({
              ...current,
              [section.key]: {
                status: rows.length ? 'loaded' : 'empty',
                data: rows,
                message: rows.length ? undefined : 'No coverage',
              },
            }));
          }, index * 65);

          timers.push(timer);
        });
      })
      .catch(() => {
        if (cancelled) return;
        setSections(() => {
          const failed = initialSectionState();
          for (const section of sectionOrder) {
            failed[section.key] = {
              status: 'error',
              data: [],
              message: 'Timeout',
            };
          }
          return failed;
        });
      });

    return () => {
      cancelled = true;
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [target]);

  const sortedSections = useMemo(() => {
    return [...sectionOrder].sort((a, b) => {
      const sa = sections[a.key];
      const sb = sections[b.key];

      const wa = sa.status === 'loaded' && sa.data.length > 0 ? 0 : sa.status === 'loading' ? 1 : 2;
      const wb = sb.status === 'loaded' && sb.data.length > 0 ? 0 : sb.status === 'loading' ? 1 : 2;

      return wa - wb;
    });
  }, [sections]);

  if (!target) {
    return <div className="p-3 text-xs text-text-secondary">Select a map location to assemble an operational picture.</div>;
  }

  return (
    <div>
      <div className="border-b border-emerald-500/10 px-3 py-2">
        <div className="data-font text-[10px] uppercase tracking-[0.18em] text-emerald-300">Operational Picture</div>
        <div className="text-xs text-text-secondary">
          {target.label ?? 'Selected location'} · {target.lat.toFixed(4)}, {target.lng.toFixed(4)} · {target.radiusKm}km
        </div>
      </div>

      {sortedSections.map((section) => {
        const state = sections[section.key];
        const isOpen = !collapsed[section.key];

        return (
          <section key={section.key}>
            <button
              type="button"
              className="ops-section-header w-full"
              onClick={() => setCollapsed((current) => ({ ...current, [section.key]: !current[section.key] }))}
            >
              <span>{section.label}</span>
              <span
                className={cn('ops-badge', (state.status === 'error' || state.status === 'empty') && 'unavailable')}
              >
                {state.status === 'loading' ? '...' : state.status === 'loaded' ? state.data.length : state.message}
              </span>
            </button>

            {isOpen ? (
              <div className="space-y-1 p-3 text-xs text-text-secondary">
                {state.status === 'loaded' ? (
                  state.data.slice(0, 20).map((item, idx) => (
                    <div
                      key={`${section.key}-${idx}-${String(item.id ?? item.title ?? item.name ?? 'item')}`}
                      className="border border-white/10 bg-black/20 px-2 py-1.5"
                    >
                      <div className="text-text-primary">{String(item.title ?? item.name ?? item.eventType ?? 'Item')}</div>
                      <div className="mt-1 text-[10px] text-text-muted">
                        {String(item.location ?? item.country ?? item.status ?? item.aqi ?? item.usvh ?? '')}
                      </div>

                      {section.key === 'audio' && item.streamUrl ? (
                        <button
                          type="button"
                          className="mt-2 border border-emerald-500/30 px-2 py-1 text-[10px] uppercase tracking-wide text-emerald-300"
                          onClick={() =>
                            onPlayAudio({
                              feedName: String(item.name ?? 'Audio Feed'),
                              location: String(item.location ?? 'Unknown'),
                              listeners: Number(item.listeners ?? 0) || undefined,
                              streamUrl: String(item.streamUrl),
                              type: String(item.type ?? 'scanner') === 'atc' ? 'atc' : 'scanner',
                            })
                          }
                        >
                          Play
                        </button>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <div className="text-xs text-text-muted">{state.message ?? 'No data.'}</div>
                )}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
