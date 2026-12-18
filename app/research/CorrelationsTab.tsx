'use client';

import { useCallback, useState } from 'react';

import type { CorrelationRow, ScanResult } from '@/lib/research/correlation';

type ScanResponse = ScanResult & {
  series: Array<{ id: string; label: string; kind: string; days: number }>;
  error?: string;
};

interface Profile {
  a: string;
  b: string;
  profile: Array<{ lag: number; r: number; n: number }>;
}

function LagChart({ data }: { data: Profile }) {
  const width = 640;
  const height = 190;
  const pad = { left: 44, right: 12, top: 16, bottom: 30 };
  const max = Math.max(0.1, ...data.profile.map((point) => Math.abs(point.r)));
  const band = (width - pad.left - pad.right) / data.profile.length;
  const zero = pad.top + (height - pad.top - pad.bottom) / 2;
  const scale = (height - pad.top - pad.bottom) / 2 / max;

  return (
    <div className="research-card">
      <h3>
        {data.a} against {data.b}
      </h3>
      <p className="research-note">
        Bars to the right of the line: {data.a} moved first. Bars to the left: {data.b} moved first. A relationship that
        only shows up on the same day cannot be traded on.
      </p>
      <svg viewBox={`0 0 ${width} ${height}`} className="research-chart" role="img" aria-label="Correlation by lead and lag">
        <line x1={pad.left} x2={width - pad.right} y1={zero} y2={zero} className="research-axis" />
        {data.profile.map((point, index) => {
          const barHeight = Math.abs(point.r) * scale;
          const x = pad.left + index * band + band * 0.18;
          return (
            <g key={point.lag}>
              <rect
                x={x}
                y={point.r >= 0 ? zero - barHeight : zero}
                width={band * 0.64}
                height={Math.max(barHeight, 0.5)}
                className={point.lag === 0 ? 'research-bar is-zero' : point.lag > 0 ? 'research-bar is-lead' : 'research-bar'}
              />
              {point.lag % 5 === 0 ? (
                <text x={x + band * 0.32} y={height - 10} textAnchor="middle" className="research-chart-label">
                  {point.lag > 0 ? `+${point.lag}` : point.lag}
                </text>
              ) : null}
            </g>
          );
        })}
        <text x={pad.left - 6} y={zero - max * scale + 4} textAnchor="end" className="research-chart-label">
          {max.toFixed(2)}
        </text>
        <text x={pad.left - 6} y={zero + max * scale + 2} textAnchor="end" className="research-chart-label">
          -{max.toFixed(2)}
        </text>
      </svg>
    </div>
  );
}

function Rows({ rows, onPick, picked }: { rows: CorrelationRow[]; onPick: (row: CorrelationRow) => void; picked: string | null }) {
  return (
    <table className="research-table">
      <thead>
        <tr>
          <th>Moves first</th>
          <th className="is-left">Then</th>
          <th>Days ahead</th>
          <th>Correlation</th>
          <th>First half</th>
          <th>Second half</th>
          <th>Days</th>
          <th>False-alarm rate</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const key = `${row.a}|${row.b}|${row.lag}`;
          return (
            <tr key={key} className={picked === key ? 'is-notable is-clickable' : 'is-clickable'} onClick={() => onPick(row)}>
              <td className="is-text">{row.aLabel}</td>
              <td className="is-text">{row.bLabel}</td>
              <td>{row.lag === 0 ? 'same day' : row.lag}</td>
              <td className={row.r >= 0 ? 'is-up' : 'is-down'}>{row.r.toFixed(2)}</td>
              <td>{row.rFirstHalf === null ? '–' : row.rFirstHalf.toFixed(2)}</td>
              <td>{row.rSecondHalf === null ? '–' : row.rSecondHalf.toFixed(2)}</td>
              <td>{row.n.toLocaleString()}</td>
              <td>{row.q < 0.001 ? '< 0.1%' : `${(row.q * 100).toFixed(1)}%`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function CorrelationsTab() {
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [focus, setFocus] = useState('');

  const run = useCallback(async () => {
    setRunning(true);
    setProfile(null);
    setPicked(null);
    try {
      const response = await fetch(`/api/research/correlations${focus ? `?focus=${focus}` : ''}`);
      setResult((await response.json()) as ScanResponse);
    } catch {
      setResult(null);
    } finally {
      setRunning(false);
    }
  }, [focus]);

  const pick = useCallback(async (row: CorrelationRow) => {
    setPicked(`${row.a}|${row.b}|${row.lag}`);
    try {
      const response = await fetch(`/api/research/correlations?a=${encodeURIComponent(row.a)}&b=${encodeURIComponent(row.b)}`);
      setProfile((await response.json()) as Profile);
    } catch {
      setProfile(null);
    }
  }, []);

  return (
    <>
      <section className="research-controls">
        <p className="research-note is-inline">
          Compares every series Lagoon holds with every other: daily price moves, changes in yields and credit spreads,
          surprises in news coverage, social posting volume and tone, prediction-market odds, and weekly reports such as
          futures positioning on the day they were published. It looks for things that move together and, more usefully,
          things that move first. Social days run midnight to midnight UTC, past the market close, so treat a same-day
          match with social data as unusable.
        </p>
        <label>
          Show
          <select value={focus} onChange={(event) => setFocus(event.target.value)}>
            <option value="">Everything</option>
            <option value="rate">Involving rates and credit</option>
            <option value="report">Involving positioning and reports</option>
            <option value="odds">Involving prediction-market odds</option>
            <option value="attention">Involving news coverage</option>
          </select>
        </label>
        <button type="button" onClick={run} disabled={running}>
          {running ? 'Scanning…' : 'Scan everything'}
        </button>
      </section>

      {result?.error ? <p className="research-warning">{result.error}</p> : null}

      {result && !result.error ? (
        <section className="research-results">
          <div className="research-summary">
            <strong>{result.tested.toLocaleString()}</strong> relationships tested across <strong>{result.seriesUsed}</strong>{' '}
            series and {result.days.toLocaleString()} trading days · <strong>{result.leads.length}</strong> leads and{' '}
            <strong>{result.sameDay.length}</strong> same-day links survive
          </div>

          {result.warnings.map((warning) => (
            <p key={warning} className="research-warning">
              {warning}
            </p>
          ))}

          <div className="research-card">
            <h3>Leads: one thing moved before another</h3>
            <p className="research-note">
              The only kind of relationship that could inform a trade. Click a row to see the full lead and lag picture.
            </p>
            {result.leads.length === 0 ? (
              <p className="research-note">Nothing survives the checks. With real markets, that is the usual answer.</p>
            ) : (
              <Rows rows={result.leads} onPick={pick} picked={picked} />
            )}
          </div>

          {profile ? <LagChart data={profile} /> : null}

          <div className="research-card">
            <h3>Same day: things that move together</h3>
            <p className="research-note">
              Useful for understanding exposure and for finding related pairs. Not predictive on its own.
            </p>
            {result.sameDay.length === 0 ? (
              <p className="research-note">Nothing survives the checks.</p>
            ) : (
              <Rows rows={result.sameDay} onPick={pick} picked={picked} />
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
