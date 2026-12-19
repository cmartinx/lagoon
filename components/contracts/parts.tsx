'use client';

import { useId, useMemo, useState } from 'react';

import type { Reason, Tier } from '@/lib/contracts/score';

// Small shared pieces of the contract views. Relevance is drawn in the interface green; anything that
// expresses how severe an event is uses the separate severity ramp.

export const TIER_LABEL: Record<Tier, string> = {
  criterion: 'On the resolution test',
  driver: 'Likely driver',
  context: 'Context',
};

export const TIER_BLURB: Record<Tier, string> = {
  criterion: 'The kind of thing the rules count, where and when they say.',
  driver: 'Could move the odds, but is not what the rules count.',
  context: 'Same place or subject. Background only.',
};

export function pct(value: number | null, digits = 0): string {
  if (value === null) return '—';
  const scaled = value * 100;
  if (scaled > 0 && scaled < 1) return '<1%';
  if (scaled > 99 && scaled < 100) return '>99%';
  return `${scaled.toFixed(digits)}%`;
}

export function ago(time: number, now = Date.now()): string {
  if (!time) return '';
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function until(time: number | null, now = Date.now()): string {
  if (time === null) return 'No close date';
  const days = (time - now) / 86_400_000;
  if (days < 0) return 'Closed';
  if (days < 1) return `Closes in ${Math.max(1, Math.round(days * 24))}h`;
  if (days < 60) return `Closes in ${Math.round(days)}d`;
  if (days < 730) return `Closes in ${Math.round(days / 30)} months`;
  return `Closes ${new Date(time).getUTCFullYear()}`;
}

export function money(value: number): string {
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}k`;
  return `$${Math.round(value)}`;
}

// The relevance score as a short meter with its number.
export function ScoreMeter({ score, tier }: { score: number; tier: Tier }) {
  return (
    <div className={`cx-score is-${tier}`} title={`Relevance ${score} of 100`}>
      <span className="cx-score-num">{score}</span>
      <span className="cx-score-track" aria-hidden="true">
        <span className="cx-score-fill" style={{ width: `${score}%` }} />
      </span>
    </div>
  );
}

export function Why({ reasons }: { reasons: Reason[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const shown = reasons.filter((reason) => reason.text);
  if (shown.length === 0) return null;
  // Lead with what disqualifies the item, if anything, then with what is specific to it; the first
  // reason is usually the generic one about its kind.
  const lead = [...shown.filter((reason) => reason.points < 0), ...shown.slice(1).filter((reason) => reason.points >= 0), shown[0]].slice(0, 2);
  return (
    <div className="cx-why">
      <p className="cx-why-line">
        {lead.map((reason) => reason.text).join(' ')}{' '}
        {shown.length > 1 ? (
          <button type="button" className="cx-why-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>
            {open ? 'Hide scoring' : 'Show scoring'}
          </button>
        ) : null}
      </p>
      {open ? (
        <ul id={id} className="cx-why-list">
          {shown.map((reason) => (
            <li key={reason.text}>
              <span className={reason.points < 0 ? 'is-minus' : reason.points === 0 ? 'is-zero' : ''}>
                {reason.points > 0 ? '+' : ''}
                {Math.round(reason.points)}
              </span>
              {reason.text}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function SampleTag() {
  return (
    <span className="cx-sample" title="Built-in demonstration data, not a live report">
      SAMPLE DATA
    </span>
  );
}

// A plain line for a daily series. Width follows the container; height is fixed.
export function MiniLine({ points, height = 44 }: { points: Array<{ value: number }>; height?: number }) {
  const path = useMemo(() => {
    if (points.length < 2) return '';
    const values = points.map((point) => point.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    return points
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${((index / (points.length - 1)) * 300).toFixed(1)},${(height - 4 - ((point.value - min) / span) * (height - 8)).toFixed(1)}`)
      .join(' ');
  }, [points, height]);
  if (!path) return <div className="cx-mini is-empty" style={{ height }} />;
  return (
    <svg className="cx-mini" viewBox={`0 0 300 ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
