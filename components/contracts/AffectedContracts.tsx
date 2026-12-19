'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { pct, until } from '@/components/contracts/parts';
import type { AffectedResult } from '@/lib/contracts/reverse';

export interface EventLike {
  id?: string;
  layer?: string;
  title: string;
  lat?: number | null;
  lng?: number | null;
  magnitude?: number | null;
  time?: number | null;
}

type Result = AffectedResult & { error?: string };

// From an event to the open contracts it may affect. Loads when asked, because it reads every open
// contract on each venue.
export function AffectedContracts({ event, auto = false }: { event: EventLike; auto?: boolean }) {
  const [result, setResult] = useState<Result | null>(null);
  const [asked, setAsked] = useState(auto);
  const key = `${event.layer}|${event.title}|${event.lat}|${event.lng}|${event.magnitude}`;

  useEffect(() => {
    setResult(null);
    setAsked(auto);
  }, [key, auto]);

  useEffect(() => {
    if (!asked || !event.layer) return;
    let live = true;
    const params = new URLSearchParams({ layer: event.layer, title: event.title });
    if (event.id) params.set('id', event.id);
    if (typeof event.lat === 'number') params.set('lat', String(event.lat));
    if (typeof event.lng === 'number') params.set('lng', String(event.lng));
    if (typeof event.magnitude === 'number') params.set('magnitude', String(event.magnitude));
    if (typeof event.time === 'number' && event.time > 0) params.set('time', String(event.time));
    fetch(`/api/contracts/for-event?${params.toString()}`)
      .then((response) => response.json() as Promise<Result>)
      .then((body) => live && setResult(body))
      .catch(() => live && setResult({ error: 'The venues could not be read.' } as Result));
    return () => {
      live = false;
    };
    // The key covers every field read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, key]);

  if (!event.layer) return null;

  if (!asked) {
    return (
      <button type="button" className="cx-affected-ask" onClick={() => setAsked(true)}>
        Find prediction contracts this may affect →
      </button>
    );
  }
  if (!result) return <p className="cx-affected-note">Reading open contracts on each venue…</p>;
  if (result.error) return <p className="cx-affected-note">{result.error}</p>;
  if (result.contracts.length === 0) {
    return <p className="cx-affected-note">None of the {result.scanned.toLocaleString()} open contracts turns on an event like this one.</p>;
  }

  return (
    <ul className="cx-affected">
      {result.contracts.map((contract) => (
        <li key={`${contract.venue}:${contract.id}`}>
          <Link href={`/contracts/${contract.venue}/${encodeURIComponent(contract.id)}`}>
            <span className={`cx-affected-score is-${contract.tier}`} title={`Relevance ${contract.score} of 100`}>
              {contract.score}
            </span>
            <span className="cx-affected-body">
              <strong>{contract.title}</strong>
              <span>
                {contract.venueName} · YES {pct(contract.probability)} · {until(contract.closesAt)}
                {contract.siblings > 0 ? ` · +${contract.siblings} more at other strikes or dates` : ''}
              </span>
              <em>
                {contract.reasons
                  .filter((reason) => reason.text)
                  .slice(0, 2)
                  .map((reason) => reason.text)
                  .join(' ')}
                {contract.rulesRead ? '' : ' Judged on the question only; the rules could not be read.'}
              </em>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
