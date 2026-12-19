'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { OddsChart, type ChartMarker } from '@/components/contracts/OddsChart';
import { MiniLine, SampleTag, ScoreMeter, TIER_BLURB, TIER_LABEL, Why, ago, money, pct, until } from '@/components/contracts/parts';
import { cameraSnapshotUrl } from '@/lib/cameras/browse';
import type { ContractIntel } from '@/lib/contracts/intel';
import type { Tier } from '@/lib/contracts/score';
import { severityHex } from '@/lib/geo/severity';

type IntelResponse = ContractIntel & { error?: string };
type Kind = 'all' | 'event' | 'news';

const TIERS: Tier[] = ['criterion', 'driver', 'context'];

const LAYER_NAME: Record<string, string> = {
  earthquakes: 'Earthquake',
  conflicts: 'Conflict',
  'gdelt-conflict': 'Conflict report',
  'gdelt-unrest': 'Unrest report',
  'gdelt-disaster': 'Disaster report',
  'gdelt-breaking': 'Breaking report',
  volcanoes: 'Volcano alert',
  'gdacs-disasters': 'Disaster alert',
  'weather-alerts': 'Weather alert',
  outbreaks: 'Outbreak',
  'internet-outages': 'Internet outage',
  'chokepoint-news': 'Chokepoint news pressure',
  'chokepoint-status': 'Chokepoint status',
  fires: 'Fire',
  jamming: 'GPS interference',
  radiation: 'Radiation',
  faa: 'Airport disruption',
};

const SERIES_KIND: Record<string, string> = {
  settles: 'Settlement price',
  input: 'Input',
  coverage: 'News coverage',
  social: 'Social',
  'moves-with': 'Moves with it',
};

interface Row {
  key: string;
  kind: 'event' | 'news';
  tier: Tier;
  score: number;
  title: string;
  label: string;
  time: number;
  url?: string;
  sample?: boolean;
  magnitude?: number | null;
  reasons: ContractIntel['events'][number]['reasons'];
}

// Kalshi's titles arrive as "event — question — outcome". The question is the headline; the outcome
// (the strike or the named side) goes beneath it.
function splitTitle(title: string, group?: string): { headline: string; outcome: string | null } {
  const parts = title.split(' — ').map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return { headline: title, outcome: null };
  const questions = parts.filter((part) => part.endsWith('?') && part !== group);
  const headline = questions.sort((a, b) => b.length - a.length)[0] ?? parts[0];
  const outcome = parts.filter((part) => part !== headline && part !== group && !headline.includes(part)).pop() ?? null;
  return { headline, outcome };
}

// The venue's rules with the resolution test picked out, so the reader can see what the linker read.
function Rules({ rules, criterion }: { rules: string; criterion: string }) {
  const [open, setOpen] = useState(false);
  if (!rules) return <p className="cx-muted">The venue published no rules text for this contract.</p>;
  const rest = criterion ? rules.replace(/\s+/g, ' ').replace(criterion, '').trim() : rules;
  return (
    <div className="cx-rules">
      {criterion ? <blockquote>{criterion}</blockquote> : null}
      {rest ? (
        <>
          <button type="button" className="cx-link" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? 'Hide the rest of the rules' : 'Read the rest of the rules'}
          </button>
          {open ? <p className="cx-rules-rest">{rest}</p> : null}
        </>
      ) : null}
    </div>
  );
}

export default function ContractPage() {
  const params = useParams<{ venue: string; id: string }>();
  const [data, setData] = useState<IntelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/contracts/${encodeURIComponent(params.venue)}/${encodeURIComponent(params.id)}`);
      setData((await response.json()) as IntelResponse);
    } catch {
      setData({ error: 'The contract could not be loaded.' } as IntelResponse);
    } finally {
      setLoading(false);
    }
  }, [params.venue, params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo<Row[]>(() => {
    if (!data || data.error) return [];
    return [
      ...data.events.map((entry) => ({
        key: entry.item.id,
        kind: 'event' as const,
        tier: entry.tier,
        score: entry.score,
        title: entry.item.title,
        label: LAYER_NAME[entry.item.layer] ?? entry.item.layer,
        time: entry.item.time,
        url: entry.item.url,
        sample: entry.item.sample,
        magnitude: entry.item.layer === 'earthquakes' ? entry.item.magnitude : null,
        reasons: entry.reasons,
      })),
      ...data.headlines.map((entry) => ({
        key: entry.item.id,
        kind: 'news' as const,
        tier: entry.tier,
        score: entry.score,
        title: entry.item.title,
        label: entry.item.source,
        time: entry.item.time,
        url: entry.item.url,
        reasons: entry.reasons,
      })),
    ].sort((a, b) => b.score - a.score);
  }, [data]);

  const markers = useMemo<ChartMarker[]>(
    () => rows.filter((row) => row.time > 0).map((row) => ({ id: row.key, time: row.time, tier: row.tier, label: `${row.label}: ${row.title}` })),
    [rows],
  );

  if (!data) {
    return (
      <main className="cx-page">
        <div className="cx-loading">
          <span />
          Reading the contract, its rules and every input that could bear on it…
        </div>
      </main>
    );
  }

  if (data.error) {
    return (
      <main className="cx-page">
        <nav className="cx-nav">
          <Link href="/contracts">← All contracts</Link>
        </nav>
        <p className="research-warning">{data.error}</p>
      </main>
    );
  }

  const { contract, profile } = data;
  const { market } = contract;
  const { headline, outcome } = splitTitle(market.title, contract.group);
  const shown = rows.filter((row) => kind === 'all' || row.kind === kind);
  const counts = { event: data.events.length, news: data.headlines.length };
  const onTest = rows.filter((row) => row.tier === 'criterion').length;

  return (
    <main className="cx-page">
      <nav className="cx-nav">
        <div>
          <span className="cx-brand">LAGOON / CONTRACT INTELLIGENCE</span>
          <Link href="/contracts">All contracts</Link>
          <Link href="/research">Research</Link>
          <Link href="/">Dashboard</Link>
        </div>
        <span className="cx-readonly" title="Lagoon reads public market data. It has no way to place an order.">
          READ-ONLY · NO ORDERS
        </span>
      </nav>

      <header className="cx-hero">
        <div className="cx-hero-main">
          <div className="cx-hero-tags">
            <span className={`cx-venue is-${market.venue}`}>{data.venueName}</span>
            {contract.group && contract.group !== headline ? <span className="cx-group">{contract.group}</span> : null}
          </div>
          <h1>{headline}</h1>
          {outcome ? <p className="cx-outcome">YES means: {outcome}</p> : null}
          <div className="cx-hero-meta">
            <span>{until(market.closesAt)}</span>
            {market.closesAt ? <span>{new Date(market.closesAt).toISOString().slice(0, 10)}</span> : null}
            <span>{money(market.volume24h)} traded in 24h</span>
            <span className="cx-mono">{market.id}</span>
            {market.url ? (
              <a href={market.url} target="_blank" rel="noopener noreferrer">
                Open on {data.venueName} ↗
              </a>
            ) : null}
          </div>
        </div>
        <div className="cx-hero-price">
          <div className="cx-price-big">
            {pct(data.probability, 1)}
            <small>YES</small>
          </div>
          <div className="cx-price-bar" aria-hidden="true">
            <span style={{ width: `${(data.probability ?? 0) * 100}%` }} />
          </div>
          <dl>
            <div>
              <dt>Bid</dt>
              <dd>{pct(market.yesBid, 1)}</dd>
            </div>
            <div>
              <dt>Ask</dt>
              <dd>{pct(market.yesAsk, 1)}</dd>
            </div>
            <div>
              <dt>Last</dt>
              <dd>{pct(market.last, 1)}</dd>
            </div>
          </dl>
        </div>
      </header>

      <section className="cx-panel">
        <div className="cx-panel-head">
          <h2>YES price, with what Lagoon saw</h2>
          <span className="cx-muted">
            {data.history.points.length > 0 ? `${data.history.points.length} finished days from ${data.venueName}` : 'No history'} · pins are linked
            events and headlines
          </span>
        </div>
        <OddsChart points={data.history.points} now={data.fetchedAt} live={data.probability} markers={markers} activeId={active} onActive={setActive} note={data.history.note} />
        {data.history.note && data.history.points.length > 0 ? <p className="cx-muted">{data.history.note}</p> : null}
      </section>

      <div className="cx-columns">
        <section className="cx-panel cx-evidence">
          <div className="cx-panel-head">
            <h2>Linked to this contract</h2>
            <div className="cx-tabs" role="tablist">
              {(['all', 'event', 'news'] as Kind[]).map((value) => (
                <button key={value} type="button" role="tab" aria-selected={kind === value} className={kind === value ? 'is-active' : ''} onClick={() => setKind(value)}>
                  {value === 'all' ? `All ${rows.length}` : value === 'event' ? `Events ${counts.event}` : `News ${counts.news}`}
                </button>
              ))}
            </div>
          </div>

          <p className="cx-muted">
            Looked at {data.considered.events.toLocaleString()} events and {data.considered.headlines.toLocaleString()} headlines. {rows.length} passed, {onTest} of them on the
            resolution test itself. Ranked by how directly each bears on what resolves the contract, not by shared words.
          </p>

          {shown.length === 0 ? (
            <p className="cx-empty">
              Nothing Lagoon holds right now bears on this contract{kind === 'all' ? '' : ' in this view'}. That is a statement about Lagoon&apos;s inputs, not about the world.
            </p>
          ) : null}

          {TIERS.map((tier) => {
            const group = shown.filter((row) => row.tier === tier);
            if (group.length === 0) return null;
            return (
              <div key={tier} className={`cx-tier is-${tier}`}>
                <div className="cx-tier-head">
                  <h3>{TIER_LABEL[tier]}</h3>
                  <span>{TIER_BLURB[tier]}</span>
                </div>
                <ol>
                  {group.map((row, index) => (
                    <li
                      key={row.key}
                      id={`cx-item-${row.key}`}
                      className={`cx-item${active === row.key ? ' is-active' : ''}`}
                      style={{ animationDelay: `${Math.min(index, 12) * 35}ms` }}
                      onMouseEnter={() => setActive(row.key)}
                      onMouseLeave={() => setActive(null)}
                    >
                      <ScoreMeter score={row.score} tier={row.tier} />
                      <div className="cx-item-body">
                        <div className="cx-item-top">
                          <span className={`cx-kind is-${row.kind}`}>{row.label}</span>
                          {typeof row.magnitude === 'number' ? (
                            <span className="cx-mag" style={{ color: severityHex((row.magnitude - 2.5) / 4.5), borderColor: severityHex((row.magnitude - 2.5) / 4.5) }}>
                              M{row.magnitude.toFixed(1)}
                            </span>
                          ) : null}
                          {row.sample ? <SampleTag /> : null}
                          <time>{row.time > 0 ? `${new Date(row.time).toISOString().slice(0, 10)} · ${ago(row.time, data.fetchedAt)}` : 'undated'}</time>
                        </div>
                        <p className="cx-item-title">
                          {row.url ? (
                            <a href={row.url} target="_blank" rel="noopener noreferrer">
                              {row.title}
                            </a>
                          ) : (
                            row.title
                          )}
                        </p>
                        <Why reasons={row.reasons} />
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </section>

        <aside className="cx-side">
          <section className="cx-panel">
            <div className="cx-panel-head">
              <h2>What resolves it</h2>
            </div>
            <p className="cx-reading">
              Lagoon reads this as <strong>{profile.reading}</strong>.
            </p>
            <div className="cx-chips">
              {profile.concepts.map((concept) => (
                <span key={concept.id} className="cx-chip is-concept" title={`Matched “${concept.matched}” in the ${concept.where}`}>
                  {concept.label}
                </span>
              ))}
              {profile.places.map((place) => (
                <span key={place.id} className="cx-chip" title={`Matched “${place.matched}” in the ${place.where}`}>
                  {place.name}
                </span>
              ))}
              {profile.actors.map((actor) => (
                <span key={actor} className="cx-chip is-actor">
                  {actor}
                </span>
              ))}
            </div>
            <Rules rules={contract.rules} criterion={profile.criterion} />
            {contract.settlementSources.length > 0 ? (
              <p className="cx-muted">Settles on: {contract.settlementSources.slice(0, 6).join(', ')}</p>
            ) : null}
            <p className="cx-muted">The rules are the venue&apos;s, quoted as published. Lagoon&apos;s reading of them is automatic and can be wrong; read them before relying on any link.</p>
          </section>

          {data.twins.length > 0 ? (
            <section className="cx-panel">
              <div className="cx-panel-head">
                <h2>Same question elsewhere</h2>
              </div>
              {data.twins.map((twin) => {
                const other = twin.market.yesBid !== null && twin.market.yesAsk !== null ? (twin.market.yesBid + twin.market.yesAsk) / 2 : twin.market.last;
                const gap = other !== null && data.probability !== null ? (other - data.probability) * 100 : null;
                return (
                  <Link key={`${twin.market.venue}:${twin.market.id}`} className="cx-twin" href={`/contracts/${twin.market.venue}/${encodeURIComponent(twin.market.id)}`}>
                    <span className={`cx-venue is-${twin.market.venue}`}>{twin.market.venue === 'kalshi' ? 'Kalshi' : 'Polymarket'}</span>
                    <strong>{pct(other, 1)}</strong>
                    {gap !== null ? <em>{`${gap >= 0 ? '+' : ''}${gap.toFixed(1)} pts vs here`}</em> : null}
                    <p>{twin.market.title}</p>
                    <small>
                      {twin.checked ? '' : `Wording match ${Math.round(twin.similarity * 100)}%. `}
                      {twin.cautions[0]}
                    </small>
                  </Link>
                );
              })}
            </section>
          ) : null}

          <section className="cx-panel">
            <div className="cx-panel-head">
              <h2>Series to watch</h2>
            </div>
            {data.series.length === 0 ? <p className="cx-muted">None of Lagoon&apos;s daily series bears on this contract.</p> : null}
            {data.series.map((series) => {
              const last = series.points[series.points.length - 1];
              const first = series.points[0];
              const change = last && first && first.value !== 0 ? (last.value / first.value - 1) * 100 : null;
              return (
                <div key={series.id} className={`cx-series is-${series.tier}`}>
                  <div className="cx-series-top">
                    <strong>{series.label}</strong>
                    <span className="cx-series-kind">{SERIES_KIND[series.kind]}</span>
                  </div>
                  {series.missing ? (
                    <p className="cx-series-missing">{series.missing}</p>
                  ) : (
                    <div className="cx-series-line">
                      <MiniLine points={series.points} />
                      <span className="cx-mono">
                        {last.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        {change !== null && series.kind !== 'coverage' ? <em className={change >= 0 ? 'is-up' : 'is-down'}>{`${change >= 0 ? '+' : ''}${change.toFixed(1)}%`}</em> : null}
                      </span>
                    </div>
                  )}
                  <p className="cx-series-why">{series.reasons[0]?.text}</p>
                </div>
              );
            })}
          </section>

          <section className="cx-panel">
            <div className="cx-panel-head">
              <h2>Cameras near the place</h2>
            </div>
            {data.cameras.length === 0 ? (
              <p className="cx-muted">
                {profile.places.some((place) => place.precision !== 'country')
                  ? `No camera in Lagoon's catalogue is close enough to ${profile.places.filter((place) => place.precision !== 'country').map((place) => place.name).join(' or ')} (${data.considered.cameras.toLocaleString()} checked).`
                  : 'This contract names no specific place (a city, strait or region), so no camera would tell you anything.'}
              </p>
            ) : (
              <div className="cx-cams">
                {data.cameras.map((camera) => (
                  <figure key={camera.item.id} title={camera.reasons.map((reason) => reason.text).join(' ')}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={cameraSnapshotUrl(camera.item)} alt={camera.item.name} loading="lazy" />
                    <figcaption>
                      <strong>{camera.item.name}</strong>
                      <span>
                        {Math.round(camera.km)} km from {camera.placeName} · relevance {camera.score}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      <footer className="cx-foot">
        {data.notes.length > 0 ? (
          <div>
            <h3>What could not be read just now</h3>
            <ul>
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p>
          Read-only research view. Lagoon cannot place, change or cancel an order on any venue. A link means an item is the kind of thing the contract&apos;s rules turn on, in the place
          and period they name; it is not a prediction and not advice. Prices are the venue&apos;s public quotes as of {new Date(data.fetchedAt).toLocaleTimeString()}.{' '}
          <button type="button" className="cx-link" onClick={load} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </p>
      </footer>
    </main>
  );
}
