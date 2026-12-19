'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';

import type { PredictionScan } from '@/lib/prediction/scan';
import type { PredictionMarket } from '@/lib/prediction/types';

type ScanResponse = PredictionScan & { error?: string };

const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
const points = (value: number | null) => (value === null ? '—' : `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}`);

function Quote({ market }: { market: PredictionMarket }) {
  const quoted = market.yesBid !== null && market.yesAsk !== null;
  return (
    <span className="research-mono">
      {quoted ? `${pct(market.yesBid)} / ${pct(market.yesAsk)}` : `last ${pct(market.last)}`}
    </span>
  );
}

export function PredictionTab() {
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    try {
      const response = await fetch('/api/research/prediction?refresh=1');
      setResult((await response.json()) as ScanResponse);
    } catch {
      setResult({ error: 'The scan could not be run.' } as ScanResponse);
    } finally {
      setRunning(false);
    }
  }, []);

  const locked = result?.pairs?.filter((pair) => (pair.lockedSpread ?? 0) > 0).length ?? 0;

  return (
    <>
      <section className="research-controls">
        <p className="research-note is-inline">
          Reads every open yes/no market on Polymarket and Kalshi, pairs up questions with matching wording, and shows
          where the two venues disagree. Matches are made on wording alone: read both venues&apos; resolution rules
          before treating any row as the same bet.
        </p>
        <button type="button" onClick={run} disabled={running}>
          {running ? 'Scanning…' : 'Scan both venues'}
        </button>
        <Link className="research-back" href="/contracts">
          Browse every contract →
        </Link>
      </section>

      {result?.error ? <p className="research-warning">{result.error}</p> : null}
      {result?.errors?.map((message) => (
        <p key={message} className="research-warning">
          {message}
        </p>
      ))}

      {result && !result.error ? (
        <section className="research-results">
          <div className="research-summary">
            <strong>{result.polymarketCount.toLocaleString()}</strong> Polymarket ·{' '}
            <strong>{result.kalshiCount.toLocaleString()}</strong> Kalshi · <strong>{result.pairs.length}</strong> matched ·{' '}
            <strong>{locked}</strong> priced under 1.00 combined
          </div>

          {result.pairs.length === 0 ? (
            <p className="research-note">No questions matched closely enough on both venues.</p>
          ) : (
            <table className="research-table is-compact">
              <thead>
                <tr>
                  <th>Question (Polymarket / Kalshi)</th>
                  <th>Polymarket bid / ask</th>
                  <th>Kalshi bid / ask</th>
                  <th title="Polymarket probability minus Kalshi probability, in percentage points">Gap</th>
                  <th title="What is left of 1.00 after buying YES on one venue and NO on the other at quoted prices, before fees">
                    Locked, pre-fee
                  </th>
                  <th>Match</th>
                </tr>
              </thead>
              <tbody>
                {result.pairs.map((pair) => (
                  <tr key={`${pair.polymarket.id}:${pair.kalshi.id}`} className={(pair.lockedSpread ?? 0) > 0.01 ? 'is-notable' : ''}>
                    <td>
                      <div>
                        {pair.polymarket.url ? (
                          <a href={pair.polymarket.url} target="_blank" rel="noreferrer">
                            {pair.polymarket.title}
                          </a>
                        ) : (
                          pair.polymarket.title
                        )}
                      </div>
                      <div className="research-dim">
                        {pair.kalshi.title} <span className="research-mono">{pair.kalshi.id}</span>
                      </div>
                      <div className="research-dim">
                        Everything linked to it:{' '}
                        <Link href={`/contracts/polymarket/${encodeURIComponent(pair.polymarket.id)}`}>Polymarket contract</Link>
                        {' · '}
                        <Link href={`/contracts/kalshi/${encodeURIComponent(pair.kalshi.id)}`}>Kalshi contract</Link>
                      </div>
                      {pair.cautions.map((caution) => (
                        <div key={caution} className="research-caution">
                          {caution}
                        </div>
                      ))}
                    </td>
                    <td>
                      <Quote market={pair.polymarket} />
                    </td>
                    <td>
                      <Quote market={pair.kalshi} />
                    </td>
                    <td className="research-mono">{points(pair.midGap)}</td>
                    <td className="research-mono">
                      {pair.lockedSpread === null ? '—' : `${points(pair.lockedSpread)}¢`}
                      {pair.lockedSpread !== null && pair.lockedSpread > 0 && pair.buyYesOn ? (
                        <div className="research-dim">YES on {pair.buyYesOn === 'polymarket' ? 'Polymarket' : 'Kalshi'}</div>
                      ) : null}
                    </td>
                    <td className="research-mono">{Math.round(pair.similarity * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <p className="research-note">
            &ldquo;Locked&rdquo; ignores trading fees, the cost of moving money between venues, capital tied up until
            resolution, and the chance the two venues resolve the same wording differently. Quoted prices may only be
            good for a few contracts.
          </p>
        </section>
      ) : null}
    </>
  );
}
