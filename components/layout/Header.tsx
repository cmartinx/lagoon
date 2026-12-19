'use client';

import Link from 'next/link';

import { useEffect, useMemo, useRef, useState } from 'react';

import { SourceHealthStrip } from '@/components/layout/SourceHealthStrip';
import { useDataStore } from '@/lib/store/data-store';
import { cn } from '@/lib/utils';
import type { ViewMode } from '@/lib/view-mode';

interface HeaderProps {
  coords: { lat: number; lng: number };
  zoom: number;
  onOpenSearch: () => void;
  onOpenCameras?: () => void;
  onOpenTrade?: () => void;
  onOpenImpact?: () => void;
  onShare?: () => void;
  shareState?: 'idle' | 'capturing' | 'copied' | 'error';
  viewMode: ViewMode;
  onToggleGlobe: () => void;
}

interface GdeltArticle {
  id?: string;
}

interface SpaceWeatherPayload {
  kpValue?: number;
}

const shareLabel: Record<NonNullable<HeaderProps['shareState']>, string> = {
  idle: 'SHARE',
  capturing: 'Sharing...',
  copied: 'Copied',
  error: 'Retry Share',
};

export function Header({
  coords,
  zoom,
  onOpenSearch,
  onOpenCameras,
  onOpenTrade,
  onOpenImpact,
  onShare,
  shareState = 'idle',
  viewMode,
  onToggleGlobe,
}: HeaderProps) {
  const [utcNow, setUtcNow] = useState<string>(() => formatUtc(new Date()));
  const mapGeo = useDataStore((state) => state.mapGeo);
  const dotCameraGeo = useDataStore((state) => state.dotCameraGeo);
  const gdelt = useDataStore((state) => state.sourceData['gdelt']);
  const spaceWeather = useDataStore((state) => state.sourceData['space-weather']);

  useEffect(() => {
    let timer: number | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      setUtcNow(formatUtc(new Date()));
      timer = window.setTimeout(tick, 1_000);
    };

    timer = window.setTimeout(tick, 1_000);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  const stats = useMemo(() => {
    let fires = 0;
    let quakes = 0;
    let conflicts = 0;

    for (const feature of mapGeo.features) {
      const layerId = String(feature.properties?.layerId ?? '');
      if (layerId === 'fires') fires += 1;
      if (layerId === 'earthquakes') quakes += 1;
      if (layerId === 'conflicts') conflicts += 1;
    }

    const gdeltArticles = Array.isArray(gdelt?.data) ? (gdelt?.data as GdeltArticle[]) : [];
    const spacePayload = (spaceWeather?.data ?? null) as SpaceWeatherPayload | null;
    const kp = typeof spacePayload?.kpValue === 'number' ? spacePayload.kpValue : 0;

    return {
      fires,
      quakes,
      conflicts,
      cameras: dotCameraGeo.features.length,
      news: gdeltArticles.length,
      kp,
    };
  }, [dotCameraGeo.features.length, gdelt?.data, mapGeo.features, spaceWeather?.data]);

  return (
    <header className="fixed left-0 right-0 top-0 z-40 flex h-9 shrink-0 items-center justify-between border-b border-emerald-500/30 bg-black/80 px-4 backdrop-blur-sm">
      <div className="data-font text-sm font-bold tracking-[0.15em] text-emerald-400">LAGOON</div>

      <div className="data-font hidden cursor-default whitespace-nowrap text-[10px] tracking-wider text-emerald-300/70 transition-colors hover:text-emerald-100/90 min-[1500px]:block">
        {Math.abs(coords.lat).toFixed(4)}°{coords.lat >= 0 ? 'N' : 'S'}&nbsp;&nbsp;
        {Math.abs(coords.lng).toFixed(4)}°{coords.lng >= 0 ? 'E' : 'W'}&nbsp;&nbsp;Z{zoom.toFixed(1)}
      </div>

      <div className="flex items-center gap-2">
        <div className="data-font flex items-center gap-2 whitespace-nowrap text-[10px] font-medium tracking-[0.02em]">
          <HeaderStat label="FIRES" value={stats.fires} />
          <span className="text-emerald-700/40">·</span>
          <HeaderStat label="QUAKES" value={stats.quakes} />
          <span className="text-emerald-700/40">·</span>
          <HeaderStat label="CONFLICTS" value={stats.conflicts} />
          <span className="text-emerald-700/40">·</span>
          <button
            type="button"
            onClick={onOpenCameras}
            title="Browse cameras (K)"
            className="header-stat-button"
          >
            <HeaderStat label="CAMS" value={stats.cameras} />
          </button>
          <span className="text-emerald-700/40">·</span>
          <HeaderStat label="NEWS" value={stats.news} />
          <span className="text-emerald-700/40">·</span>
          <span className="inline-flex items-baseline gap-1">
            <span className="text-emerald-500/60 uppercase tracking-wider">KP</span>
            <span
              className={cn(
                'stat-value',
                stats.kp >= 6 ? 'text-red-400' : stats.kp >= 4 ? 'text-amber-400' : 'text-green-400',
              )}
            >
              {Number(stats.kp.toFixed(1))}
            </span>
          </span>
        </div>

        <div className="hidden min-[1700px]:block">
          <SourceHealthStrip />
        </div>

        <button
          type="button"
          onClick={onOpenCameras}
          className="data-font whitespace-nowrap rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
        >
          CAMERAS <span className="text-emerald-600/70">K</span>
        </button>

        <button
          type="button"
          onClick={onOpenTrade}
          className="data-font whitespace-nowrap rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
        >
          TRADE <span className="text-emerald-600/70">T</span>
        </button>

        <button
          type="button"
          onClick={onOpenImpact}
          className="data-font whitespace-nowrap rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
        >
          IMPACT <span className="text-emerald-600/70">I</span>
        </button>

        <Link
          href="/research"
          className="data-font whitespace-nowrap rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
        >
          RESEARCH
        </Link>

        <Link
          href="/contracts"
          className="data-font whitespace-nowrap rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
        >
          CONTRACTS
        </Link>

        <button
          type="button"
          onClick={onOpenSearch}
          className="data-font whitespace-nowrap rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
        >
          SEARCH <span className="text-emerald-600/70">/</span>
        </button>
        <button
          type="button"
          onClick={onShare}
          disabled={shareState === 'capturing'}
          className={cn(
            'data-font whitespace-nowrap rounded-none border px-2 py-0.5 text-[10px] transition-colors',
            shareState === 'copied'
              ? 'border-emerald-600/50 bg-emerald-500/10 text-emerald-300'
              : shareState === 'error'
                ? 'border-red-500/40 bg-red-500/10 text-red-300'
                : 'border-emerald-700/30 text-emerald-400/70 hover:border-emerald-500/50 hover:text-emerald-300',
          )}
        >
          {shareLabel[shareState]} <span className="text-emerald-600/70">S</span>
        </button>
        <button
          type="button"
          onClick={onToggleGlobe}
          className={cn(
            'data-font rounded-none border border-emerald-700/30 px-2 py-0.5 text-[10px] text-emerald-400/70 transition-colors hover:border-emerald-500/50 hover:text-emerald-300',
            viewMode === 'thermal' && 'border-white/20 text-white/70',
          )}
        >
          GLOBE <span className="text-emerald-600/70">G</span>
        </button>
        <div className="data-font ml-2 hidden whitespace-nowrap text-[10px] text-emerald-300/60 lg:block">{utcNow}</div>
      </div>
    </header>
  );
}

function HeaderStat({ label, value }: { label: string; value: number }) {
  const prev = useRef<number>(value);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), 500);
    return () => window.clearTimeout(timer);
  }, [value]);

  return (
    <span className={cn('inline-flex items-baseline gap-1', value === 0 && 'opacity-30')}>
      <span className="text-emerald-500/60 uppercase tracking-wider">{label}</span>
      <span className={cn('stat-value', flash && 'stat-flash')}>
        {value.toLocaleString()}
      </span>
    </span>
  );
}

function formatUtc(date: Date) {
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase();
  const year = date.getUTCFullYear();
  const time = date.toISOString().slice(11, 16);
  return `${day} ${month} ${year} ${time} UTC`;
}
