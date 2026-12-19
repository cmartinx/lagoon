'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';

import { LAYER_LABELS } from '@/lib/research/labels';
import type { LogCoverage, LogEvent } from '@/lib/research/queries';

type LogResponse = { coverage: LogCoverage; events: LogEvent[]; error?: string };
type Revision = { seenAt: number; title: string; magnitude: number | null };

const PAGE = 100;

function stamp(time: number | null): string {
  if (!time) return '–';
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function ago(time: number | null, now: number): string {
  if (!time) return 'never';
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 90) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

function delay(ms: number): string {
  if (ms < 60_000) return '< 1 min';
  const minutes = ms / 60_000;
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  return hours < 48 ? `${hours.toFixed(1)} h` : `${Math.round(hours / 24)} days`;
}

function CoverageStrip({ days }: { days: LogCoverage['days'] }) {
  const width = 560;
  const height = 70;
  const gap = 4;
  const bar = (width - gap * (days.length - 1)) / days.length;
  return (
    <svg viewBox={`0 0 ${width} ${height + 16}`} className="research-coverage-strip" role="img" aria-label="Hours watched per day">
      {days.map((row, index) => {
        const h = (row.hours / 24) * height;
        const x = index * (bar + gap);
        return (
          <g key={row.day}>
            <rect x={x} y={0} width={bar} height={height} className="research-strip-bg" />
            <rect x={x} y={height - h} width={bar} height={h} className={row.hours >= 23 ? 'research-strip-full' : 'research-strip-part'}>
              <title>
                {row.day}: watched in {row.hours} of 24 hours · {row.added} new · {row.revised} revised
              </title>
            </rect>
            {index % 2 === days.length % 2 ? null : (
              <text x={x + bar / 2} y={height + 12} textAnchor="middle" className="research-chart-label">
                {row.day.slice(5)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function EventLogTab() {
  const [data, setData] = useState<LogResponse | null>(null);
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [layer, setLayer] = useState('');
  const [query, setQuery] = useState('');
  const [liveOnly, setLiveOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<Record<string, Revision[]>>({});
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(
    async (offset = 0) => {
      setLoading(true);
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (layer) params.set('layer', layer);
      if (query.trim()) params.set('q', query.trim());
      if (liveOnly) params.set('liveOnly', '1');
      if (offset) params.set('offset', String(offset));
      try {
        const response = await fetch(`/api/research/event-log?${params.toString()}`);
        const payload = (await response.json()) as LogResponse;
        setData(payload);
        if (!payload.error) {
          setEvents((current) => (offset ? [...current, ...payload.events] : payload.events));
          setMore(payload.events.length === PAGE);
        }
        setNow(Date.now());
      } catch {
        setData({ error: 'The event log could not be read.' } as LogResponse);
      } finally {
        setLoading(false);
      }
    },
    [layer, query, liveOnly],
  );

  useEffect(() => {
    void load();
    // Load once on open; filters apply when "Show" is pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = async (row: LogEvent) => {
    if (open === row.id) return setOpen(null);
    setOpen(row.id);
    if (row.revisions > 0 && !revisions[row.id]) {
      const response = await fetch(`/api/research/event-log?revisions=${encodeURIComponent(row.id)}`);
      const payload = (await response.json()) as { revisions?: Revision[] };
      setRevisions((current) => ({ ...current, [row.id]: payload.revisions ?? [] }));
    }
  };

  const coverage = data?.coverage;
  const watching = coverage?.lastPass ? now - coverage.lastPass < 15 * 60_000 : false;

  return (
    <>
      <section className="research-coverage">
        <div className="research-card">
          <h3>Point-in-time log</h3>
          {coverage ? (
            <>
              <p className="research-note">
                {coverage.loggingSince ? (
                  <>
                    Logging live since <strong>{stamp(coverage.loggingSince)}</strong>. Every event is stamped with the moment
                    Lagoon first saw it, and that stamp never changes. Later edits by the source (a revised magnitude, a
                    new headline) are kept as revisions with their own time, so a backtest can use what was known then.
                  </>
                ) : (
                  <>
                    Nothing logged yet. The log fills while Lagoon is running: the recorder checks sources every 5 minutes.
                  </>
                )}
              </p>
              <div className="research-log-stats">
                <span className={watching ? 'is-on' : 'is-off'}>{watching ? '● Recording' : '○ Not recording now'}</span>
                <span>Last pass {ago(coverage.lastPass, now)}</span>
                <span>{coverage.passes.toLocaleString()} passes</span>
                <span>{coverage.revisionsTotal.toLocaleString()} revisions caught</span>
              </div>
            </>
          ) : (
            <p className="research-note">{data?.error ?? 'Reading the log.'}</p>
          )}
        </div>
        <div className="research-card">
          <h3>Hours watched, last 14 days (UTC)</h3>
          {coverage ? <CoverageStrip days={coverage.days} /> : null}
          <p className="research-note">
            Gaps are times Lagoon was not running. Events from a gap are either missed or logged late, so studies that span
            gaps understate how early the news was available.
          </p>
        </div>
      </section>

      {coverage && coverage.sources.length > 0 ? (
        <div className="research-card research-log-sources">
          <table className="research-table is-compact">
            <thead>
              <tr>
                <th>Source</th>
                <th>Passes</th>
                <th>Last pass</th>
                <th>New events</th>
                <th>Revisions</th>
              </tr>
            </thead>
            <tbody>
              {coverage.sources.map((row) => (
                <tr key={row.source}>
                  <td>{row.source}</td>
                  <td>{row.passes.toLocaleString()}</td>
                  <td>{ago(row.lastPass, now)}</td>
                  <td>{row.added.toLocaleString()}</td>
                  <td>{row.revised.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <section className="research-controls">
        <label>
          Event type
          <select value={layer} onChange={(event) => setLayer(event.target.value)}>
            <option value="">All</option>
            {Object.entries(LAYER_LABELS)
              .filter(([id]) => !id.startsWith('chokepoint-'))
              .map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        <label>
          Contains
          <input className="research-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. Hormuz" />
        </label>
        <label className="research-check">
          <input type="checkbox" checked={liveOnly} onChange={(event) => setLiveOnly(event.target.checked)} />
          Only events seen live
        </label>
        <button type="button" onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading…' : 'Show'}
        </button>
      </section>

      <section className="research-results">
        {events.length === 0 && !loading ? (
          <p className="research-note">No events match. {liveOnly ? 'Untick “Only events seen live” to include the archive.' : ''}</p>
        ) : (
          <div className="research-card">
            <table className="research-table is-compact">
              <thead>
                <tr>
                  <th>First seen</th>
                  <th className="is-left">Event</th>
                  <th>Type</th>
                  <th>Mag</th>
                  <th>Seen after it happened</th>
                  <th>Revisions</th>
                </tr>
              </thead>
              <tbody>
                {events.map((row) => (
                  <Fragment key={row.id}>
                    <tr className="is-clickable" onClick={() => void toggle(row)}>
                      <td className="research-mono">
                        {stamp(row.firstSeen)}
                        {row.backfilled ? <div className="research-caution">archive · estimated</div> : null}
                      </td>
                      <td className="is-text">{row.title}</td>
                      <td>{LAYER_LABELS[row.layer] ?? row.layer}</td>
                      <td>{row.magnitude === null ? '–' : row.magnitude.toFixed(1)}</td>
                      <td>{row.backfilled ? '–' : delay(Math.max(0, row.firstSeen - row.eventTime))}</td>
                      <td className={row.revisions > 0 ? 'is-warn' : ''}>{row.revisions}</td>
                    </tr>
                    {open === row.id ? (
                      <tr className="research-log-detail">
                        <td colSpan={6}>
                          <div>
                            Happened {stamp(row.eventTime)} (source time) · first seen {stamp(row.firstSeen)} · last seen{' '}
                            {stamp(row.lastSeen)} · source {row.source}
                          </div>
                          {(revisions[row.id] ?? []).map((revision) => (
                            <div key={revision.seenAt} className="research-dim">
                              {stamp(revision.seenAt)} → {revision.magnitude === null ? '' : `M${revision.magnitude.toFixed(1)} · `}
                              {revision.title}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {more ? (
              <button type="button" className="research-more" disabled={loading} onClick={() => void load(events.length)}>
                {loading ? 'Loading…' : 'Older events'}
              </button>
            ) : null}
          </div>
        )}
      </section>
    </>
  );
}
