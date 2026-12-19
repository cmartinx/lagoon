'use client';

import { useCallback, useState } from 'react';

import type { Dislocation, DislocationScan } from '@/lib/research/dislocation';

type ScanResponse = DislocationScan & { error?: string };

function ZSpark({ history }: { history: Dislocation['history'] }) {
  if (history.length < 2) return null;
  const width = 150;
  const height = 34;
  const limit = Math.max(3, ...history.map((point) => Math.abs(point.z)));
  const y = (z: number) => height / 2 - (z / limit) * (height / 2 - 2);
  const points = history.map((point, index) => `${((index / (history.length - 1)) * width).toFixed(1)},${y(point.z).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="research-zspark" aria-hidden="true">
      <line x1="0" x2={width} y1={y(0)} y2={y(0)} className="research-axis" />
      <line x1="0" x2={width} y1={y(2)} y2={y(2)} className="research-band" />
      <line x1="0" x2={width} y1={y(-2)} y2={y(-2)} className="research-band" />
      <polyline points={points} className="research-line is-thin" />
    </svg>
  );
}

export function DislocationsTab() {
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    try {
      const response = await fetch('/api/research/dislocations');
      setResult((await response.json()) as ScanResponse);
    } catch {
      setResult(null);
    } finally {
      setRunning(false);
    }
  }, []);

  return (
    <>
      <section className="research-controls">
        <p className="research-note is-inline">
          Finds instruments that normally move together and measures how far their price ratio has drifted from its
          own one-year norm. Yields and credit spreads are paired with each other the same way, using the difference
          between them, and so are tracked prediction-market odds. A reading beyond 2 means an unusually wide gap.
        </p>
        <button type="button" onClick={run} disabled={running}>
          {running ? 'Scanning…' : 'Scan pairs'}
        </button>
      </section>

      {result?.error ? <p className="research-warning">{result.error}</p> : null}

      {result && !result.error ? (
        <section className="research-results">
          <div className="research-summary">
            <strong>{result.pairsTested}</strong> pairs checked · <strong>{result.related}</strong> closely related ·{' '}
            <strong>{result.results.filter((row) => Math.abs(row.z) >= 2).length}</strong> stretched beyond 2
          </div>

          {result.warnings.map((warning) => (
            <p key={warning} className="research-warning">
              {warning}
            </p>
          ))}

          {result.results.length > 0 ? (
            <div className="research-card">
              <h3>Related pairs, most stretched first</h3>
              <table className="research-table">
                <thead>
                  <tr>
                    <th>Pair</th>
                    <th>Move together</th>
                    <th>Gap now</th>
                    <th>Ratio or spread now / usual</th>
                    <th>Past gaps this wide</th>
                    <th>Narrowed in 20 days</th>
                    <th>Last 180 days</th>
                  </tr>
                </thead>
                <tbody>
                  {result.results.map((row) => (
                    <tr key={`${row.a}|${row.b}`} className={Math.abs(row.z) >= 2 ? 'is-notable' : ''}>
                      <td className="is-text">
                        {row.aLabel} / {row.bLabel}
                      </td>
                      <td>{row.correlation.toFixed(2)}</td>
                      <td className={Math.abs(row.z) >= 2 ? 'is-warn' : ''}>
                        {row.z >= 0 ? '+' : ''}
                        {row.z.toFixed(1)}
                      </td>
                      <td>
                        {row.kind === 'odds'
                          ? `${(row.ratio * 100).toFixed(1)} pts / ${(row.usualRatio * 100).toFixed(1)} pts`
                          : row.measure === 'spread'
                          ? `${row.ratio.toFixed(2)} pp / ${row.usualRatio.toFixed(2)} pp`
                          : `${row.ratio.toFixed(3)} / ${row.usualRatio.toFixed(3)}`}
                      </td>
                      <td>{row.episodes}</td>
                      <td>{row.narrowedShare === null ? '–' : `${Math.round(row.narrowedShare * 100)}%`}</td>
                      <td>
                        <ZSpark history={row.history} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="research-note">
                &quot;Gap now&quot; is in standard deviations of the pair&apos;s own one-year history; positive means the first
                instrument is rich against the second. For yields and spreads the gap is the first minus the second, in
                percentage points (pp); prediction-market odds are paired the same way, in probability points. &quot;Narrowed in 20 days&quot; counts past occasions the gap first reached
                2, and how often it was smaller 20 trading days on. A handful of past episodes proves little.
              </p>
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
