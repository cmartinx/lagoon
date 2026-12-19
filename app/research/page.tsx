'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { CorrelationsTab } from '@/app/research/CorrelationsTab';
import { DiscoveryTab } from '@/app/research/DiscoveryTab';
import { DislocationsTab } from '@/app/research/DislocationsTab';
import { ArbTab } from '@/app/research/ArbTab';
import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { GROUP_LABELS, INSTRUMENTS } from '@/lib/markets/instruments';
import type { HorizonResult, StudyResult } from '@/lib/research/event-study';
import type { StoreSummary } from '@/lib/research/queries';
import { SOURCE_LABELS, STREAMS, type StreamSource } from '@/lib/streams/catalog';
import { LAYER_LABELS, layerLabel } from '@/lib/research/labels';
import { EventLogTab } from '@/app/research/EventLogTab';
import { HypothesesTab } from '@/app/research/HypothesesTab';
import { PaperTab } from '@/app/research/PaperTab';
import { PropsTab } from '@/app/research/PropsTab';

type StudyResponse = StudyResult & {
  instrument: { id: string; name: string; symbol: string };
  eventsMatched: number;
  error?: string;
};


type Summary = StoreSummary & { keys?: { fred: boolean; eia: boolean } };

const STREAM_SOURCES: StreamSource[] = ['fred', 'cftc', 'treasury', 'eia'];

// What each public source has put in the store, and what is switched off for want of a key.
function StreamCoverage({ summary }: { summary: Summary }) {
  const stored = new Map((summary.series ?? []).map((row) => [row.name, row]));
  const odds = (summary.series ?? []).filter((row) => row.name.startsWith('odds:'));
  return (
    <div className="research-card">
      <h3>Public data streams</h3>
      <p className="research-note">
        Rates, credit, liquidity, positioning and inventories, each filed under the day it was published rather than the
        day it describes. They feed the correlation and dislocation scans.
      </p>
      <table className="research-table is-compact">
        <thead>
          <tr>
            <th>Source</th>
            <th>Series held</th>
            <th>Readings</th>
            <th>Span</th>
            <th className="is-left">Status</th>
          </tr>
        </thead>
        <tbody>
          {STREAM_SOURCES.map((source) => {
            const all = STREAMS.filter((stream) => stream.source === source);
            const held = all.flatMap((stream) => stored.get(stream.id) ?? []);
            const readings = held.reduce((total, row) => total + row.days, 0);
            const from = held.map((row) => row.from).sort()[0];
            const to = held.map((row) => row.to).sort().pop();
            const status =
              source === 'eia' && !summary.keys?.eia
                ? 'Off: needs a free EIA_API_KEY'
                : held.length === 0
                  ? 'Nothing loaded yet: run the backfill'
                  : source === 'fred'
                    ? summary.keys?.fred
                      ? 'Official API (key set)'
                      : 'Public download (no key set)'
                    : 'No key needed';
            return (
              <tr key={source}>
                <td>{SOURCE_LABELS[source]}</td>
                <td>
                  {held.length} of {all.length}
                </td>
                <td>{readings.toLocaleString()}</td>
                <td>{from && to ? `${from} → ${to}` : '–'}</td>
                <td className="is-text">{status}</td>
              </tr>
            );
          })}
          <tr>
            <td>Prediction markets (Polymarket, Kalshi)</td>
            <td>{odds.length} tracked</td>
            <td>{odds.reduce((total, row) => total + row.days, 0).toLocaleString()}</td>
            <td>{odds.length > 0 ? `${odds.map((row) => row.from).sort()[0]} → ${odds.map((row) => row.to).sort().pop()}` : '–'}</td>
            <td className="is-text">{odds.length > 0 ? 'No key needed' : 'Nothing loaded yet: run the backfill'}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function pct(value: number, digits = 2): string {
  const text = (value * 100).toFixed(digits);
  // Avoid showing "-0.00%" for a move that rounds to nothing.
  const clean = Number(text) === 0 ? (0).toFixed(digits) : text;
  return `${Number(clean) >= 0 ? '+' : ''}${clean}%`;
}

function day(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function ResultTable({ title, note, rows }: { title: string; note: string; rows: HorizonResult[] }) {
  return (
    <div className="research-card">
      <h3>{title}</h3>
      <p className="research-note">{note}</p>
      <table className="research-table">
        <thead>
          <tr>
            <th>Trading days</th>
            <th>Events</th>
            <th>Mean vs usual</th>
            <th>Median</th>
            <th>Above usual</th>
            <th>t</th>
            <th>Chance of this by luck</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            // Flag only when the sample is big enough for the placebo comparison to mean something.
            const notable = row.n >= 20 && row.placeboP !== null && row.placeboP < 0.05;
            return (
              <tr key={row.horizon} className={notable ? 'is-notable' : ''}>
                <td>{row.horizon}</td>
                <td>{row.n}</td>
                <td className={row.meanAbnormal >= 0 ? 'is-up' : 'is-down'}>{row.n ? pct(row.meanAbnormal) : '–'}</td>
                <td>{row.n ? pct(row.median) : '–'}</td>
                <td>{row.n ? `${Math.round(row.hitRate * 100)}%` : '–'}</td>
                <td>{row.tStat === null ? '–' : row.tStat.toFixed(2)}</td>
                <td>{row.placeboP === null ? '–' : row.placeboP < 0.001 ? '< 0.1%' : `${(row.placeboP * 100).toFixed(1)}%`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PathChart({ path }: { path: StudyResult['path'] }) {
  if (path.length < 2) return null;
  const width = 640;
  const height = 200;
  const pad = { left: 52, right: 16, top: 14, bottom: 28 };
  const values = path.map((point) => point.mean);
  const max = Math.max(...values, 0.0005);
  const min = Math.min(...values, -0.0005);
  const span = max - min;
  const first = path[0].offset;
  const last = path[path.length - 1].offset;
  const x = (offset: number) => pad.left + ((offset - first) / (last - first)) * (width - pad.left - pad.right);
  const y = (value: number) => pad.top + ((max - value) / span) * (height - pad.top - pad.bottom);

  return (
    <div className="research-card">
      <h3>Average path around the event</h3>
      <p className="research-note">
        Cumulative move net of the instrument&apos;s usual drift, measured from the close before the event. Day 0 is the
        first close after it was known.
      </p>
      <svg viewBox={`0 0 ${width} ${height}`} className="research-chart" role="img" aria-label="Average cumulative abnormal return by day">
        <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} className="research-axis" />
        <line x1={x(0)} x2={x(0)} y1={pad.top} y2={height - pad.bottom} className="research-event-line" />
        <text x={x(0) + 5} y={pad.top + 9} className="research-chart-label">
          known
        </text>
        <polyline points={path.map((point) => `${x(point.offset).toFixed(1)},${y(point.mean).toFixed(1)}`).join(' ')} className="research-line" />
        {path.map((point) => (
          <circle key={point.offset} cx={x(point.offset)} cy={y(point.mean)} r={2.4} className="research-dot" />
        ))}
        {[max, 0, min].map((value) => (
          <text key={value} x={pad.left - 8} y={y(value) + 3} textAnchor="end" className="research-chart-label">
            {pct(value, 1)}
          </text>
        ))}
        {path
          .filter((point) => point.offset % 5 === 0)
          .map((point) => (
            <text key={point.offset} x={x(point.offset)} y={height - 8} textAnchor="middle" className="research-chart-label">
              {point.offset > 0 ? `+${point.offset}` : point.offset}
            </text>
          ))}
      </svg>
    </div>
  );
}

export default function ResearchPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [layer, setLayer] = useState('earthquakes');
  const [instrument, setInstrument] = useState('spx');
  const [minMagnitude, setMinMagnitude] = useState('6.5');
  const [near, setNear] = useState('');
  const [clusterDays, setClusterDays] = useState('5');
  const [liveOnly, setLiveOnly] = useState(false);
  const [result, setResult] = useState<StudyResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [tab, setTab] = useState<'events' | 'log' | 'hypotheses' | 'paper' | 'discovery' | 'correlations' | 'dislocations' | 'prediction' | 'props'>('events');

  useEffect(() => {
    fetch('/api/research/summary')
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('failed'))))
      .then((payload: Summary) => setSummary(payload))
      .catch(() => setSummaryError(true));
  }, []);

  const eventTypes = useMemo(() => {
    const options = (summary?.layers ?? []).map((row) => ({ id: row.layer, count: row.count }));
    for (const change of summary?.statusChanges ?? []) {
      options.push({ id: `chokepoint-${change.level}`, count: change.count });
    }
    return options;
  }, [summary]);

  const pricedSymbols = useMemo(() => new Set((summary?.symbols ?? []).map((row) => row.symbol)), [summary]);
  const totalEvents = (summary?.layers ?? []).reduce((total, row) => total + row.count, 0);
  const isEmpty = summary !== null && (totalEvents === 0 || pricedSymbols.size === 0);

  const run = useCallback(async () => {
    setRunning(true);
    const params = new URLSearchParams({ layer, instrument, clusterDays });
    if (layer === 'earthquakes' && minMagnitude) params.set('minMagnitude', minMagnitude);
    if (near) params.set('near', near);
    if (liveOnly) params.set('liveOnly', '1');
    try {
      const response = await fetch(`/api/research/event-study?${params.toString()}`);
      setResult((await response.json()) as StudyResponse);
    } catch {
      setResult(null);
    } finally {
      setRunning(false);
    }
  }, [layer, instrument, clusterDays, minMagnitude, near, liveOnly]);

  return (
    <main className="research">
      <header className="research-header">
        <div>
          <div className="research-brand">LAGOON · RESEARCH</div>
          <h1>What moves markets, and what moves first?</h1>
        </div>
        <Link href="/" className="research-back">
          ← Dashboard
        </Link>
      </header>

      <section className="research-coverage">
        <div className="research-card">
          <h3>What Lagoon remembers</h3>
          {summaryError ? (
            <p className="research-note">The research store could not be read.</p>
          ) : summary === null ? (
            <p className="research-note">Reading the store.</p>
          ) : totalEvents === 0 ? (
            <p className="research-note">No events recorded yet.</p>
          ) : (
            <table className="research-table is-compact">
              <thead>
                <tr>
                  <th>Event type</th>
                  <th>Total</th>
                  <th>Seen live</th>
                  <th>From archive</th>
                  <th>Span</th>
                </tr>
              </thead>
              <tbody>
                {summary.layers.map((row) => (
                  <tr key={row.layer}>
                    <td>{layerLabel(row.layer)}</td>
                    <td>{row.count.toLocaleString()}</td>
                    <td>{row.live.toLocaleString()}</td>
                    <td>{row.backfilled.toLocaleString()}</td>
                    <td>
                      {day(row.from)} → {day(row.to)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {summary ? (
            <p className="research-note">
              Daily prices for {pricedSymbols.size} of {INSTRUMENTS.length} instruments · {summary.ticks.toLocaleString()} live
              price readings · {(summary.statusChanges ?? []).reduce((total, row) => total + row.count, 0)} chokepoint status
              changes · {summary.newsTopics} news topics with coverage history.
            </p>
          ) : null}
        </div>

        {summary ? <StreamCoverage summary={summary} /> : null}

        {isEmpty ? (
          <div className="research-card is-callout">
            <h3>Load some history first</h3>
            <p className="research-note">
              A study needs events and prices that overlap. In a terminal, from the project folder, run:
            </p>
            <pre>npm run backfill</pre>
            <p className="research-note">
              That loads five years of magnitude 5.5+ earthquakes, daily prices, news coverage by topic, and the public
              data streams: rates and credit from FRED, futures positioning from the CFTC and Treasury cash. Everything
              Lagoon sees while it is running is recorded on top of that automatically.
            </p>
          </div>
        ) : null}
      </section>

      <nav className="research-tabs" aria-label="Research tools">
        {(
          [
            ['events', 'Event studies', 'When this happened, what did that do?'],
            ['hypotheses', 'Hypotheses', 'Write an idea down, then try to break it.'],
            ['paper', 'Paper trading', 'Follow a rule with pretend money and keep score.'],
            ['log', 'Event log', 'What Lagoon saw, and exactly when.'],
            ['discovery', 'Discovery', 'Mine odd patterns, then try to kill them.'],
            ['correlations', 'Correlations', 'What moves together, and what moves first?'],
            ['dislocations', 'Dislocations', 'Which related prices have drifted apart?'],
            ['prediction', 'Arbitrage', 'Kalshi against Polymarket, after fees and rules.'],
            ['props', 'Player props', 'Do NBA over/unders price the situation?'],
          ] as const
        ).map(([id, label, hint]) => (
          <button key={id} type="button" className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>
            <strong>{label}</strong>
            <span>{hint}</span>
          </button>
        ))}
      </nav>

      {tab === 'log' ? <EventLogTab /> : null}
      {tab === 'paper' ? <PaperTab /> : null}
      {tab === 'hypotheses' ? <HypothesesTab eventTypes={eventTypes} pricedSymbols={pricedSymbols} /> : null}
      {tab === 'discovery' ? <DiscoveryTab /> : null}
      {tab === 'correlations' ? <CorrelationsTab /> : null}
      {tab === 'dislocations' ? <DislocationsTab /> : null}
      {tab === 'prediction' ? <ArbTab /> : null}
      {tab === 'props' ? <PropsTab /> : null}

      {tab === 'events' ? (
        <>
      <section className="research-controls">
        <label>
          Event type
          <select value={layer} onChange={(event) => setLayer(event.target.value)}>
            {eventTypes.length === 0 ? <option value="earthquakes">Earthquakes</option> : null}
            {eventTypes.map((option) => (
              <option key={option.id} value={option.id}>
                {LAYER_LABELS[option.id] ?? option.id} ({option.count.toLocaleString()})
              </option>
            ))}
          </select>
        </label>

        {layer === 'earthquakes' ? (
          <label>
            Minimum magnitude
            <select value={minMagnitude} onChange={(event) => setMinMagnitude(event.target.value)}>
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
          <select value={near} onChange={(event) => setNear(event.target.value)}>
            <option value="">Anywhere</option>
            {CHOKEPOINTS.map((point) => (
              <option key={point.id} value={point.id}>
                {point.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Instrument
          <select value={instrument} onChange={(event) => setInstrument(event.target.value)}>
            {Object.entries(GROUP_LABELS).map(([group, label]) => (
              <optgroup key={group} label={label}>
                {INSTRUMENTS.filter((item) => item.group === group).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {summary && !pricedSymbols.has(item.symbol) ? ' (no prices)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <label>
          Fold events within
          <select value={clusterDays} onChange={(event) => setClusterDays(event.target.value)}>
            {['0', '2', '5', '10', '20'].map((value) => (
              <option key={value} value={value}>
                {value === '0' ? 'No folding' : `${value} days`}
              </option>
            ))}
          </select>
        </label>

        <label className="research-check">
          <input type="checkbox" checked={liveOnly} onChange={(event) => setLiveOnly(event.target.checked)} />
          Only events Lagoon saw live
        </label>

        <button type="button" onClick={run} disabled={running}>
          {running ? 'Running…' : 'Run study'}
        </button>
      </section>

      {result?.error ? <p className="research-warning">{result.error}</p> : null}

      {result && !result.error ? (
        <section className="research-results">
          <div className="research-summary">
            <strong>{result.eventsUsed}</strong> event{result.eventsUsed === 1 ? '' : 's'} studied against{' '}
            <strong>{result.instrument.name}</strong> · {result.eventsMatched} matched the filters
            {result.eventsSkipped > 0 ? ` · ${result.eventsSkipped} outside the price history` : ''} ·{' '}
            {result.baselineDays.toLocaleString()} trading days of prices
          </div>

          {result.warnings.map((warning) => (
            <p key={warning} className="research-warning">
              {warning}
            </p>
          ))}

          <ResultTable
            title="Tradable: from the first close after it was known"
            note="What was left to capture for someone acting on the news. This is the number that matters for a strategy."
            rows={result.tradable}
          />
          <ResultTable
            title="Reaction: from the close before the event"
            note="How the market moved in total, including the first jump. Useful for understanding; not capturable after the fact."
            rows={result.reaction}
          />
          <PathChart path={result.path} />

          {result.sample.length > 0 ? (
            <div className="research-card">
              <h3>Most recent events in this study</h3>
              <table className="research-table is-compact">
                <thead>
                  <tr>
                    <th>Known</th>
                    <th>Event</th>
                    <th>First close used</th>
                    <th>Next 5 days</th>
                  </tr>
                </thead>
                <tbody>
                  {result.sample.map((row) => (
                    <tr key={row.id}>
                      <td>{row.day}</td>
                      <td className="is-text">{row.title}</td>
                      <td>{row.entryDay}</td>
                      <td className={row.fiveDay !== null && row.fiveDay < 0 ? 'is-down' : 'is-up'}>
                        {row.fiveDay === null ? '–' : pct(row.fiveDay)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

        </>
      ) : null}

      <footer className="research-footer">
        <p>
          Read this as research, not as a signal to trade. &quot;Usual&quot; is the instrument&apos;s average move over the same
          number of days across the whole price history. &quot;Chance of this by luck&quot; is how often a random set of the
          same number of dates looked at least this unusual. Costs, slippage and position sizing are not modelled.
          Archived events use an estimated time of availability. Daily closes are treated as struck at 21:00 UTC.
          Correlation is not causation, and a relationship in past data is a hypothesis to test, not a rule.
        </p>
      </footer>
    </main>
  );
}
