'use client';

import { useCallback, useEffect, useState } from 'react';

import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { GROUP_LABELS, INSTRUMENTS } from '@/lib/markets/instruments';
import type { HypothesisSpec, HypothesisTest, Period, PeriodResult } from '@/lib/research/hypothesis';
import type { Hypothesis, HypothesisStatus } from '@/lib/research/hypothesis-store';
import { LAYER_LABELS } from '@/lib/research/labels';

const STATUS_LABELS: Record<HypothesisStatus, string> = {
  untested: 'Untested',
  testing: 'Testing',
  promising: 'Promising',
  rejected: 'Rejected',
  paper: 'Paper trading',
  retired: 'Retired',
};

const VERDICT_LABELS: Record<HypothesisTest['verdict'], string> = {
  untested: 'Not tested',
  'too-few': 'Too few events to judge',
  fails: 'Fails out of sample',
  inconclusive: 'Inconclusive',
  holds: 'Holds out of sample',
};

const PERIODS: Array<[Period, string, string]> = [
  ['inSample', 'In-sample', 'before the split; where the idea likely came from'],
  ['outOfSample', 'Out-of-sample', 'split date until the idea was written'],
  ['forward', 'Forward', 'after the idea was written; cannot have shaped it'],
];

function pct(value: number | null, digits = 2): string {
  if (value === null) return '–';
  const text = (value * 100).toFixed(digits);
  const clean = Number(text) === 0 ? (0).toFixed(digits) : text;
  return `${Number(clean) >= 0 ? '+' : ''}${clean}%`;
}

function yearsAgo(years: number): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

function describe(spec: HypothesisSpec): string {
  const instrument = INSTRUMENTS.find((item) => item.id === spec.instrument)?.name ?? spec.instrument;
  const event = LAYER_LABELS[spec.layer] ?? spec.layer;
  const parts = [
    `Trigger: ${event}${spec.minMagnitude ? ` (M${spec.minMagnitude}+)` : ''}${
      spec.near ? ` near ${CHOKEPOINTS.find((point) => point.id === spec.near)?.name ?? spec.near}` : ''
    }, ${spec.liveOnly ? 'seen live only' : 'from first sighting'}.`,
    `Trade: ${spec.direction} ${instrument} at the next close, hold ${spec.horizonDays} trading day${spec.horizonDays === 1 ? '' : 's'}.`,
    `${spec.costBps} bp round trip · events within ${spec.clusterDays} days folded · held out from ${spec.splitDate}.`,
  ];
  return parts.join(' ');
}

interface Draft {
  title: string;
  rationale: string;
  parentId: string | null;
  spec: HypothesisSpec;
}

function blankDraft(layer: string): Draft {
  return {
    title: '',
    rationale: '',
    parentId: null,
    spec: {
      layer,
      minMagnitude: layer === 'earthquakes' ? 6.5 : undefined,
      instrument: 'spx',
      direction: 'short',
      horizonDays: 5,
      costBps: 10,
      clusterDays: 5,
      splitDate: yearsAgo(2),
      liveOnly: false,
    },
  };
}

function PeriodTable({ test }: { test: HypothesisTest }) {
  return (
    <table className="research-table is-compact">
      <thead>
        <tr>
          <th className="is-left">Period</th>
          <th>Trades</th>
          <th>Mean after costs</th>
          <th>Before costs</th>
          <th>Median</th>
          <th>Winners</th>
          <th>Random entry</th>
          <th>Chance by luck</th>
          <th>Worst</th>
        </tr>
      </thead>
      <tbody>
        {PERIODS.map(([key, label, hint]) => {
          const row: PeriodResult = test.periods[key];
          const thin = row.n > 0 && row.n < 20;
          return (
            <tr key={key}>
              <td className="is-text">
                {label}
                <div className="research-dim">{hint}</div>
              </td>
              <td className={thin ? 'is-warn' : ''}>{row.n}</td>
              <td className={row.n && Math.abs(row.meanNet) >= 0.00005 ? (row.meanNet > 0 ? 'is-up' : 'is-down') : ''}>{row.n ? pct(row.meanNet) : '–'}</td>
              <td>{row.n ? pct(row.meanGross) : '–'}</td>
              <td>{row.n ? pct(row.medianNet) : '–'}</td>
              <td>{row.n ? `${Math.round(row.hitRate * 100)}%` : '–'}</td>
              <td>{pct(row.randomEntryNet)}</td>
              <td>{row.placeboP === null || !row.n ? '–' : row.placeboP < 0.001 ? '< 0.1%' : `${(row.placeboP * 100).toFixed(1)}%`}</td>
              <td>{pct(row.worst)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function HypothesisCard({
  hypothesis,
  onChange,
  onNewVersion,
}: {
  hypothesis: Hypothesis;
  onChange: (next: Hypothesis) => void;
  onNewVersion: (from: Hypothesis) => void;
}) {
  const [running, setRunning] = useState(false);
  const [notes, setNotes] = useState(hypothesis.notes);
  const [showTrades, setShowTrades] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const test = hypothesis.lastTest;

  const patch = async (body: Record<string, unknown>) => {
    const response = await fetch(`/api/research/hypotheses/${hypothesis.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as { hypothesis?: Hypothesis };
    if (payload.hypothesis) onChange(payload.hypothesis);
  };

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const response = await fetch(`/api/research/hypotheses/${hypothesis.id}`, { method: 'POST' });
      const payload = (await response.json()) as { hypothesis?: Hypothesis; error?: string };
      if (payload.hypothesis) onChange(payload.hypothesis);
      else setError(payload.error ?? 'The test could not be run.');
    } catch {
      setError('The test could not be run.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <article className="research-card research-hypothesis">
      <header>
        <div>
          <div className="research-hyp-meta">
            v{hypothesis.version} · written {new Date(hypothesis.createdAt).toLocaleDateString()} · {hypothesis.runs} test
            {hypothesis.runs === 1 ? '' : 's'}
            {hypothesis.familyRuns > hypothesis.runs ? ` (${hypothesis.familyRuns} across all versions)` : ''}
          </div>
          <h3>{hypothesis.title}</h3>
        </div>
        <select
          className="research-status"
          value={hypothesis.status}
          onChange={(event) => void patch({ status: event.target.value })}
          aria-label="Status"
        >
          {Object.entries(STATUS_LABELS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </header>

      <p className="research-hyp-rule">{describe(hypothesis.spec)}</p>
      {hypothesis.rationale ? <p className="research-note">Why: {hypothesis.rationale}</p> : null}

      {test ? (
        <>
          <div className={`research-verdict is-${test.verdict}`}>
            <strong>{VERDICT_LABELS[test.verdict]}</strong> · {test.verdictReason}
            <span className="research-dim"> Tested {new Date(test.ranAt).toLocaleString()}.</span>
          </div>
          <PeriodTable test={test} />
          {test.flags.map((flag) => (
            <p key={flag} className="research-warning">
              {flag}
            </p>
          ))}
          {test.trades.length > 0 ? (
            <button type="button" className="research-link" onClick={() => setShowTrades((value) => !value)}>
              {showTrades ? 'Hide trades' : `Show the ${test.trades.length} most recent trades`}
            </button>
          ) : null}
          {showTrades ? (
            <table className="research-table is-compact">
              <thead>
                <tr>
                  <th>Known</th>
                  <th className="is-left">Event</th>
                  <th>Period</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>After costs</th>
                </tr>
              </thead>
              <tbody>
                {test.trades.map((trade) => (
                  <tr key={trade.eventId}>
                    <td className="research-mono">
                      {trade.knownDay}
                      {trade.backfilled ? <div className="research-caution">estimated</div> : null}
                    </td>
                    <td className="is-text">{trade.title}</td>
                    <td>{PERIODS.find(([key]) => key === trade.period)?.[1]}</td>
                    <td>{trade.entryDay}</td>
                    <td>{trade.exitDay ?? 'open'}</td>
                    <td className={trade.net === null ? '' : trade.net >= 0 ? 'is-up' : 'is-down'}>{pct(trade.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </>
      ) : (
        <p className="research-note">Not tested yet.</p>
      )}

      {error ? <p className="research-warning">{error}</p> : null}

      <textarea
        className="research-textarea"
        value={notes}
        placeholder="Notes: what you expected, what surprised you, what would change your mind."
        onChange={(event) => setNotes(event.target.value)}
        onBlur={() => (notes !== hypothesis.notes ? void patch({ notes }) : undefined)}
        rows={2}
      />

      <footer className="research-hyp-actions">
        <button type="button" onClick={() => void run()} disabled={running}>
          {running ? 'Testing…' : test ? 'Test again' : 'Run test'}
        </button>
        <button type="button" className="is-quiet" onClick={() => onNewVersion(hypothesis)}>
          Change the rule (new version)
        </button>
      </footer>
    </article>
  );
}

export function HypothesesTab({
  eventTypes,
  pricedSymbols,
}: {
  eventTypes: Array<{ id: string; count: number }>;
  pricedSymbols: Set<string>;
}) {
  const [list, setList] = useState<Hypothesis[] | null>(null);
  const [listError, setListError] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/research/hypotheses')
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('failed'))))
      .then((payload: { hypotheses: Hypothesis[] }) => setList(payload.hypotheses))
      .catch(() => setListError(true));
  }, []);

  const replace = useCallback((next: Hypothesis) => {
    setList((current) => (current ?? []).map((item) => (item.id === next.id ? next : item)));
  }, []);

  const setSpec = (patch: Partial<HypothesisSpec>) =>
    setDraft((current) => (current ? { ...current, spec: { ...current.spec, ...patch } } : current));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setFormError(null);
    try {
      const response = await fetch('/api/research/hypotheses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const payload = (await response.json()) as { hypothesis?: Hypothesis; error?: string };
      if (!payload.hypothesis) {
        setFormError(payload.error ?? 'Could not save.');
        return;
      }
      setList((current) => [payload.hypothesis!, ...(current ?? [])]);
      setDraft(null);
    } catch {
      setFormError('Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const types = eventTypes.length > 0 ? eventTypes : [{ id: 'earthquakes', count: 0 }];

  return (
    <>
      <section className="research-controls">
        <p className="research-note is-inline">
          Write an idea down before testing it. The rule is frozen once saved: changing it makes a new version, and every
          test is counted, so it stays visible how many tries a result took. Results are judged on held-out data only,
          after trading costs, and flagged when they rest on few events.
        </p>
        {draft ? null : (
          <button type="button" onClick={() => setDraft(blankDraft(types[0].id))}>
            New hypothesis
          </button>
        )}
      </section>

      {draft ? (
        <section className="research-card research-hyp-form">
          <h3>{draft.parentId ? 'New version' : 'New hypothesis'}</h3>
          <label className="is-wide">
            The idea, in one line
            <input
              className="research-input"
              value={draft.title}
              maxLength={200}
              placeholder="e.g. Red Sea disruption lifts tanker rates for a week"
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
          </label>
          <label className="is-wide">
            Why it should work (the mechanism)
            <textarea
              className="research-textarea"
              rows={2}
              value={draft.rationale}
              onChange={(event) => setDraft({ ...draft, rationale: event.target.value })}
            />
          </label>
          <div className="research-hyp-grid">
            <label>
              When
              <select
                value={draft.spec.layer}
                onChange={(event) =>
                  setSpec({ layer: event.target.value, minMagnitude: event.target.value === 'earthquakes' ? 6.5 : undefined })
                }
              >
                {types.map((option) => (
                  <option key={option.id} value={option.id}>
                    {LAYER_LABELS[option.id] ?? option.id} ({option.count.toLocaleString()})
                  </option>
                ))}
              </select>
            </label>
            {draft.spec.layer === 'earthquakes' ? (
              <label>
                Magnitude at least
                <select value={String(draft.spec.minMagnitude ?? '')} onChange={(event) => setSpec({ minMagnitude: Number(event.target.value) })}>
                  {['5.5', '6', '6.5', '7', '7.5'].map((value) => (
                    <option key={value} value={value}>
                      M{value}+
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              Near
              <select value={draft.spec.near ?? ''} onChange={(event) => setSpec({ near: event.target.value || undefined })}>
                <option value="">Anywhere</option>
                {CHOKEPOINTS.map((point) => (
                  <option key={point.id} value={point.id}>
                    {point.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Go
              <select value={draft.spec.direction} onChange={(event) => setSpec({ direction: event.target.value as 'long' | 'short' })}>
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </label>
            <label>
              Instrument
              <select value={draft.spec.instrument} onChange={(event) => setSpec({ instrument: event.target.value })}>
                {Object.entries(GROUP_LABELS).map(([group, label]) => (
                  <optgroup key={group} label={label}>
                    {INSTRUMENTS.filter((item) => item.group === group).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {pricedSymbols.size > 0 && !pricedSymbols.has(item.symbol) ? ' (no prices)' : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label>
              Hold (trading days)
              <select value={String(draft.spec.horizonDays)} onChange={(event) => setSpec({ horizonDays: Number(event.target.value) })}>
                {[1, 2, 3, 5, 10, 20].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Round-trip cost (bp)
              <select value={String(draft.spec.costBps)} onChange={(event) => setSpec({ costBps: Number(event.target.value) })}>
                {[0, 5, 10, 20, 40, 80].map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? '0 (unrealistic)' : value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Fold events within
              <select value={String(draft.spec.clusterDays)} onChange={(event) => setSpec({ clusterDays: Number(event.target.value) })}>
                {[0, 2, 5, 10, 20].map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? 'No folding' : `${value} days`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Out-of-sample from
              <input
                type="date"
                className="research-input"
                value={draft.spec.splitDate}
                max={new Date().toISOString().slice(0, 10)}
                onChange={(event) => setSpec({ splitDate: event.target.value })}
              />
            </label>
            <label className="research-check">
              <input type="checkbox" checked={draft.spec.liveOnly} onChange={(event) => setSpec({ liveOnly: event.target.checked })} />
              Only events Lagoon saw live
            </label>
          </div>
          <p className="research-note">
            Pick the split before looking at results. Events before it are in-sample; events from it until today are
            held out; events after you save are forward tests.
          </p>
          {formError ? <p className="research-warning">{formError}</p> : null}
          <div className="research-hyp-actions">
            <button type="button" onClick={() => void save()} disabled={saving || !draft.title.trim()}>
              {saving ? 'Saving…' : 'Save and freeze the rule'}
            </button>
            <button type="button" className="is-quiet" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      <section className="research-results">
        {listError ? <p className="research-warning">Hypotheses could not be read.</p> : null}
        {list && list.length === 0 && !draft ? <p className="research-note">No hypotheses yet.</p> : null}
        {(list ?? []).map((hypothesis) => (
          <HypothesisCard
            key={hypothesis.id}
            hypothesis={hypothesis}
            onChange={replace}
            onNewVersion={(from) => {
              setDraft({ title: from.title, rationale: from.rationale, parentId: from.id, spec: { ...from.spec } });
              document.querySelector('.research')?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ))}
      </section>
    </>
  );
}
