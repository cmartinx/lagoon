'use client';

import { useCallback, useEffect, useState } from 'react';

import { GROUP_LABELS, INSTRUMENTS, INSTRUMENT_BY_ID } from '@/lib/markets/instruments';
import type { PaperTrade, PaperView } from '@/lib/paper/ledger';

function money(value: number, digits = 0): string {
  const text = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${value < 0 ? '-' : ''}$${text}`;
}

function signed(value: number | null, digits = 2): string {
  if (value === null) return '–';
  return `${value >= 0 ? '+' : '-'}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function pct(value: number | null): string {
  if (value === null) return '–';
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
}

const tone = (value: number | null) => (value === null || Math.abs(value) < 0.005 ? '' : value > 0 ? 'is-up' : 'is-down');
const price = (value: number | null) => (value === null ? '–' : value.toLocaleString('en-US', { maximumFractionDigits: value < 20 ? 4 : 2 }));
const stamp = (time: number) => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const nameOf = (trade: PaperTrade) => INSTRUMENT_BY_ID[trade.instrument]?.name ?? trade.symbol;

function EquityCurve({ marks, start }: { marks: PaperView['marks']; start: number }) {
  if (marks.length < 2) return null;
  const width = 560;
  const height = 90;
  const values = marks.map((mark) => mark.equity);
  const low = Math.min(start, ...values);
  const high = Math.max(start, ...values);
  const span = high - low || 1;
  const x = (index: number) => (index / (marks.length - 1)) * width;
  const y = (value: number) => 6 + (1 - (value - low) / span) * (height - 12);
  return (
    <svg className="paper-curve" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Paper account equity at each check">
      <line className="research-axis" x1={0} x2={width} y1={y(start)} y2={y(start)} strokeDasharray="3 4" />
      <polyline className="research-line" fill="none" points={marks.map((mark, index) => `${x(index).toFixed(1)},${y(mark.equity).toFixed(1)}`).join(' ')} />
    </svg>
  );
}

export function PaperTab() {
  const [paper, setPaper] = useState<PaperView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [order, setOrder] = useState({ instrument: 'spx', direction: 'long', notional: '5000', horizonDays: '5', note: '' });

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/research/paper', { cache: 'no-store' });
      const body = (await response.json()) as { paper?: PaperView; error?: string };
      if (!response.ok || !body.paper) throw new Error(body.error ?? 'The paper ledger could not be read.');
      setPaper(body.paper);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The paper ledger could not be read.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/research/paper', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const body = (await response.json()) as { paper?: PaperView; error?: string };
      if (!response.ok || !body.paper) throw new Error(body.error ?? 'That could not be done.');
      setPaper(body.paper);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That could not be done.');
    } finally {
      setBusy(false);
    }
  }, []);

  if (!paper) return <section className="research-card">{error ? <p className="research-warning">{error}</p> : <p className="research-note">Reading the paper ledger…</p>}</section>;

  const total = paper.equity - paper.account.startingCapital;
  const wins = paper.closed.filter((trade) => (trade.pnl ?? 0) > 0).length;
  const failed = paper.lastTick?.pricesFailed;

  return (
    <div className="research-results">
      <section className="research-card">
        <header className="paper-head">
          <div>
            <h3>Paper account</h3>
            <p className="research-note">
              Pretend money only. Nothing here reaches a broker. Trades fill at settled daily closes from the same delayed public
              prices as the rest of Lagoon, a flat cost is charged, and contract sizes, margin, futures rolls and dividends are
              ignored.
            </p>
          </div>
          <button type="button" className="research-link" disabled={busy} onClick={() => void act({ action: 'tick' })}>
            {busy ? 'Checking…' : 'Check now'}
          </button>
        </header>

        <div className="paper-stats">
          <div>
            <span>Equity</span>
            <strong>{money(paper.equity)}</strong>
            <em>started with {money(paper.account.startingCapital)}</em>
          </div>
          <div>
            <span>Profit and loss</span>
            <strong className={tone(total)}>{signed(total)}</strong>
            <em>
              {signed(paper.realizedPnl)} closed · {signed(paper.unrealized)} open
            </em>
          </div>
          <div>
            <span>Open exposure</span>
            <strong>{money(paper.exposure)}</strong>
            <em>
              {paper.open.length} open · {paper.pending.length} waiting for a close
            </em>
          </div>
          <div>
            <span>Closed trades</span>
            <strong>{paper.closed.length}</strong>
            <em>{paper.closed.length ? `${wins} made money after costs` : 'none yet'}</em>
          </div>
        </div>

        <EquityCurve marks={paper.marks} start={paper.account.startingCapital} />
        <p className="research-dim">
          {paper.lastTick ? `Last checked ${stamp(paper.lastTick.at)} · ${paper.ticks} checks so far.` : 'Not checked yet.'}
          {failed ? ` No prices last time for: ${failed}.` : ''}
        </p>
        {error ? <p className="research-warning">{error}</p> : null}
      </section>

      <section className="research-card">
        <h3>Rules being traded</h3>
        {paper.scores.length === 0 ? (
          <p className="research-note">
            No rule is paper trading yet. On the Hypotheses tab, set a hypothesis to “Paper trading”. From that moment each new
            event that fits its rule opens a {money(paper.account.tradeNotional)} trade here at the next close. Earlier events are
            never traded.
          </p>
        ) : (
          <table className="research-table is-compact">
            <thead>
              <tr>
                <th className="is-left">Rule</th>
                <th>Since</th>
                <th>Closed</th>
                <th>Open</th>
                <th>Waiting</th>
                <th>Skipped</th>
                <th>Mean after costs</th>
                <th>Winners</th>
                <th>Profit</th>
              </tr>
            </thead>
            <tbody>
              {paper.scores.map((score) => (
                <tr key={score.hypothesisId}>
                  <td className="is-text">
                    {score.title}
                    {score.endedAt ? <div className="research-dim">stopped {stamp(score.endedAt)}</div> : null}
                    {score.closed > 0 && score.closed < 20 ? <div className="research-caution">{score.closed} trades: too few to judge</div> : null}
                  </td>
                  <td className="research-mono">{new Date(score.enrolledAt).toISOString().slice(0, 10)}</td>
                  <td>{score.closed}</td>
                  <td>{score.open}</td>
                  <td>{score.pending}</td>
                  <td>{score.skipped}</td>
                  <td className={tone(score.meanReturn)}>{pct(score.meanReturn)}</td>
                  <td>{score.hitRate === null ? '–' : `${Math.round(score.hitRate * 100)}%`}</td>
                  <td className={tone(score.pnl)}>{score.closed ? signed(score.pnl) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="research-card">
        <h3>Open and waiting</h3>
        {paper.open.length + paper.pending.length === 0 ? (
          <p className="research-note">Nothing open.</p>
        ) : (
          <table className="research-table is-compact">
            <thead>
              <tr>
                <th className="is-left">Trade</th>
                <th>Side</th>
                <th>Size</th>
                <th>Entry</th>
                <th>Last close</th>
                <th>Days held</th>
                <th>Open profit</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {paper.open.map((trade) => (
                <tr key={trade.id}>
                  <td className="is-text">
                    {nameOf(trade)}
                    <div className="research-dim">{trade.title}</div>
                    {trade.reason ? <div className="research-caution">{trade.reason}</div> : null}
                  </td>
                  <td>{trade.direction}</td>
                  <td>{money(trade.notional)}</td>
                  <td className="research-mono">
                    {price(trade.entryPrice)} · {trade.entryDay}
                  </td>
                  <td className="research-mono">{trade.lastDay ? `${price(trade.lastPrice)} · ${trade.lastDay}` : '–'}</td>
                  <td>
                    {trade.daysHeld ?? '–'}
                    {trade.horizonDays ? ` of ${trade.horizonDays}` : ''}
                  </td>
                  <td className={tone(trade.unrealized)}>{signed(trade.unrealized)}</td>
                  <td>
                    {trade.closeRequestedAt ? (
                      <span className="research-dim">closing at next close</span>
                    ) : (
                      <button type="button" className="research-link" disabled={busy} onClick={() => void act({ action: 'close', id: trade.id })}>
                        Close
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {paper.pending.map((trade) => (
                <tr key={trade.id}>
                  <td className="is-text">
                    {nameOf(trade)}
                    <div className="research-dim">{trade.title}</div>
                  </td>
                  <td>{trade.direction}</td>
                  <td>{money(trade.notional)}</td>
                  <td colSpan={4} className="research-dim">
                    waiting for the next settled close · signalled {stamp(trade.signalAt)}
                  </td>
                  <td>
                    <button type="button" className="research-link" disabled={busy} onClick={() => void act({ action: 'close', id: trade.id })}>
                      Cancel
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <form
        className="research-controls"
        onSubmit={(event) => {
          event.preventDefault();
          void act({ action: 'order', ...order, notional: Number(order.notional), horizonDays: order.horizonDays === '' ? null : Number(order.horizonDays) });
        }}
      >
        <label>
          Paper trade by hand
          <select value={order.instrument} onChange={(event) => setOrder({ ...order, instrument: event.target.value })}>
            {Object.entries(GROUP_LABELS).map(([group, label]) => (
              <optgroup key={group} label={label}>
                {INSTRUMENTS.filter((item) => item.group === group).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Side
          <select value={order.direction} onChange={(event) => setOrder({ ...order, direction: event.target.value })}>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label>
          Dollars
          <input className="research-input paper-short" inputMode="numeric" value={order.notional} onChange={(event) => setOrder({ ...order, notional: event.target.value })} />
        </label>
        <label>
          Trading days (blank = until closed)
          <input className="research-input paper-short" inputMode="numeric" value={order.horizonDays} onChange={(event) => setOrder({ ...order, horizonDays: event.target.value })} />
        </label>
        <label>
          Why
          <input className="research-input" value={order.note} maxLength={200} onChange={(event) => setOrder({ ...order, note: event.target.value })} />
        </label>
        <button type="submit" disabled={busy}>
          Place paper trade
        </button>
      </form>

      <section className="research-card">
        <h3>Closed trades</h3>
        {paper.closed.length === 0 ? (
          <p className="research-note">None yet.</p>
        ) : (
          <table className="research-table is-compact">
            <thead>
              <tr>
                <th className="is-left">Trade</th>
                <th>Side</th>
                <th>Size</th>
                <th>Entry</th>
                <th>Exit</th>
                <th>Return after costs</th>
                <th>Profit</th>
              </tr>
            </thead>
            <tbody>
              {paper.closed.map((trade) => (
                <tr key={trade.id}>
                  <td className="is-text">
                    {nameOf(trade)}
                    <div className="research-dim">
                      {trade.title} · {trade.reason}
                    </div>
                  </td>
                  <td>{trade.direction}</td>
                  <td>{money(trade.notional)}</td>
                  <td className="research-mono">
                    {price(trade.entryPrice)} · {trade.entryDay}
                  </td>
                  <td className="research-mono">
                    {price(trade.exitPrice)} · {trade.exitDay}
                  </td>
                  <td className={tone(trade.pnl)}>{pct(trade.pnl === null ? null : trade.pnl / trade.notional)}</td>
                  <td className={tone(trade.pnl)}>{signed(trade.pnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {paper.skipped.length > 0 ? (
          <p className="research-note">
            Not taken: {paper.skipped.map((trade) => `${nameOf(trade)} (${trade.reason})`).join(' · ')}
          </p>
        ) : null}
      </section>

      <section className="research-card">
        <h3>Ledger</h3>
        <p className="research-note">Every step, in the order it was written. Rows are only ever added.</p>
        <table className="research-table is-compact">
          <thead>
            <tr>
              <th className="is-left">Written</th>
              <th className="is-left">What</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {(showLedger ? paper.ledger : paper.ledger.slice(0, 8)).map((row) => (
              <tr key={row.id}>
                <td className="research-mono">{stamp(row.at)}</td>
                <td className="is-text">
                  <span className="research-dim">{row.kind}</span> {row.detail}
                </td>
                <td className={row.kind === 'deposit' ? '' : tone(row.amount)}>{row.amount === 0 ? '' : signed(row.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {paper.ledger.length > 8 ? (
          <button type="button" className="research-more" onClick={() => setShowLedger(!showLedger)}>
            {showLedger ? 'Show fewer' : `Show ${paper.ledger.length - 8} more`}
          </button>
        ) : null}
      </section>
    </div>
  );
}
