'use client';

import { useMemo, useRef, useState } from 'react';

import type { Tier } from '@/lib/contracts/score';

export interface ChartMarker {
  id: string;
  time: number;
  tier: Tier;
  label: string;
}

interface Props {
  points: Array<{ day: string; value: number }>;
  // The live price, drawn as the last point so the line reaches today.
  now: number;
  live: number | null;
  markers: ChartMarker[];
  activeId: string | null;
  onActive: (id: string | null) => void;
  note?: string;
}

const W = 1000;
const H = 240;
const PAD = { top: 14, bottom: 22 };

// The contract's YES price over its life, with the linked events and headlines pinned to the days they
// happened, so a move in the odds can be read against what Lagoon saw.
export function OddsChart({ points, now, live, markers, activeId, onActive, note }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const model = useMemo(() => {
    const series = points.map((point) => ({ time: Date.parse(`${point.day}T12:00:00Z`), value: point.value }));
    if (live !== null) series.push({ time: now, value: live });
    const hasLine = series.length >= 2;
    const markerTimes = markers.map((marker) => marker.time).filter((time) => time > 0);
    const start = hasLine ? series[0].time : Math.min(now - 30 * 86_400_000, ...markerTimes);
    const span = Math.max(1, now - start);
    const values = series.map((point) => point.value);
    let low = hasLine ? Math.min(...values) : 0;
    let high = hasLine ? Math.max(...values) : 1;
    const pad = Math.max(0.03, (high - low) * 0.18);
    low = Math.max(0, low - pad);
    high = Math.min(1, high + pad);
    const x = (time: number) => ((time - start) / span) * W;
    const y = (value: number) => PAD.top + (1 - (value - low) / (high - low || 1)) * (H - PAD.top - PAD.bottom);
    const line = hasLine ? series.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.time).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ') : '';
    const area = hasLine ? `${line} L${x(series[series.length - 1].time).toFixed(1)},${H - PAD.bottom} L${x(series[0].time).toFixed(1)},${H - PAD.bottom} Z` : '';
    const grid = [0, 1, 2, 3].map((step) => low + ((high - low) * step) / 3);
    return { series, hasLine, start, span, low, high, x, y, line, area, grid };
  }, [points, live, now, markers]);

  const nearest = hover === null || !model.hasLine ? null : model.series.reduce((best, point) => (Math.abs(point.time - hover) < Math.abs(best.time - hover) ? point : best));

  const placed = markers.filter((marker) => marker.time >= model.start && marker.time <= now);

  return (
    <div className="cx-chart">
      <div
        ref={frame}
        className="cx-chart-frame"
        onMouseMove={(event) => {
          const box = frame.current?.getBoundingClientRect();
          if (box) setHover(model.start + ((event.clientX - box.left) / box.width) * model.span);
        }}
        onMouseLeave={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="YES price history">
          <defs>
            <linearGradient id="cx-area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
            </linearGradient>
          </defs>
          {model.grid.map((value) => (
            <line key={value} className="cx-chart-grid" x1="0" x2={W} y1={model.y(value)} y2={model.y(value)} />
          ))}
          {model.hasLine ? (
            <>
              <path className="cx-chart-area" d={model.area} />
              <path className="cx-chart-line" d={model.line} pathLength={1} />
            </>
          ) : null}
          {placed.map((marker) => (
            <line
              key={marker.id}
              className={`cx-chart-pin is-${marker.tier}${activeId === marker.id ? ' is-active' : ''}`}
              x1={model.x(marker.time)}
              x2={model.x(marker.time)}
              y1={PAD.top}
              y2={H - PAD.bottom}
            />
          ))}
          {nearest ? <line className="cx-chart-cursor" x1={model.x(nearest.time)} x2={model.x(nearest.time)} y1={PAD.top} y2={H - PAD.bottom} /> : null}
        </svg>

        {model.hasLine
          ? model.grid.map((value) => (
              <span key={value} className="cx-chart-ylabel" style={{ top: `${(model.y(value) / H) * 100}%` }}>
                {Math.round(value * 100)}%
              </span>
            ))
          : null}

        {nearest ? (
          <div className="cx-chart-tip" style={{ left: `${Math.min(88, Math.max(4, (model.x(nearest.time) / W) * 100))}%` }}>
            <strong>{(nearest.value * 100).toFixed(1)}%</strong>
            <span>{nearest.time === now ? 'now' : new Date(nearest.time).toISOString().slice(0, 10)}</span>
          </div>
        ) : null}

        {!model.hasLine ? <p className="cx-chart-empty">{note ?? 'No price history to draw.'}</p> : null}
      </div>

      <div className="cx-rail" aria-label="Linked items by date">
        {placed.map((marker) => (
          <button
            key={marker.id}
            type="button"
            className={`cx-rail-dot is-${marker.tier}${activeId === marker.id ? ' is-active' : ''}`}
            style={{ left: `${(model.x(marker.time) / W) * 100}%` }}
            title={marker.label}
            aria-label={marker.label}
            onMouseEnter={() => onActive(marker.id)}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive(marker.id)}
            onBlur={() => onActive(null)}
            onClick={() => document.getElementById(`cx-item-${marker.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          />
        ))}
        <span className="cx-rail-label is-left">{new Date(model.start).toISOString().slice(0, 10)}</span>
        <span className="cx-rail-label is-right">today</span>
      </div>
    </div>
  );
}
