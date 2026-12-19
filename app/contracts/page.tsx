'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { money, pct, until } from '@/components/contracts/parts';
import type { ContractList } from '@/lib/contracts/browse';

type ListResponse = ContractList & { error?: string };

// Every open contract Lagoon can read. Pick one to see what Lagoon holds that bears on it.
export default function ContractsPage() {
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('');
  const [venue, setVenue] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const ticket = ++request.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (topic) params.set('topic', topic);
        if (venue) params.set('venue', venue);
        const response = await fetch(`/api/contracts?${params.toString()}`);
        const body = (await response.json()) as ListResponse;
        if (ticket === request.current) {
          setData(body);
          // A venue's first read can take a minute or two; keep asking until every venue is in.
          if ((body.loading ?? []).length > 0) setTimeout(() => ticket === request.current && setAgain((value) => value + 1), 5000);
        }
      } catch {
        if (ticket === request.current) setData({ error: 'The contract list could not be loaded.' } as ListResponse);
      } finally {
        if (ticket === request.current) setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, topic, venue, again]);

  return (
    <main className="cx-page">
      <nav className="cx-nav">
        <div>
          <span className="cx-brand">LAGOON / CONTRACT INTELLIGENCE</span>
          <Link href="/research">Research</Link>
          <Link href="/">Dashboard</Link>
        </div>
        <span className="cx-readonly" title="Lagoon reads public market data. It has no way to place an order.">
          READ-ONLY · NO ORDERS
        </span>
      </nav>

      <header className="cx-list-head">
        <h1>Find a contract. See everything that bears on it.</h1>
        <p>
          Lagoon reads each contract&apos;s question and resolution rules, then links the events, headlines, cameras and series that bear on how it resolves, each with a score and the
          reason it was linked.
        </p>
        <input
          className="cx-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search open contracts: hormuz, ceasefire, earthquake japan, fed january…"
          aria-label="Search open contracts"
          autoFocus
        />
        {data && !data.error ? (
          <>
            <div className="cx-filter">
              <button type="button" className={venue === '' ? 'is-active' : ''} onClick={() => setVenue('')}>
                All venues
              </button>
              {data.venues.map((item) => (
                <button key={item.id} type="button" className={venue === item.id ? 'is-active' : ''} onClick={() => setVenue(venue === item.id ? '' : item.id)}>
                  {item.label} <em>{item.count.toLocaleString()}</em>
                </button>
              ))}
            </div>
            <div className="cx-filter">
              {data.topics.map((item) => (
                <button key={item.id} type="button" className={topic === item.id ? 'is-active' : ''} onClick={() => setTopic(topic === item.id ? '' : item.id)}>
                  {item.label} <em>{item.count.toLocaleString()}</em>
                </button>
              ))}
            </div>
          </>
        ) : null}
      </header>

      {!data ? (
        <div className="cx-loading">
          <span />
          Reading every open contract on each venue. The first load takes a few seconds…
        </div>
      ) : data.error ? (
        <p className="research-warning">{data.error}</p>
      ) : (
        <section className={`cx-panel${loading ? ' is-loading' : ''}`}>
          <p className="cx-muted">
            {data.matched.toLocaleString()} of {data.total.toLocaleString()} open contracts. {data.covered.toLocaleString()} touch something Lagoon has an input for; the rest (sports,
            entertainment, most politics) will have an empty page.
          </p>
          {data.loading.length > 0 ? (
            <p className="cx-reading-venues">
              <span />
              Still reading {data.loading.join(' and ')}. A venue lists tens of thousands of markets, so its first read takes a minute or two; this list fills in by itself.
            </p>
          ) : null}
          {data.errors.map((message) => (
            <p key={message} className="research-warning">
              {message}
            </p>
          ))}
          <ol className="cx-list">
            {data.rows.map((row) => (
              <li key={`${row.venue}:${row.id}`}>
                <Link href={`/contracts/${row.venue}/${encodeURIComponent(row.id)}`}>
                  <span className="cx-list-price">
                    <strong>{pct(row.probability)}</strong>
                    <span className="cx-price-bar" aria-hidden="true">
                      <span style={{ width: `${(row.probability ?? 0) * 100}%` }} />
                    </span>
                  </span>
                  <span className="cx-list-main">
                    <span className="cx-list-title">{row.title}</span>
                    <span className="cx-chips">
                      <span className={`cx-venue is-${row.venue}`}>{row.venueName}</span>
                      {row.concepts.map((concept) => (
                        <span key={concept.id} className="cx-chip is-concept">
                          {concept.label}
                        </span>
                      ))}
                      {row.places.slice(0, 3).map((place) => (
                        <span key={place} className="cx-chip">
                          {place}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="cx-list-meta">
                    <span>{until(row.closesAt)}</span>
                    <span>{money(row.volume24h)} / 24h</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
          {data.rows.length === 0 ? <p className="cx-empty">No open contract matches that.</p> : null}
        </section>
      )}
    </main>
  );
}
