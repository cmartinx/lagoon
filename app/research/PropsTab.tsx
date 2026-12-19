'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { CONDITIONS, shortPhrase, STAT_LABELS, type PropFinding, type Scope } from '@/lib/props/analysis';
import type { LiveLine, PropsState } from '@/lib/props/store';
import type { PropCard } from '@/lib/props/strategy';
import type { Check } from '@/lib/research/discovery';

type Payload = { props?: PropsState; error?: string };

const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;
const signedPts = (value: number) => (Math.abs(value) < 0.0005 ? '0.0 pts' : `${value > 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)} pts`);
const cents = (value: number) => (Math.abs(value) < 0.0005 ? '0.0¢' : `${value > 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)}¢`);
const price = (value: number) => `${Math.round(value * 100)}¢`;
const dollars = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Math.abs(value) < 1000 && value % 1 !== 0 ? 2 : 0 })}`;
const count = (value: number) => value.toLocaleString('en-US');
const clock = (time: number | null) => (time ? new Date(time).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'time not set');
const day = (value: string | null) => (value ? new Date(`${value}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'n/a');

// The fairness track spans 40% to 60%: lines sit near 50¢ by construction.
const track = (value: number) => Math.max(0, Math.min(100, ((value - 0.4) / 0.2) * 100));

const SCOPES: Scope[] = ['all', 'pts', 'reb', 'ast'];
const SCOPE_SHORT: Record<Scope, string> = { all: 'All', pts: 'Points', reb: 'Rebounds', ast: 'Assists' };
const FAMILY_LABELS: Record<string, string> = { rest: 'Rest', travel: 'Travel', altitude: 'Altitude', venue: 'Venue', opponent: 'Opponent', form: 'Form', control: 'No-reason controls' };
const FAMILY_ORDER = ['rest', 'travel', 'altitude', 'venue', 'opponent', 'form', 'control'];

function Mark({ check }: { check: Check }) {
  const tone = check.status === 'fail' && !check.required ? 'advice' : check.status;
  return (
    <span className={`disc-mark is-${tone}`} title={`${check.label}: ${check.detail}`}>
      {check.status === 'pass' ? '✓' : check.status === 'fail' ? '✕' : '–'}
    </span>
  );
}

// Every situation on one axis: how strongly its lines missed their prices, with the band that shuffled
// noise reaches. A dot inside the band is indistinguishable from luck.
function SituationMap({ findings, bar, selected, onSelect }: { findings: PropFinding[]; bar: number; selected: string | null; onSelect: (key: string) => void }) {
  // Opens on the stat of the strongest pattern, so the highlighted row is in view.
  const [scope, setScope] = useState<Scope>(() => findings.find((finding) => finding.key === selected)?.scope ?? 'all');
  const [hover, setHover] = useState<string | null>(null);
  const rows = useMemo(() => {
    const byKey = new Map(findings.map((finding) => [finding.key, finding]));
    return FAMILY_ORDER.flatMap((family) =>
      CONDITIONS.filter((condition) => condition.family === family)
        .map((condition) => ({ condition, finding: byKey.get(`${condition.id}>${scope}`) }))
        .filter((row): row is { condition: (typeof CONDITIONS)[number]; finding: PropFinding } => Boolean(row.finding)),
    );
  }, [findings, scope]);

  const signed = (finding: PropFinding) => (finding.side === 'over' ? 1 : -1) * Math.abs(finding.discovery.z);
  const extent = Math.max(bar * 1.25, 3.2, ...rows.map((row) => Math.abs(signed(row.finding)) + 0.3));
  const width = 920;
  const left = 372;
  const right = 24;
  const rowHeight = 23;
  const top = 56;
  let y = top;
  let lastFamily = '';
  const placed = rows.map((row) => {
    if (row.condition.family !== lastFamily) {
      y += lastFamily ? 20 : 4;
      lastFamily = row.condition.family;
    }
    const at = y;
    y += rowHeight;
    return { ...row, y: at, heads: row.condition.family };
  });
  const height = y + 30;
  const x = (z: number) => left + ((z + extent) / (2 * extent)) * (width - left - right);
  const active = placed.find((row) => row.finding.key === (hover ?? selected));
  const seenFamilies = new Set<string>();

  return (
    <div className="props-map">
      <header>
        <div>
          <span className="disc-eyebrow">Every situation tested</span>
          <h3>Where each one landed against shuffled noise</h3>
        </div>
        <div className="disc-filters" role="tablist" aria-label="Stat">
          {SCOPES.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={scope === id} className={scope === id ? 'is-active' : ''} onClick={() => setScope(id)}>
              {SCOPE_SHORT[id]}
            </button>
          ))}
        </div>
      </header>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Strength of each situation, unders to the left and overs to the right, with the band that shuffled noise reaches">
        <rect className="props-map-band" x={x(-bar)} y={top - 8} width={x(bar) - x(-bar)} height={height - top - 20} />
        <line className="props-map-zero" x1={x(0)} x2={x(0)} y1={top - 8} y2={height - 28} />
        <text className="props-map-axis" x={left} y={16}>
          ← unders paid more than priced
        </text>
        <text className="props-map-axis" x={width - right} y={16} textAnchor="end">
          overs paid more than priced →
        </text>
        <text className="props-map-axis is-band" x={x(0)} y={36} textAnchor="middle">
          inside this band = luck
        </text>
        {placed.map((row) => {
          const head = !seenFamilies.has(row.heads);
          seenFamilies.add(row.heads);
          const z = signed(row.finding);
          const out = Math.abs(z) > bar;
          const isSelected = row.finding.key === selected;
          const tone = row.finding.verdict === 'valid' ? 'is-valid' : out ? 'is-out' : 'is-in';
          return (
            <g key={row.finding.key} className={`props-map-row ${tone}${isSelected ? ' is-selected' : ''}`} onMouseEnter={() => setHover(row.finding.key)} onMouseLeave={() => setHover(null)} onClick={() => onSelect(row.finding.key)}>
              {head ? (
                <text className="props-map-family" x={0} y={row.y - 12}>
                  {FAMILY_LABELS[row.heads]}
                </text>
              ) : null}
              <rect className="props-map-hit" x={0} y={row.y - rowHeight / 2} width={width} height={rowHeight} />
              <text className="props-map-label" x={left - 14} y={row.y + 4} textAnchor="end">
                {row.condition.short ?? row.condition.phrase}
              </text>
              <line className="props-map-stem" x1={x(0)} x2={x(z)} y1={row.y} y2={row.y} />
              <circle cx={x(z)} cy={row.y} r={Math.max(3.5, Math.min(8, Math.sqrt(row.finding.discovery.n) / 9))} />
            </g>
          );
        })}
        {[-3, -2, -1, 1, 2, 3].filter((tick) => Math.abs(tick) < extent).map((tick) => (
          <text key={tick} className="props-map-tick" x={x(tick)} y={height - 8} textAnchor="middle">
            {Math.abs(tick)}σ
          </text>
        ))}
      </svg>
      <p className="props-map-read" aria-live="polite">
        {active ? (
          <>
            <b>{active.finding.sentence}</b> {count(active.finding.discovery.n)} lines, {cents(active.finding.discovery.net)} a contract after costs. {active.finding.verdict === 'valid' ? 'Passed every required check.' : `Fails ${active.finding.failed} required check${active.finding.failed === 1 ? '' : 's'}.`}
          </>
        ) : (
          'Hover a dot to read it; click to open its scorecard. Dot size is the number of lines. Position is strength in standard errors, counted by team-game.'
        )}
      </p>
    </div>
  );
}

function Ladder({ buckets }: { buckets: PropsState['ladder'] }) {
  const size = 250;
  const pad = 38;
  const at = (value: number) => pad + value * (size - pad * 1.5);
  const total = buckets.reduce((sum, bucket) => sum + bucket.n, 0);
  return (
    <figure className="props-ladder">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="How often a prop paid, against its price before tip-off, in ten price bands">
        <line className="props-ladder-fair" x1={at(0)} y1={size - at(0)} x2={at(1)} y2={size - at(1)} />
        {[0, 0.5, 1].map((tick) => (
          <g key={tick}>
            <text className="props-map-tick" x={at(tick)} y={size - 8} textAnchor="middle">
              {tick * 100}¢
            </text>
            <text className="props-map-tick" x={pad - 8} y={size - at(tick) + 3} textAnchor="end">
              {tick * 100}%
            </text>
          </g>
        ))}
        {buckets.map((bucket) => (
          <circle key={bucket.from} className="props-ladder-dot" cx={at(bucket.implied)} cy={size - at(bucket.actual)} r={Math.max(3, Math.min(7, Math.sqrt(bucket.n) / 14))}>
            <title>{`Priced ${price(bucket.implied)} on average, paid ${pct(bucket.actual)} of the time (${count(bucket.n)} markets)`}</title>
          </circle>
        ))}
      </svg>
      <figcaption>
        Every strike with a quote, not just the line: {count(total)} markets. Dots on the dashed line mean the price was right on average.
      </figcaption>
    </figure>
  );
}

function Months({ finding }: { finding: PropFinding }) {
  const max = Math.max(0.02, ...finding.months.map((month) => Math.abs(month.edge)));
  return (
    <div className="props-months" aria-label="Edge by month">
      {finding.months.map((month) => (
        <div key={month.month} className={`${month.agrees ? 'is-with' : 'is-against'}${month.n < 15 ? ' is-thin' : ''}`} title={`${month.month}: ${signedPts(month.edge)} over ${month.n} lines`}>
          <span>
            <i style={{ height: `${(Math.abs(month.edge) / max) * 50}%` }} />
          </span>
          <em>{new Date(`${month.month}-15T00:00:00Z`).toLocaleDateString([], { month: 'short' })}</em>
        </div>
      ))}
    </div>
  );
}

function Card({ card, finding, enrolled, busy, onEnrol }: { card: PropCard; finding: PropFinding; enrolled: boolean; busy: boolean; onEnrol: () => void }) {
  return (
    <section className="disc-strategy is-verified">
      <header>
        <span className="disc-eyebrow">What this is useful for · prediction contract</span>
        <span className="disc-tag">Verified</span>
      </header>
      <h4>{card.headline}</h4>
      <div className="disc-strategy-grid">
        <div>
          <h5>Express it with</h5>
          <ul>
            <li>
              <b>{card.instrument.name}</b>
              <small>{card.instrument.note}</small>
            </li>
          </ul>
        </div>
        <div>
          <h5>In and out</h5>
          <p>{card.entry}</p>
          <p>{card.exit}</p>
        </div>
        <div>
          <h5>Expected against costs, per contract</h5>
          <dl>
            <dt>Wins</dt>
            <dd>
              {pct(card.expected.hitRate)} <small>priced at {pct(card.expected.implied)}</small>
            </dd>
            <dt>Edge</dt>
            <dd>{cents(card.expected.edge)}</dd>
            <dt>Spread and fee</dt>
            <dd>−{(card.expected.cost * 100).toFixed(1)}¢</dd>
            <dt>Left over</dt>
            <dd className="is-strong">{cents(card.expected.net)}</dd>
            <dt>Held-back season</dt>
            <dd>{card.expected.holdoutNet === null ? 'n/a' : cents(card.expected.holdoutNet)}</dd>
            <dt>How often</dt>
            <dd>{card.frequency.linesPerWeek.toFixed(0)} lines a week</dd>
          </dl>
        </div>
        <div>
          <h5>How big</h5>
          <p className="disc-size">
            {dollars(card.sizing.perLine)}
            <small>per line · at most {dollars(card.sizing.perGame)} on one team's game · pretend $100,000</small>
          </p>
          <div className="disc-reliability" title="Share of months pointing the same way">
            <i style={{ width: `${card.reliability * 100}%` }} />
          </div>
          <p className="is-dim">{card.sizing.text}</p>
        </div>
      </div>
      <div className="disc-strategy-lists">
        <div>
          <h5>Risks</h5>
          <ul>
            {card.risks.map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </div>
        <div>
          <h5>What would kill it</h5>
          <ul>
            {card.invalidation.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
      <footer>
        <p>{card.disclaimer}</p>
        <button type="button" className="disc-button is-primary" disabled={busy || enrolled} onClick={onEnrol}>
          {enrolled ? 'In the paper book' : 'Start pretend trades'}
        </button>
      </footer>
      <span hidden>{finding.key}</span>
    </section>
  );
}

function Detail({ finding, card, enrolled, busy, onEnrol }: { finding: PropFinding; card: PropCard | undefined; enrolled: boolean; busy: boolean; onEnrol: () => void }) {
  const { discovery } = finding;
  return (
    <section className="disc-card props-detail">
      <header>
        <div>
          <span className={`disc-verdict is-${finding.verdict}`}>{finding.verdict === 'valid' ? 'Verified' : `Not verified · fails ${finding.failed} required check${finding.failed === 1 ? '' : 's'}`}</span>
          <h3>{finding.sentence}</h3>
        </div>
      </header>
      <div className="props-detail-grid">
        <div>
          <div className="props-versus" aria-label="How often it won against what the price said">
            <div>
              <span>Won</span>
              <strong>{pct(discovery.hitRate)}</strong>
              <i style={{ width: `${discovery.hitRate * 100}%` }} className="is-actual" />
            </div>
            <div>
              <span>Price said</span>
              <strong>{pct(discovery.implied)}</strong>
              <i style={{ width: `${discovery.implied * 100}%` }} />
            </div>
          </div>
          <dl className="props-facts">
            <div>
              <dt>Edge</dt>
              <dd>{signedPts(discovery.edge)}</dd>
            </div>
            <div>
              <dt>Spread + fee</dt>
              <dd>{(discovery.cost * 100).toFixed(1)}¢</dd>
            </div>
            <div>
              <dt>After costs</dt>
              <dd className={discovery.net > 0 ? 'is-up' : ''}>{cents(discovery.net)}</dd>
            </div>
            <div>
              <dt>Lines</dt>
              <dd>{count(discovery.n)}</dd>
            </div>
            <div>
              <dt>Team-games</dt>
              <dd>{count(discovery.games)}</dd>
            </div>
            <div>
              <dt>All other lines</dt>
              <dd>{signedPts(finding.rest.edge)}</dd>
            </div>
          </dl>
          <h5>Month by month in the season searched</h5>
          <Months finding={finding} />
          <p className="disc-fine">
            Bars above the line agree with the pattern, bars below go against it; faint bars have fewer than 15 lines. Why it might be real: {finding.mechanism.note}
          </p>
        </div>
        <ul className="disc-checks">
          {finding.checks.map((check) => (
            <li key={check.id}>
              <Mark check={check} />
              <div>
                <strong>
                  {check.label}
                  {check.required ? null : <em>advice only</em>}
                </strong>
                <p>{check.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {card ? <Card card={card} finding={finding} enrolled={enrolled} busy={busy} onEnrol={onEnrol} /> : null}
    </section>
  );
}

function Tonight({ live, findings }: { live: NonNullable<PropsState['live']>; findings: PropFinding[] }) {
  const byKey = new Map(findings.map((finding) => [finding.key, finding]));
  const games = new Map<string, LiveLine[]>();
  for (const line of live.matches) games.set(line.gameKey, [...(games.get(line.gameKey) ?? []), line]);
  const verified = live.matches.filter((line) => line.patterns.some((pattern) => pattern.verified)).length;
  return (
    <section className="disc-card">
      <header>
        <div>
          <span className="disc-eyebrow">Live Kalshi prices · read {new Date(live.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          <h3>
            {verified > 0 ? `${verified} line${verified === 1 ? '' : 's'} tonight sit in a verified situation` : 'Nothing verified to act on tonight'}
          </h3>
        </div>
        <p className="disc-fine">
          {live.games} upcoming game{live.games === 1 ? '' : 's'} with props listed, {count(live.lines)} lines. {live.matches.length - verified} of them sit in one of the {live.watched.filter((item) => !item.verified).length} closest misses, shown for watching only.
        </p>
      </header>
      {live.matches.length === 0 ? (
        <p className="arb-empty">No upcoming line is in a watched situation right now.</p>
      ) : (
        <div className="props-slate">
          {[...games.entries()].map(([gameKey, lines]) => (
            <article key={gameKey}>
              <header>
                <strong>{lines[0].matchup}</strong>
                <span>{clock(lines[0].tip)}</span>
              </header>
              <ul>
                {lines.slice(0, 8).map((line) => (
                  <li key={line.ticker}>
                    <div>
                      <b>{line.player}</b>
                      <span>
                        {line.team} · more than {line.strike} {STAT_LABELS[line.stat]} · {price(line.bid)} bid / {price(line.ask)} ask
                      </span>
                    </div>
                    <div className="props-chips">
                      {line.patterns.map((pattern) => (
                        <span key={pattern.key} className={pattern.verified ? 'is-verified' : ''} title={`${byKey.get(pattern.key)?.sentence ?? ''} ${pattern.verified ? '' : 'NOT verified: failed the checks.'} If the past edge held in full, ${cents(pattern.estimate)} a contract after costs. ${Math.round(pattern.size)} contracts offered.`}>
                          {pattern.verified ? 'Verified' : 'Watch only'} · {pattern.side} at {price(pattern.price)} · {shortPhrase(pattern.key.split('>')[0])}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
                {lines.length > 8 ? <li className="props-more">and {lines.length - 8} more lines in this game</li> : null}
              </ul>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function PropsTab() {
  const [state, setState] = useState<PropsState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = (await (await fetch('/api/research/props', { cache: 'no-store' })).json()) as Payload;
      if (payload.props) setState(payload.props);
      setError(payload.error ?? '');
    } catch {
      setError('Lagoon could not be reached.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    setError('');
    try {
      const payload = (await (await fetch('/api/research/props', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) })).json()) as Payload;
      if (payload.props) setState(payload.props);
      setError(payload.error ?? '');
    } catch {
      setError('That could not be done.');
    }
    setBusy('');
  };

  if (!state) return <p className="research-note">{error || 'Loading player props…'}</p>;
  const { run, data } = state;

  if (!run) {
    return (
      <div className="disc props">
        <section className="disc-hero">
          <div>
            <span className="disc-eyebrow">Player props · NBA over/unders on Kalshi</span>
            <h2>Load the prop history first</h2>
            <p>
              In a terminal, from the project folder, run <code>npm run props -- backfill</code> and then <code>npm run props -- analyze</code>. The first load reads every settled prop on Kalshi and its price before tip-off; it takes about an hour and can be stopped and resumed.
            </p>
          </div>
          <div className="disc-hero-side">
            <button type="button" className="disc-run" disabled={Boolean(busy) || data.quoted < 500} onClick={() => void act('analyze')}>
              {busy ? 'Working…' : 'Run the analysis'}
            </button>
            <span className="disc-fine">{count(data.quoted)} prices loaded so far.</span>
          </div>
        </section>
        {error ? <p className="research-warning">{error}</p> : null}
      </div>
    );
  }

  const chosen = run.findings.find((finding) => finding.key === selected) ?? run.findings[0];
  const enrolled = new Set(state.paper.rules.filter((rule) => rule.active).map((rule) => rule.key));
  const valid = run.findings.filter((finding) => finding.verdict === 'valid');
  const all = run.calibration.find((row) => row.scope === 'all');

  return (
    <div className="disc props">
      <section className="disc-hero">
        <div>
          <span className="disc-eyebrow">Player props · NBA over/unders on Kalshi · research only</span>
          <h2>
            {valid.length === 0
              ? `${run.tests} situations tested. None survived.`
              : `${valid.length} of ${run.tests} situations survived every check.`}
          </h2>
          <p>
            For each player, game and stat, the line is the Kalshi strike priced closest to 50¢ five minutes before tip-off. Each situation (rest, travel, altitude, opponent, form) is asked one question: did overs or unders pay more often than that price said? The {run.coverage.discoveryLines > 0 ? '2025-26' : ''} season was searched; the current season was held back to confirm.
            {run.counts.controlsPassingNoise > 0 ? ` ${run.counts.controlsPassingNoise} no-reason control${run.counts.controlsPassingNoise === 1 ? '' : 's'} (a weekday or slate size) beat the noise bar too, which is what coincidence looks like.` : ''}
          </p>
        </div>
        <div className="disc-hero-side">
          <button type="button" className="disc-run" disabled={Boolean(busy)} onClick={() => void act('live')}>
            {busy === 'live' ? 'Reading Kalshi…' : "Check tonight's prices"}
          </button>
          <button type="button" className="disc-link" disabled={Boolean(busy)} onClick={() => void act('update')}>
            {busy === 'update' ? 'Loading new games…' : 'Load new results and re-run'}
          </button>
          <span className="disc-fine">Last run {new Date(run.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Reads public prices only; cannot place an order.</span>
        </div>
      </section>
      {error ? <p className="research-warning">{error}</p> : null}
      {data.waiting > 2000 ? <p className="research-warning">{count(data.waiting)} settled props still have no price downloaded, so this run covers part of the history. Run "npm run props -- backfill" to finish.</p> : null}

      <dl className="props-strip">
        <div>
          <dt>Lines analysed</dt>
          <dd>{count(run.coverage.lines)}</dd>
          <small>
            {count(run.coverage.perStat.pts)} points · {count(run.coverage.perStat.reb)} rebounds · {count(run.coverage.perStat.ast)} assists
          </small>
        </div>
        <div>
          <dt>Games · players</dt>
          <dd>
            {count(run.coverage.games)} · {count(run.coverage.players)}
          </dd>
          <small>
            {day(run.coverage.from)} to {day(run.coverage.to)}, regular season only
          </small>
        </div>
        <div>
          <dt>Searched · held back</dt>
          <dd>
            {count(run.coverage.discoveryLines)} · {count(run.coverage.holdoutLines)}
          </dd>
          <small>held-back season opened for {run.holdoutLooks} pattern{run.holdoutLooks === 1 ? '' : 's'}</small>
        </div>
        <div>
          <dt>Noise bar · strongest real</dt>
          <dd>
            {run.noise.bar.toFixed(2)}σ · {run.noise.strongestReal.toFixed(2)}σ
          </dd>
          <small>best of {run.noise.shuffles} shuffled runs at the {(run.criteria.noisePercentile * 100).toFixed(0)}th percentile</small>
        </div>
      </dl>

      <section className="disc-card props-fair">
        <div>
          <span className="disc-eyebrow">Before any situation</span>
          <h3>Is the line fair on its own?</h3>
          <div className="props-fair-rows">
            {run.calibration.map((row) => (
              <div key={row.scope}>
                <span>{SCOPE_SHORT[row.scope]}</span>
                <div className="props-fair-track" title={`Over won ${pct(row.overRate)}; priced at ${pct(row.implied)}`}>
                  <i style={{ left: `${track(Math.min(row.overRate, row.implied))}%`, width: `${Math.abs(track(row.overRate) - track(row.implied))}%` }} />
                  <b style={{ left: `${track(row.implied)}%` }} />
                  <em style={{ left: `${track(row.overRate)}%` }} />
                </div>
                <strong>{signedPts(row.overRate - row.implied)}</strong>
                <small>
                  every over {cents(row.overNet)} · every under {cents(row.underNet)}
                </small>
              </div>
            ))}
          </div>
          <p className="disc-fine">
            Each track runs from 40% to 60%. The tick is the average price of the over; the dot is how often the over actually won. {all ? `Across ${count(all.n)} lines the over won ${pct(all.overRate)} against a price of ${pct(all.implied)}. Betting every line blindly returns ${cents(all.overNet)} a contract on overs and ${cents(all.underNet)} on unders, after the spread and Kalshi's fee.` : ''}
          </p>
        </div>
        <Ladder buckets={state.ladder} />
      </section>

      <section className="disc-card">
        <SituationMap findings={run.findings} bar={run.noise.bar} selected={chosen?.key ?? null} onSelect={setSelected} />
      </section>

      {chosen ? <Detail finding={chosen} card={state.cards[chosen.key]} enrolled={enrolled.has(chosen.key)} busy={Boolean(busy)} onEnrol={() => void act('enrol', { key: chosen.key })} /> : null}

      {state.live ? (
        <Tonight live={state.live} findings={run.findings} />
      ) : (
        <section className="disc-card">
          <span className="disc-eyebrow">Live Kalshi prices</span>
          <h3>Tonight has not been checked yet</h3>
          <p className="disc-fine">"Check tonight's prices" reads the props listed for upcoming games and marks the lines that sit in a verified situation, or in one of the closest misses (labelled as such).</p>
        </section>
      )}

      <section className="disc-card">
        <header>
          <div>
            <span className="disc-eyebrow">Paper book · pretend money only</span>
            <h3>{state.paper.rules.length === 0 ? 'No pattern is being paper traded' : `${dollars(state.paper.pnl)} on ${state.paper.settled} settled pretend bets`}</h3>
          </div>
          {state.paper.rules.some((rule) => rule.active) ? (
            <button type="button" className="disc-button" disabled={Boolean(busy)} onClick={() => void act('paper')}>
              {busy === 'paper' ? 'Running…' : 'Run a pass now'}
            </button>
          ) : null}
        </header>
        {state.paper.rules.length === 0 ? (
          <p className="disc-fine">Only a pattern that passes every required check can be promoted, from its strategy card. A pass then makes a $100 pretend buy at the offered price on each matching line within 90 minutes of tip-off, and settles it from Kalshi's result. Lagoon never places real orders.</p>
        ) : (
          <>
            <ul className="props-rules">
              {state.paper.rules.map((rule) => (
                <li key={rule.key}>
                  <span>{rule.label}</span>
                  <button type="button" className="disc-link" disabled={Boolean(busy) || !rule.active} onClick={() => void act('retire', { key: rule.key })}>
                    {rule.active ? 'Retire' : 'Retired'}
                  </button>
                </li>
              ))}
            </ul>
            {state.paper.trades.length > 0 ? (
              <table className="research-table is-compact">
                <thead>
                  <tr>
                    <th>Bought</th>
                    <th>Pretend position</th>
                    <th>Price</th>
                    <th>Contracts</th>
                    <th>Result</th>
                    <th>P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {state.paper.trades.slice(0, 40).map((trade) => (
                    <tr key={trade.id}>
                      <td>{clock(trade.at)}</td>
                      <td>{trade.label}</td>
                      <td>{price(trade.price)}</td>
                      <td>{trade.contracts}</td>
                      <td>{trade.result ?? 'open'}</td>
                      <td>{trade.pnl === null ? '–' : dollars(trade.pnl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="disc-fine">No pretend bets yet. {state.paper.open} open.</p>
            )}
          </>
        )}
      </section>

      <section className="disc-card props-source">
        <span className="disc-eyebrow">Where this comes from, and what it cannot see</span>
        <p>
          Everything is Kalshi public market data: {count(data.markets)} prop markets across {count(data.games)} games from {day(data.firstDay)} to {day(data.lastDay)}, of which {count(data.quoted)} have a price from before tip-off. {count(data.voided)} props voided because the player sat out are left out, and {count(data.noQuote)} had no quote in the 25 minutes before tip. For last season, Kalshi's archive answers one market at a time, so only the strikes either side of 50¢ were read for each player ({count(data.skipped)} others skipped); the price-ladder chart is therefore fuller for this season than last.
          NBA.com is not used: its terms bar using its statistics in connection with any gambling activity. So there are no minutes, positions or injury reports here, and "defence against a position" could not be tested.
        </p>
        <p>
          Two things the test relies on were checked against Kalshi's own game records. Start time: read for {count(data.gamesTimed)} of {count(data.games)} games (a prop's own expiry turned out to be an unreliable clock, running up to three hours late in autumn 2026, which would have let results leak into the "pregame" price). {data.hitAfterTipShare === null ? 'n/a' : `${(data.hitAfterTipShare * 100).toFixed(2)}%`} of props that paid out did so after the scheduled tip. Host: the record names the second team in the ticker as host in {count(data.hostConfirmed)} games and the first in {count(data.hostContradicted)}.
        </p>
      </section>
    </div>
  );
}
