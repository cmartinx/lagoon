'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { GROUP_LABELS, INSTRUMENTS, INSTRUMENT_BY_ID } from '@/lib/markets/instruments';
import type { PaperTrade, PaperView } from '@/lib/paper/ledger';

type OpenTrade = PaperView['open'][number];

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
const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Eases a number toward its target so a change in equity is seen, not just swapped in.
function useCountUp(target: number, ms = 700): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const value = origin + (target - origin) * (1 - (1 - t) ** 3);
      from.current = value;
      setShown(value);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return shown;
}

const RANGES = [
  ['1W', 5],
  ['1M', 22],
  ['3M', 66],
  ['All', Infinity],
] as const;

function EquityChart({ paper }: { paper: PaperView }) {
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('All');
  const [hover, setHover] = useState<number | null>(null);
  const start = paper.account.startingCapital;
  const marks = useMemo(() => {
    const count = RANGES.find(([id]) => id === range)![1];
    return count === Infinity ? paper.marks : paper.marks.slice(-count - 1);
  }, [paper.marks, range]);

  const W = 1000;
  const H = 260;
  const pad = { top: 16, right: 64, bottom: 26, left: 8 };

  if (marks.length < 2) {
    return (
      <div className="paper-chart is-empty">
        <div className="paper-scan" />
        <p>The equity curve starts drawing after the second daily check.</p>
      </div>
    );
  }

  const values = marks.map((mark) => mark.equity);
  const low = Math.min(start, ...values);
  const high = Math.max(start, ...values);
  const room = (high - low || start * 0.001) * 0.12;
  const min = low - room;
  const max = high + room;
  const x = (index: number) => pad.left + (index / (marks.length - 1)) * (W - pad.left - pad.right);
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min)) * (H - pad.top - pad.bottom);
  const line = marks.map((mark, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(mark.equity).toFixed(1)}`).join(' ');
  const area = `${line} L${x(marks.length - 1).toFixed(1)},${H - pad.bottom} L${x(0).toFixed(1)},${H - pad.bottom} Z`;
  const last = marks[marks.length - 1];
  const up = last.equity >= start;

  // Entries and exits, pinned to the first check on or after the day they happened.
  const indexFor = (day: string | null) => (day === null ? -1 : marks.findIndex((mark) => mark.day >= day));
  const pins: Array<{ key: string; index: number; kind: 'in' | 'out'; label: string; good: boolean | null }> = [];
  for (const trade of [...paper.open, ...paper.closed]) {
    const entry = indexFor(trade.entryDay);
    if (entry >= 0 && trade.entryDay! >= marks[0].day) pins.push({ key: `${trade.id}-in`, index: entry, kind: 'in', label: `Opened ${trade.direction} ${nameOf(trade)}`, good: null });
    const exit = indexFor(trade.exitDay);
    if (exit >= 0 && trade.exitDay! >= marks[0].day) pins.push({ key: `${trade.id}-out`, index: exit, kind: 'out', label: `Closed ${nameOf(trade)} ${signed(trade.pnl)}`, good: (trade.pnl ?? 0) > 0 });
  }

  const active = hover === null ? null : marks[hover];
  const activePins = hover === null ? [] : pins.filter((pin) => pin.index === hover);
  const ticks = [max - room, (max + min) / 2, min + room];

  return (
    <div className="paper-chart">
      <div className="paper-chart-bar">
        <span className="paper-chart-read">
          {active ? (
            <>
              <b>{shortDay(active.day)}</b> {money(active.equity, 2)} <i className={tone(active.equity - start)}>{signed(active.equity - start)}</i> · {money(active.exposure)} at work
            </>
          ) : (
            <>Move across the curve to read any day. ▼ a trade opened, ● a trade closed.</>
          )}
        </span>
        <span className="paper-ranges" role="group" aria-label="Range">
          {RANGES.map(([id]) => (
            <button key={id} type="button" className={range === id ? 'is-on' : ''} onClick={() => setRange(id)}>
              {id}
            </button>
          ))}
        </span>
      </div>
      <svg
        key={`${range}-${marks.length}`}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Paper account equity over ${marks.length} checks, now ${money(last.equity)}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const ratio = ((event.clientX - box.left) / box.width) * W;
          const index = Math.round(((ratio - pad.left) / (W - pad.left - pad.right)) * (marks.length - 1));
          setHover(Math.max(0, Math.min(marks.length - 1, index)));
        }}
      >
        <defs>
          <linearGradient id="paper-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={up ? '#34d399' : '#f87171'} stopOpacity="0.28" />
            <stop offset="1" stopColor={up ? '#34d399' : '#f87171'} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((value) => (
          <g key={value}>
            <line className="paper-grid" x1={pad.left} x2={W - pad.right} y1={y(value)} y2={y(value)} />
            <text className="paper-tick" x={W - pad.right + 8} y={y(value) + 4}>
              {money(value)}
            </text>
          </g>
        ))}
        <line className="paper-base" x1={pad.left} x2={W - pad.right} y1={y(start)} y2={y(start)} />
        <path className="paper-area" d={area} fill="url(#paper-fill)" />
        <path className={`paper-path ${up ? '' : 'is-down'}`} d={line} pathLength={1} />
        {pins.map((pin) =>
          pin.kind === 'in' ? (
            <path key={pin.key} className="paper-pin is-in" d={`M${x(pin.index)},${y(marks[pin.index].equity) - 9} l5,-8 l-10,0 Z`} />
          ) : (
            <circle key={pin.key} className={`paper-pin ${pin.good ? 'is-good' : 'is-bad'}`} cx={x(pin.index)} cy={y(marks[pin.index].equity) + 12} r={4} />
          ),
        )}
        <text className="paper-tick" x={pad.left} y={H - 6}>
          {shortDay(marks[0].day)}
        </text>
        <text className="paper-tick" x={W - pad.right} y={H - 6} textAnchor="end">
          {shortDay(last.day)}
        </text>
        {hover !== null && active ? (
          <g>
            <line className="paper-cross" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={H - pad.bottom} />
            <circle className="paper-dot" cx={x(hover)} cy={y(active.equity)} r={5} />
          </g>
        ) : (
          <g>
            <circle className={`paper-pulse ${up ? '' : 'is-down'}`} cx={x(marks.length - 1)} cy={y(last.equity)} r={5} />
            <circle className={`paper-dot ${up ? '' : 'is-down'}`} cx={x(marks.length - 1)} cy={y(last.equity)} r={4} />
          </g>
        )}
      </svg>
      {activePins.length > 0 ? <p className="paper-chart-note">{activePins.map((pin) => pin.label).join(' · ')}</p> : null}
    </div>
  );
}

function Spark({ path, entry, up }: { path: number[]; entry: number; up: boolean }) {
  if (path.length < 2) return <div className="paper-spark is-empty">first close since entry is still to come</div>;
  const W = 240;
  const H = 56;
  const min = Math.min(entry, ...path);
  const max = Math.max(entry, ...path);
  const span = max - min || 1;
  const x = (index: number) => (index / (path.length - 1)) * (W - 8) + 4;
  const y = (value: number) => 6 + (1 - (value - min) / span) * (H - 12);
  return (
    <svg className="paper-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <line className="paper-base" x1={0} x2={W} y1={y(entry)} y2={y(entry)} />
      <polyline className={`paper-path ${up ? '' : 'is-down'}`} pathLength={1} fill="none" points={path.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')} />
      <circle className={`paper-pulse ${up ? '' : 'is-down'}`} cx={x(path.length - 1)} cy={y(path[path.length - 1])} r={4} />
      <circle className={`paper-dot ${up ? '' : 'is-down'}`} cx={x(path.length - 1)} cy={y(path[path.length - 1])} r={3} />
    </svg>
  );
}

function PositionCard({ trade, busy, onClose }: { trade: OpenTrade; busy: boolean; onClose: () => void }) {
  const gain = trade.unrealized;
  const up = (gain ?? 0) >= 0;
  const held = trade.daysHeld ?? 0;
  const share = trade.horizonDays ? Math.min(1, held / trade.horizonDays) : null;
  return (
    <article className={`paper-position ${gain === null ? '' : up ? 'is-up' : 'is-down'}`}>
      <header>
        <div>
          <span className={`paper-side is-${trade.direction}`}>{trade.direction}</span>
          <h4>{nameOf(trade)}</h4>
        </div>
        <div className="paper-position-pnl">
          <strong className={tone(gain)}>{signed(gain)}</strong>
          <span>{gain === null ? 'not marked yet' : pct(gain / trade.notional)}</span>
        </div>
      </header>
      <p className="paper-why">{trade.title}</p>
      <Spark path={trade.path} entry={trade.entryPrice ?? 0} up={up} />
      <dl>
        <div>
          <dt>Size</dt>
          <dd>{money(trade.notional)}</dd>
        </div>
        <div>
          <dt>In at</dt>
          <dd>{price(trade.entryPrice)}</dd>
        </div>
        <div>
          <dt>Last close</dt>
          <dd>{price(trade.lastPrice)}</dd>
        </div>
      </dl>
      <div className="paper-hold">
        <div className="paper-hold-track">{share === null ? <i className="is-open-ended" /> : <i style={{ width: `${share * 100}%` }} />}</div>
        <span>{trade.horizonDays ? `day ${held} of ${trade.horizonDays}` : `day ${held} · held until closed`}</span>
        {trade.closeRequestedAt ? (
          <em>leaving at next close</em>
        ) : (
          <button type="button" disabled={busy} onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {trade.reason ? <p className="research-caution">{trade.reason}</p> : null}
    </article>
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
    // The ledger only changes at daily closes, so a slow refresh is enough to stay current.
    const timer = setInterval(() => void load(), 5 * 60_000);
    return () => clearInterval(timer);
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

  const equity = useCountUp(paper?.equity ?? 0);

  if (!paper) return <section className="research-card">{error ? <p className="research-warning">{error}</p> : <p className="research-note">Reading the paper ledger…</p>}</section>;

  const total = paper.equity - paper.account.startingCapital;
  const wins = paper.closed.filter((trade) => (trade.pnl ?? 0) > 0).length;
  const failed = paper.lastTick?.pricesFailed;
  const tradesByRule = new Map<string, PaperTrade[]>();
  for (const trade of [...paper.closed].reverse()) {
    if (!trade.hypothesisId) continue;
    tradesByRule.set(trade.hypothesisId, [...(tradesByRule.get(trade.hypothesisId) ?? []), trade]);
  }
  const biggest = Math.max(0.0001, ...paper.closed.map((trade) => Math.abs((trade.pnl ?? 0) / trade.notional)));

  return (
    <div className="research-results paper">
      <section className="paper-hero">
        <header>
          <div>
            <span className="paper-eyebrow">
              <i className="paper-live" /> Paper account · pretend money
            </span>
            <div className="paper-equity">
              <strong>{money(equity)}</strong>
              <span className={`paper-chip ${tone(total)}`}>
                {signed(total)} · {pct(total / paper.account.startingCapital)}
              </span>
            </div>
          </div>
          <button type="button" className="paper-check" disabled={busy} onClick={() => void act({ action: 'tick' })}>
            {busy ? 'Checking…' : 'Check now'}
          </button>
        </header>

        <EquityChart paper={paper} />

        <div className="paper-stats">
          <div>
            <span>Closed profit</span>
            <strong className={tone(paper.realizedPnl)}>{signed(paper.realizedPnl)}</strong>
            <em>{paper.closed.length ? `${wins} of ${paper.closed.length} trades made money` : 'no closed trades yet'}</em>
          </div>
          <div>
            <span>Open profit</span>
            <strong className={tone(paper.unrealized)}>{signed(paper.unrealized)}</strong>
            <em>
              {paper.open.length} open · {paper.pending.length} waiting
            </em>
          </div>
          <div>
            <span>Money at work</span>
            <strong>{money(paper.exposure)}</strong>
            <div className="paper-meter" title="Share of equity in open trades. It can never pass 100%.">
              <i style={{ width: `${Math.min(100, (paper.exposure / Math.max(1, paper.equity)) * 100)}%` }} />
            </div>
          </div>
          <div>
            <span>Last checked</span>
            <strong className="is-small">{paper.lastTick ? stamp(paper.lastTick.at).slice(5, 16) : 'never'}</strong>
            <em>{failed ? `no prices for ${failed}` : `${paper.ticks} checks so far`}</em>
          </div>
        </div>
        <p className="research-dim">
          Nothing here reaches a broker. Trades fill at settled daily closes from the same delayed public prices as the rest of Lagoon. A flat
          cost is charged; contract sizes, margin, futures rolls and dividends are ignored.
        </p>
        {error ? <p className="research-warning">{error}</p> : null}
      </section>

      <section className="paper-block">
        <h3>Open positions</h3>
        {paper.open.length + paper.pending.length === 0 ? (
          <p className="research-note">Nothing open. A rule opens a trade when its trigger fires, or place one by hand below.</p>
        ) : (
          <div className="paper-positions">
            {paper.open.map((trade) => (
              <PositionCard key={trade.id} trade={trade} busy={busy} onClose={() => void act({ action: 'close', id: trade.id })} />
            ))}
            {paper.pending.map((trade) => (
              <article key={trade.id} className="paper-position is-pending">
                <header>
                  <div>
                    <span className={`paper-side is-${trade.direction}`}>{trade.direction}</span>
                    <h4>{nameOf(trade)}</h4>
                  </div>
                  <div className="paper-position-pnl">
                    <strong>{money(trade.notional)}</strong>
                    <span>waiting</span>
                  </div>
                </header>
                <p className="paper-why">{trade.title}</p>
                <div className="paper-spark is-waiting">
                  <div className="paper-scan" />
                  fills at the next settled close
                </div>
                <div className="paper-hold">
                  <span>signalled {stamp(trade.signalAt)}</span>
                  <button type="button" disabled={busy} onClick={() => void act({ action: 'close', id: trade.id })}>
                    Cancel
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="paper-block">
        <h3>Rules being traded</h3>
        {paper.scores.length === 0 ? (
          <p className="research-note">
            No rule is paper trading yet. On the Hypotheses tab, set a hypothesis to “Paper trading”. From that moment each new event that fits
            its rule opens a {money(paper.account.tradeNotional)} trade here at the next close. Earlier events are never traded.
          </p>
        ) : (
          <div className="paper-rules">
            {paper.scores.map((score) => {
              const trades = tradesByRule.get(score.hypothesisId) ?? [];
              return (
                <article key={score.hypothesisId} className={`paper-rule ${score.endedAt ? 'is-stopped' : ''}`}>
                  <header>
                    <h4>{score.title}</h4>
                    <strong className={tone(score.closed ? score.pnl : null)}>{score.closed ? signed(score.pnl) : '–'}</strong>
                  </header>
                  <div className="paper-strip" aria-label="Each closed trade, oldest first">
                    {trades.length === 0 ? <span className="paper-strip-empty">waiting for its first trigger</span> : null}
                    {trades.map((trade) => {
                      const result = (trade.pnl ?? 0) / trade.notional;
                      return (
                        <i
                          key={trade.id}
                          className={result > 0 ? 'is-up' : 'is-down'}
                          style={{ height: `${Math.max(12, (Math.abs(result) / biggest) * 100)}%` }}
                          title={`${trade.title}: ${pct(result)} (${trade.entryDay} to ${trade.exitDay})`}
                        />
                      );
                    })}
                  </div>
                  <footer>
                    <span>
                      {score.closed} closed · {score.open} open · {score.pending} waiting{score.skipped ? ` · ${score.skipped} skipped` : ''}
                    </span>
                    <span>
                      {score.closed ? `${pct(score.meanReturn)} a trade · ${Math.round((score.hitRate ?? 0) * 100)}% winners` : `since ${new Date(score.enrolledAt).toISOString().slice(0, 10)}`}
                    </span>
                  </footer>
                  {score.endedAt ? <p className="research-dim">stopped {stamp(score.endedAt)}</p> : null}
                  {score.closed > 0 && score.closed < 20 ? <p className="research-caution">{score.closed} trades: too few to judge</p> : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <form
        className="paper-ticket"
        onSubmit={(event) => {
          event.preventDefault();
          void act({ action: 'order', ...order, notional: Number(order.notional), horizonDays: order.horizonDays === '' ? null : Number(order.horizonDays) });
        }}
      >
        <h3>Paper trade by hand</h3>
        <div className="paper-ticket-row">
          <div className="paper-toggle" role="group" aria-label="Side">
            {(['long', 'short'] as const).map((side) => (
              <button key={side} type="button" className={`is-${side} ${order.direction === side ? 'is-on' : ''}`} onClick={() => setOrder({ ...order, direction: side })}>
                {side}
              </button>
            ))}
          </div>
          <label>
            <span>Instrument</span>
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
            <span>Dollars</span>
            <input className="research-input paper-short" inputMode="numeric" value={order.notional} onChange={(event) => setOrder({ ...order, notional: event.target.value })} />
          </label>
          <div className="paper-quick" role="group" aria-label="Quick sizes">
            {[1000, 5000, 10000, 25000].map((size) => (
              <button key={size} type="button" className={Number(order.notional) === size ? 'is-on' : ''} onClick={() => setOrder({ ...order, notional: String(size) })}>
                {size >= 1000 ? `${size / 1000}k` : size}
              </button>
            ))}
          </div>
          <label>
            <span>Trading days (blank = until closed)</span>
            <input className="research-input paper-short" inputMode="numeric" value={order.horizonDays} onChange={(event) => setOrder({ ...order, horizonDays: event.target.value })} />
          </label>
          <label className="is-wide">
            <span>Why</span>
            <input className="research-input" value={order.note} maxLength={200} placeholder="The reason, so the ledger remembers it" onChange={(event) => setOrder({ ...order, note: event.target.value })} />
          </label>
          <button type="submit" className="paper-submit" disabled={busy}>
            Place paper {order.direction}
          </button>
        </div>
        <p className="research-dim">Fills at the next settled daily close, never at a price from before you asked.</p>
      </form>

      <section className="paper-block">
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
        {paper.skipped.length > 0 ? <p className="research-note">Not taken: {paper.skipped.map((trade) => `${nameOf(trade)} (${trade.reason})`).join(' · ')}</p> : null}
      </section>

      <section className="paper-block">
        <h3>Ledger</h3>
        <p className="research-note">Every step, newest first. Rows are only ever added.</p>
        <ol className="paper-tape">
          {(showLedger ? paper.ledger : paper.ledger.slice(0, 8)).map((row) => (
            <li key={row.id} className={`is-${row.kind}`}>
              <time>{stamp(row.at).slice(5, 16)}</time>
              <span className="paper-kind">{row.kind}</span>
              <p>{row.detail}</p>
              <b className={row.kind === 'deposit' ? '' : tone(row.amount)}>{row.amount === 0 ? '' : signed(row.amount)}</b>
            </li>
          ))}
        </ol>
        {paper.ledger.length > 8 ? (
          <button type="button" className="research-more" onClick={() => setShowLedger(!showLedger)}>
            {showLedger ? 'Show fewer' : `Show ${paper.ledger.length - 8} more`}
          </button>
        ) : null}
      </section>
    </div>
  );
}
