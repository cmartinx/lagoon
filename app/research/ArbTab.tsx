'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ArbView, OpportunityView, PairView, ReviewVerdict, Tier } from '@/lib/prediction/arb';

// The Kalshi / Polymarket arbitrage tracker. Everything on this page is read from public prices and
// Lagoon's own log; there is no control here that sends an order anywhere.

const cents = (value: number | null | undefined, digits = 1) => (value === null || value === undefined ? '–' : `${(value * 100).toFixed(digits)}¢`);
const percent = (value: number | null | undefined, digits = 1) => (value === null || value === undefined ? '–' : `${(value * 100).toFixed(digits)}%`);
const dollars = (value: number | null | undefined) => (value === null || value === undefined ? '–' : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const whole = (value: number | null | undefined) => (value === null || value === undefined ? '–' : Math.round(value).toLocaleString('en-US'));
const clock = (at: number) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 36) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

function span(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  if (minutes < 60 * 48) return `${(minutes / 60).toFixed(1)} h`;
  return `${Math.round(minutes / 1440)} d`;
}

// Each tier has its own glyph and wording, so it never rests on colour alone.
const TIERS: Record<Tier, { label: string; glyph: string; hint: string }> = {
  actionable: { label: 'Clears costs', glyph: '●', hint: 'Nets more than fees and beats the yearly hurdle, in a direction the rules support.' },
  thin: { label: 'Clears fees only', glyph: '◐', hint: 'Positive after fees, but earns less than the yearly hurdle for the time the money is locked up.' },
  unverified: { label: 'Rules not checked', glyph: '○', hint: 'Positive after fees, but nobody has read both rule texts yet. Treat as unconfirmed.' },
  blocked: { label: 'Not the same bet', glyph: '✕', hint: 'Looks like free money, but the two venues pay out on different things.' },
  none: { label: 'No spread', glyph: '·', hint: 'Costs more than $1.00 for the pair after fees.' },
};

function TierBadge({ tier }: { tier: Tier }) {
  const info = TIERS[tier];
  return (
    <span className={`arb-badge is-${tier}`} title={info.hint}>
      <i aria-hidden>{info.glyph}</i>
      {info.label}
    </span>
  );
}

const legNames = (direction: string | null) =>
  direction === 'yes-kalshi' ? { yes: 'Kalshi', no: 'Polymarket' } : { yes: 'Polymarket', no: 'Kalshi' };

// "Spain Liga ACB · starts Sat 1:00 PM"
function gameLine(pair: PairView): string {
  const start = pair.startsAt ? new Date(pair.startsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null;
  return [pair.league ?? 'Game', start ? `starts ${start}` : null].filter(Boolean).join(' · ');
}

function usd(value: number | null): string {
  return value === null ? '–' : `$${value < 10 ? value.toFixed(2) : Math.round(value).toLocaleString()}`;
}

function rulesSummary(pair: PairView): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  if (pair.review) {
    if (pair.review.verdict === 'different') return { text: 'Read: different bets', tone: 'bad' };
    if (pair.review.verdict === 'same') return { text: 'Read: same bet', tone: 'ok' };
    return { text: `Read: one direction only (YES on ${pair.review.verdict === 'wider-kalshi' ? 'Kalshi' : 'Polymarket'})`, tone: 'ok' };
  }
  if (pair.autoVerdict === 'different') return { text: 'Automatic check: different bets', tone: 'bad' };
  // Game markets are written from a few templates per sport, which were read once rather than game by game.
  if (pair.kind === 'sports' && pair.autoTrusted) {
    return pair.autoVerdict === 'one-way'
      ? { text: `Standard game rules: one direction only (YES on ${pair.autoWider === 'kalshi' ? 'Kalshi' : 'Polymarket'})`, tone: 'ok' }
      : { text: 'Standard game rules: same bet if the game is played', tone: 'ok' };
  }
  if (pair.autoVerdict === 'one-way') return { text: `Automatic check: one direction only (YES on ${pair.autoWider === 'kalshi' ? 'Kalshi' : 'Polymarket'})`, tone: 'warn' };
  if (pair.autoVerdict === 'same') return { text: 'Automatic check found no difference. Not read by a person.', tone: 'warn' };
  return { text: 'Rules not confirmed', tone: 'warn' };
}

// Net spread over the logged passes, in cents per $1 pair. One series, so no legend; the dashed line is break-even.
function SpreadChart({ history, height = 120 }: { history: PairView['history']; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const points = history.filter((point) => point.net !== null) as Array<{ at: number; net: number; gross: number | null; tier: Tier }>;
  const W = 640;
  const pad = { top: 10, right: 72, bottom: 18, left: 6 };

  if (points.length < 2) {
    return <div className="arb-chart is-empty">The spread history starts drawing after the second pass.</div>;
  }

  const values = points.map((point) => point.net * 100);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const room = (high - low || 1) * 0.15;
  const min = low - room;
  const max = high + room;
  const t0 = points[0].at;
  const t1 = points[points.length - 1].at;
  const x = (at: number) => pad.left + ((at - t0) / (t1 - t0 || 1)) * (W - pad.left - pad.right);
  const y = (value: number) => pad.top + ((max - value) / (max - min)) * (height - pad.top - pad.bottom);
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(point.at).toFixed(1)},${y(point.net * 100).toFixed(1)}`).join(' ');
  const zero = y(0);
  const area = `${line} L${x(t1).toFixed(1)},${zero.toFixed(1)} L${x(t0).toFixed(1)},${zero.toFixed(1)} Z`;
  const shown = hover !== null ? points[hover] : points[points.length - 1];
  const clipId = `arb-clip-${t0}-${points.length}`;

  return (
    <div className="arb-chart">
      <div className="arb-chart-read">
        <b>{cents(shown.net)}</b> net after fees <span>{clock(shown.at)}</span>
        {shown.gross !== null ? <span>{cents(shown.gross)} before fees</span> : null}
      </div>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={`Net spread after fees across ${points.length} passes, latest ${cents(points[points.length - 1].net)}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const at = t0 + (((event.clientX - box.left) / box.width) * W - pad.left) / (W - pad.left - pad.right) * (t1 - t0);
          let best = 0;
          for (let index = 1; index < points.length; index += 1) if (Math.abs(points[index].at - at) < Math.abs(points[best].at - at)) best = index;
          setHover(best);
        }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={0} width={W} height={zero} />
          </clipPath>
        </defs>
        <line className="arb-zero" x1={pad.left} x2={W - pad.right} y1={zero} y2={zero} />
        <text className="arb-tick" x={W - pad.right + 6} y={zero + 4}>
          break-even
        </text>
        <text className="arb-tick" x={W - pad.right + 6} y={y(high) + 4}>
          {high > 0.05 ? `${high.toFixed(1)}¢` : ''}
        </text>
        <path className="arb-area" d={area} clipPath={`url(#${clipId})`} />
        <path className="arb-line" d={line} />
        {hover !== null ? <line className="arb-cross" x1={x(shown.at)} x2={x(shown.at)} y1={pad.top} y2={height - pad.bottom} /> : null}
        <circle className="arb-dot" cx={x(shown.at)} cy={y(shown.net * 100)} r={4} />
        <text className="arb-tick" x={pad.left} y={height - 4}>
          {clock(t0)}
        </text>
        <text className="arb-tick" x={W - pad.right} y={height - 4} textAnchor="end">
          {clock(t1)}
        </text>
      </svg>
    </div>
  );
}

// Where the dollar goes: the two legs, both fees, and what is left.
function DollarBar({ pair }: { pair: PairView }) {
  const quote = pair.latest;
  if (!quote || quote.gross === null || quote.net === null) return null;
  const names = legNames(quote.direction);
  const feeYes = (names.yes === 'Kalshi' ? quote.feeKalshi : quote.feePolymarket) ?? 0;
  const feeNo = (names.no === 'Kalshi' ? quote.feeKalshi : quote.feePolymarket) ?? 0;
  const fees = feeYes + feeNo;
  const legs = 1 - quote.gross;
  // The two leg prices are not stored separately once fees are netted, so show them from the quotes.
  const yesPrice = names.yes === 'Kalshi' ? pair.kalshi.ask : pair.polymarket.ask;
  const yes = yesPrice !== null && yesPrice < legs ? yesPrice : legs / 2;
  const no = legs - yes;
  const net = Math.max(0, quote.net);
  const total = Math.max(1, yes + no + fees);
  const parts = [
    { id: 'yes', label: `YES on ${names.yes}`, value: yes },
    { id: 'no', label: `NO on ${names.no}`, value: no },
    { id: 'fees', label: 'Fees, both venues', value: fees },
    { id: 'net', label: quote.net >= 0 ? 'Locked in' : 'Short of $1.00', value: quote.net >= 0 ? net : 0 },
  ];
  return (
    <div className="arb-dollar">
      <div className="arb-dollar-bar" role="img" aria-label={parts.map((part) => `${part.label} ${cents(part.value)}`).join(', ')}>
        {parts
          .filter((part) => part.value > 0)
          .map((part) => (
            <span key={part.id} className={`is-${part.id}`} style={{ flexGrow: Math.max(part.value / total, 0.012) }} title={`${part.label}: ${cents(part.value, 2)}`} />
          ))}
      </div>
      <dl>
        {parts.map((part) => (
          <div key={part.id} className={`is-${part.id}`}>
            <dt>
              <i aria-hidden />
              {part.label}
            </dt>
            <dd>{part.id === 'net' ? cents(quote.net, 2) : cents(part.value, part.id === 'fees' ? 2 : 1)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const REVIEW_CHOICES: Array<[ReviewVerdict, string]> = [
  ['same', 'Same bet'],
  ['wider-polymarket', 'Only YES on Polymarket is safe'],
  ['wider-kalshi', 'Only YES on Kalshi is safe'],
  ['different', 'Different bets'],
];

function RulesPanel({ pair, onReview, busy }: { pair: PairView; onReview: (pairId: string, verdict: ReviewVerdict | 'clear', note: string) => void; busy: boolean }) {
  const [note, setNote] = useState(pair.review?.note ?? '');
  return (
    <div className="arb-rules">
      {pair.review ? (
        <p className="arb-reading">
          <b>{pair.review.by === 'you' ? 'Your reading' : `Read by ${pair.review.by}`}</b> on {clock(pair.review.at)}: {pair.review.note || 'no note.'}
        </p>
      ) : (
        <p className="arb-reading is-open">
          {pair.kind === 'sports' && pair.autoTrusted
            ? "Both venues write game markets from a standard template for each sport. Claude read those templates once (Dec 18, 2026); this game's texts were checked against them automatically, not read one by one."
            : 'Nobody has read both rule texts yet. The checks below compare wording only.'}
        </p>
      )}
      <ul className="arb-checks">
        {pair.checks.map((check, index) => (
          <li key={`${check.name}-${index}`} className={`is-${check.status}`}>
            <i aria-hidden>{check.status === 'pass' ? '✓' : check.status === 'fail' ? '✕' : check.status === 'one-way' ? '→' : '?'}</i>
            <span>
              <b>{check.name}.</b> {check.detail}
            </span>
          </li>
        ))}
      </ul>
      <div className="arb-rule-texts">
        <div>
          <h5>
            Polymarket{' '}
            {pair.polymarket.url ? (
              <a href={pair.polymarket.url} target="_blank" rel="noreferrer">
                open market
              </a>
            ) : null}{' '}
            <Link href={`/contracts/polymarket/${encodeURIComponent(pair.polymarket.id)}`}>everything linked to it →</Link>
          </h5>
          <p>{pair.polymarket.rules ?? 'No rules text was published.'}</p>
        </div>
        <div>
          <h5>
            Kalshi <span className="research-mono">{pair.kalshi.ticker}</span>{' '}
            {pair.kalshi.url ? (
              <a href={pair.kalshi.url} target="_blank" rel="noreferrer">
                open market
              </a>
            ) : null}{' '}
            <Link href={`/contracts/kalshi/${encodeURIComponent(pair.kalshi.ticker)}`}>everything linked to it →</Link>
          </h5>
          <p>{pair.kalshi.rules ?? 'No rules text was published.'}</p>
        </div>
      </div>
      <div className="arb-review">
        <label>
          <span>Your reading of the two rule texts</span>
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="What differs, or why they match" maxLength={400} />
        </label>
        <div>
          {REVIEW_CHOICES.map(([verdict, label]) => (
            <button key={verdict} type="button" disabled={busy} className={pair.review?.verdict === verdict ? 'is-on' : ''} onClick={() => onReview(pair.id, verdict, note)}>
              {label}
            </button>
          ))}
          {pair.review ? (
            <button type="button" disabled={busy} onClick={() => onReview(pair.id, 'clear', '')}>
              Clear
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function OpportunityCard({ pair, now, onReview, busy }: { pair: PairView; now: number; onReview: (pairId: string, verdict: ReviewVerdict | 'clear', note: string) => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const quote = pair.latest!;
  const names = legNames(quote.direction);
  const days = pair.closesAt ? Math.max(0, (pair.closesAt - now) / 86_400_000) : null;
  const rules = rulesSummary(pair);
  const yesPrice = names.yes === 'Kalshi' ? pair.kalshi.ask : pair.polymarket.ask;
  const noBid = names.no === 'Kalshi' ? pair.kalshi.bid : pair.polymarket.bid;

  return (
    <article className={`arb-card is-${quote.tier}`}>
      <header>
        <div>
          <TierBadge tier={quote.tier} />
          <h4>{pair.polymarket.title}</h4>
          <p className="arb-sub">
            {pair.kind === 'sports' ? gameLine(pair) : `Kalshi: ${pair.kalshi.title.split(' — ').slice(-2).join(' · ')}`} <span className="research-mono">{pair.kalshi.ticker}</span>
            {pair.thinBook ? <span className="arb-thin"> thin book: {usd(quote.cost)} fits</span> : null}
          </p>
        </div>
        <div className="arb-net">
          <strong>{cents(quote.net)}</strong>
          <span>net per $1 pair</span>
        </div>
      </header>

      <div className="arb-legs">
        <div>
          <span>Buy YES · {names.yes}</span>
          <strong>{cents(yesPrice)}</strong>
        </div>
        <i aria-hidden>+</i>
        <div>
          <span>Buy NO · {names.no}</span>
          <strong>{noBid === null ? '–' : cents(1 - noBid)}</strong>
        </div>
        <i aria-hidden>→</i>
        <div className="is-pays">
          <span>One of them pays</span>
          <strong>$1.00</strong>
        </div>
      </div>

      <DollarBar pair={pair} />

      <dl className="arb-facts">
        <div>
          <dt>Size at a profit</dt>
          <dd>{quote.fromBook ? `${whole(quote.depth)} contracts` : 'not read'}</dd>
        </div>
        <div>
          <dt>Most it locks in</dt>
          <dd>{quote.fromBook ? dollars(quote.profit) : '–'}</dd>
        </div>
        <div>
          <dt>Money tied up</dt>
          <dd>{quote.fromBook ? dollars(quote.cost) : '–'}</dd>
        </div>
        <div>
          <dt>Resolves in</dt>
          <dd>{days === null ? 'unknown' : days < 2 ? `${Math.round(days * 24)} hours` : `${Math.round(days)} days`}</dd>
        </div>
        <div>
          <dt>Return a year</dt>
          <dd>{quote.annualized === null ? '–' : quote.annualized > 9.99 ? '999%+' : percent(quote.annualized)}</dd>
        </div>
      </dl>

      {quote.tier === 'actionable' || open ? <SpreadChart history={pair.history} /> : null}

      <footer>
        <span className={`arb-rules-line is-${rules.tone}`}>{rules.text}</span>
        <button type="button" className="arb-link" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? 'Hide rules' : 'Compare the rules'}
        </button>
      </footer>
      {open ? <RulesPanel pair={pair} onReview={onReview} busy={busy} /> : null}
    </article>
  );
}

function History({ items, now }: { items: OpportunityView[]; now: number }) {
  if (items.length === 0) return <p className="research-note">Nothing has been flagged yet. An entry appears here the first time a spread clears fees, and stays after it closes.</p>;
  return (
    <table className="research-table is-compact arb-history">
      <thead>
        <tr>
          <th>Question</th>
          <th>Status</th>
          <th>Legs</th>
          <th>Opened</th>
          <th title="How long the spread stayed above the line across consecutive passes">Lasted</th>
          <th>Peak net</th>
          <th title="Contracts available at a profit when the spread was widest">Size at peak</th>
          <th title="The most that could have been locked in, after fees, at any one pass">Most locked in</th>
          <th>Last net</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const names = legNames(item.direction);
          return (
            <tr key={item.id} className={item.closedAt === null ? 'is-notable' : ''}>
              <td className="is-text">{item.title}</td>
              <td>
                <TierBadge tier={item.tier} />
                <div className="research-dim">{item.closedAt === null ? 'open' : `closed ${ago(item.closedAt, now)}`}</div>
              </td>
              <td className="research-dim">
                YES {names.yes}
                <br />
                NO {names.no}
              </td>
              <td className="research-mono">{clock(item.openedAt)}</td>
              <td className="research-mono">{item.passes < 2 ? '1 pass' : span((item.closedAt ?? item.lastAt) - item.openedAt)}</td>
              <td className="research-mono">{cents(item.peakNet)}</td>
              <td className="research-mono">{whole(item.peakDepth)}</td>
              <td className="research-mono">{dollars(item.peakProfit)}</td>
              <td className="research-mono">{cents(item.lastNet)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type Filter = 'positive' | 'all' | 'unread' | 'different' | 'sports';

export function ArbTab() {
  const [arb, setArb] = useState<ArbView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>('positive');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [shown, setShown] = useState(25);
  const [notify, setNotify] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const announced = useRef<Set<number> | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/research/arb');
      const payload = (await response.json()) as { arb?: ArbView; error?: string };
      if (payload.arb) {
        setArb(payload.arb);
        setError(null);
      } else setError(payload.error ?? 'The arbitrage log could not be read.');
    } catch {
      setError('The arbitrage log could not be read.');
    }
    setNow(Date.now());
  }, []);

  const act = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const response = await fetch('/api/research/arb', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = (await response.json()) as { arb?: ArbView; error?: string };
      if (payload.arb) setArb(payload.arb);
      setError(payload.error ?? null);
    } catch {
      setError('That could not be done.');
    } finally {
      setBusy(false);
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    setNotify(typeof Notification !== 'undefined' && Notification.permission === 'granted' && window.localStorage.getItem('lagoon-arb-notify') === 'on');
  }, []);

  // Alerts: a browser notification the first time this page sees a newly opened, rules-checked opportunity.
  useEffect(() => {
    if (!arb) return;
    const open = arb.opportunities.filter((item) => item.closedAt === null && item.tier === 'actionable');
    if (announced.current === null) {
      announced.current = new Set(open.map((item) => item.id));
      return;
    }
    for (const item of open) {
      if (announced.current.has(item.id)) continue;
      announced.current.add(item.id);
      if (notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(`Lagoon: ${cents(item.lastNet)} locked after fees`, { body: `${item.title}\n${TIERS[item.tier].label}. Read-only alert, nothing was traded.` });
      }
    }
  }, [arb, notify]);

  const toggleNotify = useCallback(async () => {
    if (notify) {
      window.localStorage.setItem('lagoon-arb-notify', 'off');
      setNotify(false);
      return;
    }
    if (typeof Notification === 'undefined') return;
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission === 'granted') {
      window.localStorage.setItem('lagoon-arb-notify', 'on');
      setNotify(true);
    }
  }, [notify]);

  const onReview = useCallback((pairId: string, verdict: ReviewVerdict | 'clear', note: string) => void act({ action: 'review', pairId, verdict, note }), [act]);

  const active = useMemo(() => (arb ? arb.pairs.filter((pair) => pair.active && pair.latest) : []), [arb]);
  const lastPass = arb?.totals.lastPass ?? null;
  const fresh = useCallback((pair: PairView) => lastPass !== null && pair.latest?.at === lastPass, [lastPass]);

  const live = useMemo(() => {
    const rank: Record<string, number> = { actionable: 0, thin: 1, unverified: 2 };
    return active
      .filter((pair) => fresh(pair) && pair.latest!.tier in rank)
      .sort((a, b) => rank[a.latest!.tier] - rank[b.latest!.tier] || (b.latest!.net ?? 0) - (a.latest!.net ?? 0));
  }, [active, fresh]);

  const traps = useMemo(
    () =>
      active
        .filter((pair) => fresh(pair) && !pair.latest!.allowed && (pair.latest!.net ?? 0) > 0.005)
        .sort((a, b) => (b.latest!.net ?? 0) - (a.latest!.net ?? 0))
        .slice(0, 8),
    [active, fresh],
  );

  const rows = useMemo(() => {
    const list = active.filter((pair) => {
      if (filter === 'positive') return (pair.latest!.gross ?? -1) > 0;
      if (filter === 'unread') return !pair.review;
      if (filter === 'different') return !pair.latest!.allowed;
      if (filter === 'sports') return pair.kind === 'sports';
      return true;
    });
    return list.sort((a, b) => Number(b.latest!.allowed) - Number(a.latest!.allowed) || (b.latest!.net ?? -9) - (a.latest!.net ?? -9));
  }, [active, filter]);

  if (!arb) return <p className="research-note">{error ?? 'Reading the arbitrage log…'}</p>;

  const totals = arb.totals;
  const best = live.find((pair) => pair.latest!.tier !== 'unverified') ?? null;
  const stale = lastPass !== null && now - lastPass > 30 * 60_000;
  const lastErrors = arb.passes[0]?.errors;
  // Alerts are for spreads that clear every cost with the rules read. The rest are listed, not announced.
  const unalerted = arb.opportunities.filter((item) => item.closedAt === null && item.alertedAt === null && item.tier === 'actionable');

  return (
    <div className="arb">
      <section className="arb-hero">
        <header>
          <div>
            <div className="arb-eyebrow">
              <i className={stale || lastPass === null ? 'is-stale' : ''} aria-hidden />
              Kalshi × Polymarket · read-only · {lastPass === null ? 'never run' : `last pass ${ago(lastPass, now)}`}
            </div>
            <div className="arb-headline">
              <strong>{totals.actionableNow}</strong>
              <span>
                {totals.actionableNow === 1 ? 'spread clears' : 'spreads clear'} fees and the {percent(arb.settings.hurdle, 0)}-a-year hurdle right now
                <em>
                  {totals.flaggedNow - totals.actionableNow} more clear fees only or are waiting on a rules check, out of {totals.tracked} matched questions
                </em>
              </span>
            </div>
          </div>
          <div className="arb-actions">
            <button type="button" className="arb-check" disabled={busy} onClick={() => void act({ action: 'pass' })}>
              {busy ? 'Reading both venues…' : 'Check now'}
            </button>
            <button type="button" className="arb-link" onClick={() => void toggleNotify()} aria-pressed={notify}>
              {notify ? 'Alerts on in this browser' : 'Turn on browser alerts'}
            </button>
          </div>
        </header>

        <div className="arb-stats">
          <div>
            <span>Best confirmed spread</span>
            <strong>{best ? cents(best.latest!.net) : '–'}</strong>
            <em>{best ? `${whole(best.latest!.depth)} contracts, ${dollars(best.latest!.profit)} at most` : 'none open'}</em>
          </div>
          <div>
            <span>Questions matched</span>
            <strong>{totals.tracked}</strong>
            <em>{arb.passes.find((pass) => pass.discovered) ? `from ${whole(arb.passes.find((pass) => pass.discovered)!.pmMarkets)} Polymarket and ${whole(arb.passes.find((pass) => pass.discovered)!.ksMarkets)} Kalshi markets` : 'no full scan yet'}</em>
          </div>
          <div>
            <span>Rules read</span>
            <strong>
              {totals.reviewed} <small>of {totals.tracked}</small>
            </strong>
            <em>{totals.different} judged different bets</em>
          </div>
          <div>
            <span>Log</span>
            <strong>{whole(totals.quotes)}</strong>
            <em>
              spread readings over {totals.passes} pass{totals.passes === 1 ? '' : 'es'}
              {totals.firstPass ? `, since ${clock(totals.firstPass)}` : ''}
            </em>
          </div>
        </div>
        {error ? <p className="research-warning">{error}</p> : null}
        {stale ? <p className="research-warning">The last pass was {ago(lastPass!, now)}. Prices below are that old.</p> : null}
        {lastErrors ? <p className="research-warning">Problems at the last pass: {lastErrors}</p> : null}
      </section>

      {unalerted.length > 0 ? (
        <section className="arb-alert" role="status">
          <div>
            <b>
              {unalerted.length} new alert{unalerted.length === 1 ? '' : 's'}
            </b>
            {unalerted.slice(0, 3).map((item) => (
              <span key={item.id}>
                {item.title}: {cents(item.lastNet)} net, open since {clock(item.openedAt)}
              </span>
            ))}
          </div>
          <button type="button" className="arb-link" disabled={busy} onClick={() => void act({ action: 'seen', ids: unalerted.map((item) => item.id) })}>
            Mark seen
          </button>
        </section>
      ) : null}

      <section className="arb-block">
        <h3>Open now</h3>
        <p className="research-note">
          Buy YES on one venue and NO on the other. If both resolve the question the same way, exactly one leg pays $1.00, so a pair bought for less than $1.00 after fees is locked in. Prices
          come from each venue&apos;s live order book.
        </p>
        {live.length === 0 ? (
          <p className="arb-empty">No spread clears fees at the moment. That is the normal state: these gaps are small and close quickly.</p>
        ) : (
          <div className="arb-cards">
            {live.map((pair) => (
              <OpportunityCard key={pair.id} pair={pair} now={now} onReview={onReview} busy={busy} />
            ))}
          </div>
        )}
      </section>

      {traps.length > 0 ? (
        <section className="arb-block">
          <h3>Looks free, is not</h3>
          <p className="research-note">These price under $1.00 for the pair, but the two venues pay out on different things, so both legs can lose. They are logged and never alerted.</p>
          <ul className="arb-traps">
            {traps.map((pair) => {
              const failing = pair.checks.find((check) => check.status === 'fail' || check.status === 'one-way');
              return (
                <li key={pair.id}>
                  <div className="arb-trap-net">
                    <s>{cents(pair.latest!.net)}</s>
                  </div>
                  <div>
                    <b>{pair.polymarket.title}</b>
                    <span className="research-dim">
                      against Kalshi {pair.kalshi.title.split(' — ').slice(-2).join(' · ')} <span className="research-mono">{pair.kalshi.ticker}</span>
                    </span>
                    <p>{pair.review?.note || failing?.detail || 'The rules do not support this direction.'}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="arb-block">
        <h3>History</h3>
        <History items={arb.opportunities} now={now} />
      </section>

      <section className="arb-block">
        <div className="arb-block-head">
          <h3>Every matched question and game</h3>
          <div className="arb-filter" role="group" aria-label="Filter pairs">
            {(
              [
                ['positive', 'Under $1.00 before fees'],
                ['unread', 'Rules not read'],
                ['different', 'Different bets'],
                ['sports', 'Sports'],
                ['all', 'All'],
              ] as Array<[Filter, string]>
            ).map(([id, label]) => (
              <button key={id} type="button" className={filter === id ? 'is-on' : ''} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <table className="research-table is-compact arb-pairs">
          <thead>
            <tr>
              <th>Question (Polymarket / Kalshi)</th>
              <th>Polymarket bid / ask</th>
              <th>Kalshi bid / ask</th>
              <th title="What is left of $1.00 after buying both legs at the best prices">Before fees</th>
              <th title="After both venues' taker fees">After fees</th>
              <th>Rules</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((pair) => {
              const quote = pair.latest!;
              const rules = rulesSummary(pair);
              return [
                <tr key={pair.id} className={quote.tier === 'actionable' || quote.tier === 'thin' ? 'is-notable' : ''}>
                  <td className="is-text">
                    <div>{pair.polymarket.title}</div>
                    <div className="research-dim">
                      {pair.kind === 'sports' ? gameLine(pair) : pair.kalshi.title.split(' — ').slice(-2).join(' · ')} <span className="research-mono">{pair.kalshi.ticker}</span>
                    </div>
                  </td>
                  <td className="research-mono">
                    {cents(pair.polymarket.bid)} / {cents(pair.polymarket.ask)}
                  </td>
                  <td className="research-mono">
                    {cents(pair.kalshi.bid)} / {cents(pair.kalshi.ask)}
                  </td>
                  <td className="research-mono">{cents(quote.gross)}</td>
                  <td className="research-mono">
                    {quote.allowed ? cents(quote.net) : <s title="The rules do not support this direction">{cents(quote.net)}</s>}
                    {!quote.fromBook && (quote.gross ?? -1) > 0 ? <div className="research-dim">top of book</div> : null}
                    {pair.thinBook && (quote.net ?? 0) > 0 ? <div className="arb-thin" title="How many dollars the spread can take before it closes">thin: {usd(quote.cost)} fits</div> : null}
                  </td>
                  <td>
                    <span className={`arb-rules-line is-${rules.tone}`}>{rules.text}</span>
                  </td>
                  <td>
                    <button type="button" className="arb-link" onClick={() => setExpanded(expanded === pair.id ? null : pair.id)} aria-expanded={expanded === pair.id}>
                      {expanded === pair.id ? 'Hide' : 'Rules'}
                    </button>
                  </td>
                </tr>,
                expanded === pair.id ? (
                  <tr key={`${pair.id}-rules`} className="arb-expand">
                    <td colSpan={7}>
                      <SpreadChart history={pair.history} height={110} />
                      <RulesPanel pair={pair} onReview={onReview} busy={busy} />
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="research-note">Nothing matches this filter.</p> : null}
        {rows.length > shown ? (
          <button type="button" className="arb-link arb-more" onClick={() => setShown(shown + 50)}>
            Show more ({rows.length - shown} left)
          </button>
        ) : null}
      </section>

      <p className="research-note">
        What &ldquo;after fees&rdquo; covers: Kalshi&apos;s taker fee (7% of price times one minus price, times the series multiplier, rounded up to the cent) and Polymarket&apos;s taker
        fee at the rate each market carries. What it leaves out: moving dollars into and out of USDC, deposit fees, the chance a quote is gone before both legs fill, and the chance the venues
        resolve differently despite matching rules. A spread counts as clearing costs only if it also earns more than {percent(arb.settings.hurdle, 0)} a year for the time the money is locked
        up. Lagoon reads prices here and never places an order.
      </p>
    </div>
  );
}
