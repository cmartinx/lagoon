'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { CRITERION_LABELS, CRITERION_ORDER, WINDOW_PHRASES, type Check, type Criteria, type CriterionId, type DiscoveryResult, type Finding } from '@/lib/research/discovery';
import type { DiscoveryState } from '@/lib/research/discovery-store';
import { buildStrategy, type Strategy } from '@/lib/research/strategy';

type Response = { discovery?: DiscoveryState; error?: string };

// Kept here rather than imported: the weather module reaches the database, which a page cannot load.
const WEATHER_SOURCE_LABELS: Record<string, string> = { 'open-meteo': 'Open-Meteo (reanalysis model)', 'noaa-ghcn': 'NOAA GHCN-Daily (airport station)' };

const median = (values: number[]) => (values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : 0);
const pct = (value: number, digits = 2) => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(digits)}%`;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const dollars = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`;

function size(finding: Finding, value: number): string {
  if (finding.measure === 'range') return `${value.toFixed(2)}×`;
  return finding.outcomeKind === 'odds' ? `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(2)} pts` : pct(value);
}

// What each rule means and the one number that tunes it.
const RULES: Array<{ id: CriterionId; why: string; field?: keyof Criteria; unit?: string; scale?: number; step?: number }> = [
  { id: 'sample', why: 'A pattern seen a handful of times is an anecdote.', field: 'minSample', unit: 'matching days' },
  { id: 'multiple', why: 'Test thousands of things and hundreds look significant by luck. This limits the expected share of false alarms among what is kept.', field: 'maxFalseDiscovery', unit: '% false alarms at most', scale: 100 },
  { id: 'noise', why: 'The same search is run on shuffled history. A real finding must be stronger than the best thing chance produced in nearly all of those runs.', field: 'noisePercentile', unit: '% of shuffled runs beaten', scale: 100 },
  { id: 'simpler', why: '"Cold Mondays" must do better than plain "Mondays", or the weather is decoration.' },
  { id: 'stability', why: 'One wild year can carry an average. It should point the same way in most years.', field: 'minYearsConsistent', unit: '% of years agreeing', scale: 100 },
  { id: 'costs', why: 'An edge smaller than the cost of trading it is not an edge.', field: 'costBps', unit: 'bp round trip' },
  { id: 'timing', why: 'The condition must be a known fact before the trade goes on.' },
  { id: 'mechanism', why: 'Is there a believable reason? Patterns without one tend to stop without warning.' },
  { id: 'holdout', why: 'The final exam: recent data the search never saw. Every look raises the bar for the next.', field: 'holdoutAlpha', unit: '% chance of a false pass, shared by all looks', scale: 100, step: 0.5 },
];

function Mark({ check }: { check: Check }) {
  const tone = check.status === 'fail' && !check.required ? 'advice' : check.status;
  return (
    <span className={`disc-mark is-${tone}`} title={`${check.label}: ${check.detail}`}>
      {check.status === 'pass' ? '✓' : check.status === 'fail' ? '✕' : check.status === 'pending' ? '?' : '–'}
    </span>
  );
}

function Funnel({ result }: { result: DiscoveryResult }) {
  const stages = [
    { label: 'Combinations tested', value: result.tested, noise: null as number | null, note: `${result.conditions.toLocaleString()} conditions × ${result.outcomes} outcomes (each market: which way, and how far)` },
    { label: 'Look significant on their own', value: result.lookSignificant, noise: median(result.noise.lookSignificant), note: 'p < 0.05, the usual bar for one test' },
    { label: 'Clear the multiple-testing penalty', value: result.clearFalseDiscovery, noise: median(result.noise.clearFalseDiscovery), note: `at most ${(result.criteria.maxFalseDiscovery * 100).toFixed(0)}% false alarms` },
    { label: 'Beat shuffled noise', value: result.beatNoise, noise: null, note: `stronger than the best of ${(result.criteria.noisePercentile * 100).toFixed(0)}% of shuffled runs` },
    { label: 'Pass every other check', value: result.candidates + result.valid, noise: null, note: 'ready for the locked holdout' },
    { label: 'Verified', value: result.valid, noise: null, note: 'held on data the search never saw' },
  ];
  const scale = (value: number) => (value <= 0 ? 0 : Math.max(1.5, (Math.log10(value + 1) / Math.log10(result.tested + 1)) * 100));
  return (
    <ol className="disc-funnel">
      {stages.map((stage, index) => (
        <li key={stage.label} className={index === stages.length - 1 && stage.value > 0 ? 'is-final' : ''}>
          <div className="disc-funnel-number">{stage.value.toLocaleString()}</div>
          <div className="disc-funnel-body">
            <div className="disc-funnel-label">{stage.label}</div>
            <div className="disc-funnel-track">
              <i className="is-real" style={{ width: `${scale(stage.value)}%` }} />
              {stage.noise !== null ? <i className="is-noise" style={{ width: `${scale(stage.noise)}%` }} /> : null}
            </div>
            <div className="disc-funnel-note">
              {stage.note}
              {stage.noise !== null ? (
                <b>
                  {' '}
                  · shuffled noise makes {stage.noise.toLocaleString()}
                </b>
              ) : null}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

// Real results against the average shuffled run, by strength. Counts are on a log scale because the
// interesting part is the thin right-hand tail.
function StrengthChart({ result }: { result: DiscoveryResult }) {
  const width = 640;
  const height = 200;
  const pad = { left: 46, right: 14, top: 14, bottom: 30 };
  const bins = result.histogram;
  const top = Math.max(1, ...bins.map((bin) => Math.max(bin.real, bin.noise)));
  const x = (index: number) => pad.left + (index / bins.length) * (width - pad.left - pad.right);
  const y = (value: number) => height - pad.bottom - (Math.log10(value + 1) / Math.log10(top + 1)) * (height - pad.top - pad.bottom);
  const step = (values: number[]) => values.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(value).toFixed(1)} L${x(index + 1).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const noiseArea = `${step(bins.map((bin) => bin.noise))} L${x(bins.length)},${y(0)} L${x(0)},${y(0)} Z`;
  const bar = Number.isFinite(result.noise.bar) ? Math.min(bins.length, result.noise.bar / 0.25) : null;
  return (
    <figure className="disc-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="How strong the results are, real history against shuffled history">
        {[1, 10, 100, 1000, 10000].filter((tick) => tick <= top * 1.5).map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="disc-grid" />
            <text x={pad.left - 8} y={y(tick) + 3} textAnchor="end" className="disc-axis">
              {tick.toLocaleString()}
            </text>
          </g>
        ))}
        <path d={noiseArea} className="disc-noise-area" />
        <path d={step(bins.map((bin) => bin.real))} className="disc-real-line" />
        {bar !== null ? (
          <g>
            <line x1={x(bar)} x2={x(bar)} y1={pad.top} y2={height - pad.bottom} className="disc-bar-line" />
            <text x={x(bar) - 6} y={pad.top + 10} textAnchor="end" className="disc-axis is-bar">
              noise bar
            </text>
          </g>
        ) : null}
        {[0, 2, 4, 6].map((tick) => (
          <text key={tick} x={x(tick / 0.25)} y={height - 10} textAnchor="middle" className="disc-axis">
            {tick === 6 ? '6+' : tick}
          </text>
        ))}
      </svg>
      <figcaption>
        <span className="disc-key is-real" /> real history <span className="disc-key is-noise" /> average shuffled run · strength of each
        result, weak on the left. Where the line sits on the grey, the search found what chance finds.
      </figcaption>
    </figure>
  );
}

function Years({ finding }: { finding: Finding }) {
  const top = Math.max(1e-9, ...finding.years.map((year) => Math.abs(year.excess)));
  return (
    <div className="disc-years">
      {finding.years.map((year) => (
        <div key={year.year} className={year.agrees ? 'is-agree' : 'is-against'} title={`${year.year}: ${year.n} days, ${size(finding, year.mean)} on average`}>
          <div className="disc-year-bar">
            <i style={{ height: `${Math.max(6, (Math.abs(year.excess) / top) * 100)}%` }} />
          </div>
          <span>{year.year.slice(2)}</span>
          <em>{year.n}</em>
        </div>
      ))}
    </div>
  );
}

function StrategyCard({ strategy, finding, busy, onPromote }: { strategy: Strategy; finding: Finding; busy: boolean; onPromote: (paper: boolean) => void }) {
  const expected = strategy.expected;
  const range = finding.measure === 'range';
  return (
    <section className={`disc-strategy is-${strategy.status === 'verified' ? 'verified' : 'waiting'}`}>
      <header>
        <span className="disc-eyebrow">What this is useful for · {strategy.kind === 'directional' ? 'directional trade' : strategy.kind === 'volatility' ? 'volatility trade' : 'context only'}</span>
        <span className="disc-tag">{strategy.status === 'verified' ? 'Verified' : 'Sketch: awaiting the holdout'}</span>
      </header>
      <h4>{strategy.headline}</h4>
      <div className="disc-strategy-grid">
        <div>
          <h5>Express it with</h5>
          {strategy.expressions.length === 0 ? <p>Nothing suggested.</p> : null}
          <ul>
            {strategy.expressions.map((item) => (
              <li key={item.name}>
                <b>{item.name}</b> <em>{item.kind}</em>
                {item.note ? <small>{item.note}</small> : null}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h5>In and out</h5>
          <p>{strategy.entry}</p>
          <p>{strategy.exit}</p>
          <p className="is-dim">{strategy.stop}</p>
        </div>
        <div>
          <h5>{range ? 'Size of move' : 'Expected move against costs'}</h5>
          {range ? (
            <dl>
              <dt>These days</dt>
              <dd>{expected.gross.toFixed(2)}× the recent norm</dd>
              <dt>Other days</dt>
              <dd>{(expected.gross - expected.net).toFixed(2)}×</dd>
              <dt>Holdout gap</dt>
              <dd>{expected.holdoutNet === null ? 'not looked at' : `${expected.holdoutNet >= 0 ? '+' : '−'}${Math.abs(expected.holdoutNet).toFixed(2)}×`}</dd>
            </dl>
          ) : (
            <dl>
              <dt>Average per trade</dt>
              <dd>{pct(expected.gross)}</dd>
              <dt>Cost</dt>
              <dd>−{(expected.cost * 100).toFixed(2)}%</dd>
              <dt>Left over</dt>
              <dd className="is-strong">{pct(expected.net)}</dd>
              <dt>Wins</dt>
              <dd>
                {(expected.hitRate * 100).toFixed(0)}% <small>usually {(expected.usualHitRate * 100).toFixed(0)}%</small>
              </dd>
              <dt>Usual swing</dt>
              <dd>±{(expected.typicalSwing * 100).toFixed(2)}%</dd>
              <dt>On the holdout</dt>
              <dd>{expected.holdoutNet === null ? 'not looked at' : `${pct(expected.holdoutNet)} after costs`}</dd>
            </dl>
          )}
        </div>
        <div>
          <h5>How big</h5>
          <p className="disc-size">
            {strategy.sizing.notional > 0 ? dollars(strategy.sizing.notional) : '–'}
            <small>
              {range ? 'premium at most, per signal' : `per trade · ${(strategy.sizing.shareOfCapital * 100).toFixed(1)}% of a pretend $100,000`}
            </small>
          </p>
          <div className="disc-reliability" title="Share of years pointing the same way, halved until the holdout confirms it">
            <i style={{ width: `${strategy.reliability * 100}%` }} />
          </div>
          <p className="is-dim">{strategy.sizing.text}</p>
        </div>
      </div>
      <div className="disc-strategy-lists">
        <div>
          <h5>Risks</h5>
          <ul>
            {strategy.risks.map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </div>
        <div>
          <h5>What would kill it</h5>
          <ul>
            {strategy.invalidation.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </div>
      </div>
      <footer>
        <p>{strategy.disclaimer}</p>
        {strategy.paperReady ? (
          <div className="disc-actions">
            <button type="button" className="disc-button" disabled={busy} onClick={() => onPromote(false)}>
              Add to hypotheses
            </button>
            <button type="button" className="disc-button is-primary" disabled={busy} onClick={() => onPromote(true)}>
              Start paper trading
            </button>
          </div>
        ) : (
          <span className="disc-tag is-quiet">
            {finding.verdict !== 'valid' ? 'Paper trading unlocks once the holdout is passed' : 'Watch-only: the paper ledger cannot hold this'}
          </span>
        )}
      </footer>
    </section>
  );
}

function FindingCard({
  finding,
  criteria,
  open,
  busy,
  promoted,
  onToggle,
  act,
}: {
  finding: Finding;
  criteria: Criteria;
  open: boolean;
  busy: boolean;
  promoted: boolean;
  onToggle: () => void;
  act: (action: string, body: Record<string, unknown>) => void;
}) {
  const [note, setNote] = useState('');
  const strategy = useMemo(() => (open ? buildStrategy(finding, criteria) : null), [open, finding, criteria]);
  const range = finding.measure === 'range';
  const verb = range ? (finding.direction === 'long' ? 'moved more than usual' : 'moved less than usual') : finding.direction === 'long' ? 'rose' : 'fell';
  const failedRequired = finding.checks.filter((check) => check.required && check.status === 'fail');

  return (
    <article className={`disc-finding is-${finding.verdict}${open ? ' is-open' : ''}`}>
      <button type="button" className="disc-finding-head" onClick={onToggle} aria-expanded={open}>
        <div className="disc-finding-text">
          <p>
            {finding.conditionText}
            <span> → </span>
            <b>{finding.outcomeLabel.replace(/, size of move$/, '')}</b> {verb} {WINDOW_PHRASES[finding.window]}
          </p>
          <div className="disc-finding-stats">
            <span>
              <b>{size(finding, finding.mean)}</b> on average
            </span>
            <span>
              {range ? `other days ${finding.restMean.toFixed(2)}×` : `${(finding.hitRate * 100).toFixed(0)}% of the time, usually ${(finding.restHitRate * 100).toFixed(0)}%`}
            </span>
            <span>{finding.n} days</span>
            <span>strength {Math.abs(finding.z).toFixed(1)}</span>
          </div>
        </div>
        <div className="disc-finding-score">
          <div className="disc-marks">
            {CRITERION_ORDER.map((id) => {
              const check = finding.checks.find((item) => item.id === id);
              return check ? <Mark key={id} check={check} /> : null;
            })}
          </div>
          <span className={`disc-verdict is-${finding.verdict}`}>
            {finding.verdict === 'valid'
              ? 'Verified'
              : finding.verdict === 'candidate'
                ? 'Holdout pending'
                : `Invalid · ${failedRequired.length} failed`}
          </span>
        </div>
      </button>

      {open ? (
        <div className="disc-finding-detail">
          <div className="disc-detail-grid">
            <ul className="disc-checks">
              {finding.checks.map((check) => (
                <li key={check.id}>
                  <Mark check={check} />
                  <div>
                    <strong>
                      {check.label}
                      {!check.required ? <em>advisory</em> : null}
                    </strong>
                    <p>{check.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="disc-side">
              <h5>Year by year</h5>
              <Years finding={finding} />
              <p className="disc-fine">Bar height: how far matching days beat the rest of that year. Solid = same direction as the overall result. Number below: matching days.</p>

              <h5>Reason</h5>
              <p className="disc-fine">
                {finding.mechanism.by === 'you' ? 'Your call: ' : "Lagoon's first guess: "}
                {finding.mechanism.tag === 'plausible' ? 'plausible. ' : 'no known reason. '}
                {finding.mechanism.note}
              </p>
              <div className="disc-reason">
                <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Write the reason in a sentence" maxLength={400} />
                <button type="button" className="disc-button" disabled={busy || note.trim().length < 8} onClick={() => act('mechanism', { key: finding.key, tag: 'plausible', note })}>
                  Mark plausible
                </button>
                <button type="button" className="disc-button" disabled={busy} onClick={() => act('mechanism', { key: finding.key, tag: 'none', note })}>
                  No reason
                </button>
              </div>

              {finding.verdict === 'candidate' ? (
                <div className="disc-holdout-ask">
                  <p>
                    This passes everything the search can see. The last check spends one look at the sealed holdout. The answer is
                    recorded and cannot be retaken.
                  </p>
                  <button type="button" className="disc-button is-primary" disabled={busy} onClick={() => act('holdout', { key: finding.key })}>
                    Test on the locked holdout
                  </button>
                </div>
              ) : null}
              {finding.holdout ? (
                <p className="disc-fine">
                  Holdout look #{finding.holdout.look}: {finding.holdout.n} days from {finding.holdout.from} to {finding.holdout.to}, average{' '}
                  {size(finding, finding.holdout.mean)}.
                </p>
              ) : null}
              {promoted ? <p className="disc-fine is-accent">Already in the hypothesis tracker.</p> : null}
            </div>
          </div>
          {strategy ? (
            <StrategyCard strategy={strategy} finding={finding} busy={busy || promoted} onPromote={(paper) => act('promote', { key: finding.key, paper })} />
          ) : (
            <p className="disc-fine">No trade sketch: a finding has to pass its checks before it is worth asking what to do with it.</p>
          )}
        </div>
      ) : null}
    </article>
  );
}

function Rules({ state, busy, save }: { state: DiscoveryState; busy: boolean; save: (criteria: Criteria) => void }) {
  const [draft, setDraft] = useState<Criteria>(state.criteria);
  useEffect(() => setDraft(state.criteria), [state.criteria]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.criteria);
  return (
    <section className="disc-card disc-rules">
      <header>
        <div>
          <span className="disc-eyebrow">Verification rules</span>
          <h3>What makes a finding valid</h3>
        </div>
        <p className="disc-fine">
          {state.criteriaChanges.count === 0
            ? 'Defaults, never changed.'
            : `Changed ${state.criteriaChanges.count} time${state.criteriaChanges.count === 1 ? '' : 's'}, last on ${day(state.criteriaChanges.lastAt ?? 0)}. Loosening rules after seeing results is how people fool themselves, so every change is kept.`}
        </p>
      </header>
      <ul>
        {RULES.map((rule) => {
          const scale = rule.scale ?? 1;
          return (
            <li key={rule.id} className={draft.required[rule.id] ? '' : 'is-advisory'}>
              <label className="disc-switch" title={draft.required[rule.id] ? 'Required: failing this makes a finding invalid' : 'Advisory: shown, but cannot fail a finding'}>
                <input type="checkbox" checked={draft.required[rule.id]} onChange={(event) => setDraft({ ...draft, required: { ...draft.required, [rule.id]: event.target.checked } })} />
                <i />
              </label>
              <div>
                <strong>{CRITERION_LABELS[rule.id]}</strong>
                <p>{rule.why}</p>
              </div>
              {rule.field ? (
                <label className="disc-number">
                  <input
                    type="number"
                    step={rule.step ?? 1}
                    value={Number(((draft[rule.field] as number) * scale).toFixed(2))}
                    onChange={(event) => setDraft({ ...draft, [rule.field as string]: Number(event.target.value) / scale })}
                  />
                  <span>{rule.unit}</span>
                </label>
              ) : (
                <span className="disc-number is-empty">no setting</span>
              )}
            </li>
          );
        })}
      </ul>
      <footer>
        <label className="disc-number">
          <input type="number" value={draft.shuffles} onChange={(event) => setDraft({ ...draft, shuffles: Number(event.target.value) })} />
          <span>shuffled runs per scan</span>
        </label>
        <label className="disc-number">
          <input type="number" value={draft.minHoldoutSample} onChange={(event) => setDraft({ ...draft, minHoldoutSample: Number(event.target.value) })} />
          <span>holdout days needed</span>
        </label>
        <div className="disc-actions">
          <button type="button" className="disc-button" disabled={busy || JSON.stringify(draft) === JSON.stringify(state.defaults)} onClick={() => setDraft({ ...state.defaults, holdoutMonths: draft.holdoutMonths })}>
            Reset to defaults
          </button>
          <button type="button" className="disc-button is-primary" disabled={busy || !dirty} onClick={() => save(draft)}>
            Save rules
          </button>
        </div>
      </footer>
    </section>
  );
}

type Filter = 'all' | 'standing' | 'direction' | 'range';

export function DiscoveryTab() {
  const [state, setState] = useState<DiscoveryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    fetch('/api/research/discovery')
      .then((response) => response.json() as Promise<Response>)
      .then((body) => (body.discovery ? setState(body.discovery) : setError(body.error ?? 'Discovery could not be read.')))
      .catch(() => setError('Discovery could not be read.'));
  }, []);

  const act = useCallback(async (action: string, body: Record<string, unknown> = {}) => {
    setBusy(action);
    setError(null);
    try {
      const response = await fetch('/api/research/discovery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
      const payload = (await response.json()) as Response;
      if (payload.discovery) setState(payload.discovery);
      if (payload.error) setError(payload.error);
    } catch {
      setError('That could not be done.');
    } finally {
      setBusy(null);
    }
  }, []);

  const result = state?.result ?? null;
  const promoted = useMemo(() => new Set((state?.promoted ?? []).filter((item) => item.hypothesisId).map((item) => item.key)), [state]);
  const findings = useMemo(() => {
    const all = result?.findings ?? [];
    if (filter === 'standing') return all.filter((finding) => finding.verdict !== 'invalid');
    if (filter === 'direction') return all.filter((finding) => finding.measure === 'return');
    if (filter === 'range') return all.filter((finding) => finding.measure === 'range');
    return all;
  }, [result, filter]);
  const loadedCities = (state?.weather ?? []).filter((city) => city.days > 0);
  const standing = result ? result.candidates + result.valid : 0;

  if (!state) return <p className="research-note">{error ?? 'Reading discovery.'}</p>;

  return (
    <div className="disc">
      <section className="disc-hero">
        <div>
          <span className="disc-eyebrow">Discovery</span>
          <h2>Find the strange patterns. Then try to kill them.</h2>
          <p>
            Lagoon crosses every weekday, month, quarter, turn of the month and &ldquo;second Monday&rdquo; with the weather in{' '}
            {loadedCities.length > 0 ? loadedCities.map((city) => city.label).join(', ') : 'the cities you load'}, and asks what each market did next:
            which way it went, and whether it moved more than usual. A search that wide always finds something, so every finding gets a scorecard,
            and the same search is run on shuffled history to show how much of it is luck.
          </p>
        </div>
        <div className="disc-hero-side">
          <button type="button" className="disc-run" disabled={busy !== null} onClick={() => act('scan')}>
            {busy === 'scan' ? 'Searching…' : result ? 'Search again' : 'Run the search'}
          </button>
          <button type="button" className="disc-link" onClick={() => setShowRules((value) => !value)}>
            {showRules ? 'Hide the rules' : 'Edit the rules'}
          </button>
          {result ? (
            <p className="disc-fine">
              Last run {day(result.ranAt)} · searched {result.discoveryFrom} to {result.discoveryTo}
            </p>
          ) : null}
        </div>
      </section>

      {error ? <p className="research-warning">{error}</p> : null}
      {state.stale ? <p className="research-warning">The rules changed after this search ran. Search again to score findings against the new rules.</p> : null}
      {showRules ? <Rules state={state} busy={busy !== null} save={(criteria) => act('criteria', { criteria })} /> : null}

      {result ? (
        <>
          <section className="disc-card disc-verdict-card">
            <header>
              <div>
                <span className="disc-eyebrow">The honest count</span>
                <h3>
                  {standing === 0
                    ? 'Nothing survives. That is the usual answer.'
                    : result.valid > 0
                      ? `${result.valid} finding${result.valid === 1 ? '' : 's'} verified.`
                      : `${standing} finding${standing === 1 ? '' : 's'} ready for the holdout.`}
                </h3>
              </div>
              <p className="disc-fine">
                {result.lookSignificant.toLocaleString()} results look significant taken one at a time. Shuffled history, with no real pattern in it,
                produces {median(result.noise.lookSignificant).toLocaleString()}.
              </p>
            </header>
            <div className="disc-verdict-grid">
              <Funnel result={result} />
              <StrengthChart result={result} />
            </div>
            {result.notes.map((note) => (
              <p key={note} className="disc-fine">
                {note}
              </p>
            ))}
          </section>

          <section className="disc-list">
            <header>
              <div>
                <span className="disc-eyebrow">Findings</span>
                <h3>{standing > 0 ? 'Still standing first, then the nearest misses' : 'The nearest misses, and why each one fails'}</h3>
              </div>
              <div className="disc-filters">
                {(
                  [
                    ['all', 'All'],
                    ['standing', `Still standing (${standing})`],
                    ['direction', 'Which way'],
                    ['range', 'How far'],
                  ] as Array<[Filter, string]>
                ).map(([id, label]) => (
                  <button key={id} type="button" className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}>
                    {label}
                  </button>
                ))}
              </div>
            </header>
            <div className="disc-legend">
              {CRITERION_ORDER.map((id, index) => (
                <span key={id}>
                  <b>{index + 1}</b> {CRITERION_LABELS[id]}
                </span>
              ))}
            </div>
            {findings.length === 0 ? <p className="research-note">Nothing to show under this filter.</p> : null}
            {findings.map((finding) => (
              <FindingCard
                key={finding.key}
                finding={finding}
                criteria={result.criteria}
                open={open === finding.key}
                busy={busy !== null}
                promoted={promoted.has(finding.key)}
                onToggle={() => setOpen(open === finding.key ? null : finding.key)}
                act={act}
              />
            ))}
          </section>
        </>
      ) : (
        <section className="disc-card">
          <h3>No search has run yet</h3>
          <p className="research-note">
            The first search seals the most recent {state.criteria.holdoutMonths} months as the holdout. From then on the search never reads them; they
            are kept for testing the few findings that pass everything else.
          </p>
        </section>
      )}

      <div className="disc-foot">
        <section className="disc-card">
          <span className="disc-eyebrow">Locked holdout</span>
          {state.lock ? (
            <>
              <h3>Sealed from {state.lock.start}</h3>
              <p className="disc-fine">
                Locked on {day(state.lock.lockedAt)}. {state.looks.length} look{state.looks.length === 1 ? '' : 's'} used. The next finding must clear p ≤{' '}
                {(state.criteria.holdoutAlpha / (state.looks.length + 1)).toFixed(4)}.
              </p>
              {state.looks.length > 0 ? (
                <ul className="disc-looks">
                  {state.looks.map((look) => (
                    <li key={look.key}>
                      <span className={`disc-mark is-${look.result.pass ? 'pass' : 'fail'}`}>{look.result.pass ? '✓' : '✕'}</span>
                      <div>
                        <strong>
                          #{look.look} · {day(look.at)}
                        </strong>
                        <p>{look.result.reason}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <p className="disc-fine">Not sealed yet. The first search sets it.</p>
          )}
        </section>

        <section className="disc-card">
          <span className="disc-eyebrow">Weather history</span>
          <table className="research-table is-compact">
            <thead>
              <tr>
                <th>City</th>
                <th>Days</th>
                <th>Span</th>
                <th className="is-left">Source</th>
              </tr>
            </thead>
            <tbody>
              {state.weather.map((city) => (
                <tr key={city.city}>
                  <td>{city.label}</td>
                  <td>{city.days ? city.days.toLocaleString() : '–'}</td>
                  <td>{city.from && city.to ? `${city.from} → ${city.to}` : '–'}</td>
                  <td className="is-text">{city.error ? `Failed: ${city.error}` : city.source ? WEATHER_SOURCE_LABELS[city.source] : 'Not loaded'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="disc-actions">
            <button type="button" className="disc-button" disabled={busy !== null} onClick={() => act('weather')}>
              {busy === 'weather' ? 'Loading…' : 'Load or top up weather'}
            </button>
          </div>
          {result && result.thresholds.length > 0 ? (
            <p className="disc-fine">
              Thresholds come from each city&rsquo;s own history before the holdout:{' '}
              {result.thresholds.map((row) => `${row.label} cold below ${row.coldF}°F, hot above ${row.hotF}°F`).join('; ')}.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
