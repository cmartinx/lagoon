'use client';

import { useMemo } from 'react';

interface ReplayTimelineProps {
  enabled: boolean;
  playing: boolean;
  progress: number;
  cursorMs: number;
  counts: {
    fires: number;
    quakes: number;
    conflicts: number;
  };
  onToggleEnabled: () => void;
  onTogglePlaying: () => void;
  onProgressChange: (progress: number) => void;
}

function formatTimeLabel(cursorMs: number) {
  const dt = new Date(cursorMs);
  return `${dt.toISOString().slice(5, 10)} ${dt.toISOString().slice(11, 16)}Z`;
}

export function ReplayTimeline({
  enabled,
  playing,
  progress,
  cursorMs,
  counts,
  onToggleEnabled,
  onTogglePlaying,
  onProgressChange,
}: ReplayTimelineProps) {
  const timelineLabel = useMemo(() => formatTimeLabel(cursorMs), [cursorMs]);

  return (
    <div className={`replay-timeline tactical-frame tactical-frame-sm ${enabled ? 'is-enabled' : 'is-collapsed'}`}>
      <div className="replay-timeline-top">
        <button
          type="button"
          className={`replay-toggle ${enabled ? 'is-on' : ''}`}
          onClick={onToggleEnabled}
        >
          24H REPLAY
        </button>

        <button
          type="button"
          className="replay-play"
          onClick={onTogglePlaying}
          disabled={!enabled}
        >
          {playing ? 'PAUSE' : 'PLAY'}
        </button>

        <div className="replay-time">{timelineLabel}</div>
      </div>

      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={progress}
        disabled={!enabled}
        onChange={(event) => onProgressChange(Number(event.target.value))}
        className="replay-slider"
      />

      <div className="replay-counts">
        <span>FIRES {counts.fires.toLocaleString()}</span>
        <span>·</span>
        <span>QUAKES {counts.quakes.toLocaleString()}</span>
        <span>·</span>
        <span>CONFLICTS {counts.conflicts.toLocaleString()}</span>
      </div>
    </div>
  );
}
