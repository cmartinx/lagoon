'use client';

import { useEffect, useRef, useState } from 'react';

import { COMMODITIES } from '@/lib/data/trade-routes';
import { SEVERITY_RAMP_CSS } from '@/lib/globe/GlobeDots';

interface GlobeLegendCounts {
  cameras: number;
  earthquakes: number;
  conflicts: number;
  fires: number;
  conflictsAreSample?: boolean;
}

// Eases a displayed number toward its target so legend totals count up instead of snapping.
function useCountUp(target: number, durationMs = 900): number {
  const [value, setValue] = useState(0);
  const valueRef = useRef(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      valueRef.current = target;
      setValue(target);
      return;
    }

    const from = valueRef.current;
    const startedAt = performance.now();
    let frame = 0;

    const step = (now: number) => {
      const t = Math.min((now - startedAt) / durationMs, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(from + (target - from) * eased);
      valueRef.current = next;
      setValue(next);
      if (t < 1) frame = window.requestAnimationFrame(step);
    };

    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [target, durationMs]);

  return value;
}

function LegendRow({ kind, count, label, note }: { kind: string; count: number; label: string; note?: string }) {
  const shown = useCountUp(count);
  return (
    <div className="globe-legend-row">
      <span className={`legend-dot ${kind}`} />
      <span className="globe-legend-count">{shown.toLocaleString()}</span>
      <span className="globe-legend-label">{label}</span>
      {note ? <span className="globe-legend-note">{note}</span> : null}
    </div>
  );
}

interface GlobeOverlayUIProps {
  hintVisible: boolean;
  counts: GlobeLegendCounts;
  onEnterDashboard: () => void;
}

export function GlobeOverlayUI({ hintVisible, counts, onEnterDashboard }: GlobeOverlayUIProps) {
  const [utcNow, setUtcNow] = useState(() => new Date().toUTCString());

  useEffect(() => {
    let timer: number | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      setUtcNow(new Date().toUTCString());
      timer = window.setTimeout(tick, 1000);
    };

    timer = window.setTimeout(tick, 1000);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="globe-overlay-ui">
      <div className="globe-overlay-top">
        <div>
          <h1 className="globe-brand">LAGOON</h1>
          <div className="globe-subtitle">Global Intelligence Platform</div>
          <button type="button" className="globe-enter-button" onClick={onEnterDashboard}>
            Enter dashboard <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="globe-utc">{utcNow}</div>
      </div>

      <div className="globe-overlay-bottom">
        <div className={hintVisible ? 'globe-hint visible' : 'globe-hint'}>Click to explore · Press ENTER for dashboard</div>

        <div className="globe-legend">
          <LegendRow kind="camera" count={counts.cameras} label="cameras" />
          <LegendRow kind="earthquake" count={counts.earthquakes} label="quakes" />
          <LegendRow
            kind="conflict"
            count={counts.conflicts}
            label="conflicts"
            note={counts.conflictsAreSample ? 'sample' : undefined}
          />
          <LegendRow kind="fire" count={counts.fires} label="fires" />
          <div className="globe-severity-key" aria-label="Severity scale: column height and colour">
            <span>low</span>
            <i style={{ background: `linear-gradient(90deg, ${SEVERITY_RAMP_CSS})` }} />
            <span>high</span>
          </div>
          <div className="globe-trade-key" aria-label="Trade lanes">
            {COMMODITIES.map((commodity) => (
              <span key={commodity.id}>
                <i style={{ background: commodity.color }} />
                {commodity.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
