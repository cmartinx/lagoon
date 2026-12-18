'use client';

import { useState } from 'react';

import { Sparkline } from '@/components/ui/Sparkline';
import { formatPct, formatPrice } from '@/hooks/useMarketQuotes';
import { formatReading, formatReadingChange } from '@/hooks/useStreams';
import type { LiveVideo } from '@/app/api/live-video/route';
import type { Quote } from '@/lib/markets/quotes';
import type { Headline } from '@/lib/news/related';
import type { PositioningReading, StreamReading } from '@/lib/streams/live';
import { useLiveVideo } from '@/lib/ui/live-video';

// Building blocks shared by the detail card, the trade panel and the impact panel.

function toneClass(value: number | null): string {
  if (value === null || Math.abs(value) < 0.05) return 'is-flat';
  return value > 0 ? 'is-up' : 'is-down';
}

export function QuoteRows({ quotes }: { quotes: Quote[] }) {
  if (quotes.length === 0) return null;
  return (
    <ul className="quote-rows">
      {quotes.map((quote) => (
        <li key={quote.id}>
          <span className="quote-name">
            {quote.name}
            <small>
              {quote.currency} {quote.unit}
            </small>
          </span>
          <Sparkline series={quote.series} color={(quote.changePct ?? 0) >= 0 ? '#34d399' : '#f87171'} />
          <span className="quote-price">{formatPrice(quote)}</span>
          <span className={`quote-change ${toneClass(quote.changePct)}`}>
            {formatPct(quote.changePct)}
            <small className={toneClass(quote.weekChangePct)}>{formatPct(quote.weekChangePct)} wk</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

// A rise in a yield or a spread is not good or bad in itself, so these rows stay neutral in colour.
const NEUTRAL_LINE = 'rgba(228, 228, 231, 0.55)';

function shortDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function StreamRows({ readings }: { readings: StreamReading[] }) {
  if (readings.length === 0) return null;
  return (
    <ul className="quote-rows">
      {readings.map((reading) => (
        <li key={reading.id} title={reading.caveat}>
          <span className="quote-name">
            {reading.label}
            <small>
              {reading.cadence === 'weekly' ? 'weekly · ' : ''}as of {shortDay(reading.asOf)}
            </small>
          </span>
          <Sparkline series={reading.series} color={NEUTRAL_LINE} />
          <span className="quote-price">{formatReading(reading)}</span>
          <span className="quote-change is-flat">
            {formatReadingChange(reading.unit, reading.change)}
            <small>{formatReadingChange(reading.unit, reading.monthChange)} mo</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${['th', 'st', 'nd', 'rd'][value % 10] ?? 'th'}`;
}

export function PositioningRows({ rows }: { rows: PositioningReading[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="quote-rows">
      {rows.map((row) => (
        <li key={row.id} title={`Positions measured ${row.asOf}, published ${row.released}`}>
          <span className="quote-name">
            {row.label}
            <small>
              {row.netPct >= 0 ? 'net long' : 'net short'} · {shortDay(row.asOf)}
            </small>
          </span>
          <Sparkline series={row.series} color={NEUTRAL_LINE} />
          <span className="quote-price">
            {row.netPct >= 0 ? '+' : '−'}
            {Math.abs(row.netPct).toFixed(1)}%
          </span>
          <span className="quote-change is-flat">
            {row.change === null ? '–' : `${row.change >= 0 ? '+' : '−'}${Math.abs(row.change).toFixed(1)} pp`}
            <small>{row.percentile === null ? '–' : `${ordinal(row.percentile)} pct`}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

function safeHref(link?: string): string | undefined {
  if (!link) return undefined;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function ageLabel(timestamp: number): string {
  if (!timestamp) return '';
  const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

export function HeadlineList({ headlines, emptyText }: { headlines: Headline[]; emptyText?: string }) {
  if (headlines.length === 0) {
    return emptyText ? <p className="intel-card-muted">{emptyText}</p> : null;
  }
  return (
    <ul className="headline-list">
      {headlines.map((headline) => {
        const href = safeHref(headline.link);
        const body = (
          <>
            <span>{headline.title}</span>
            <small>
              {headline.source}
              {headline.timestamp ? ` · ${ageLabel(headline.timestamp)}` : ''}
            </small>
          </>
        );
        return (
          <li key={headline.id}>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {body}
              </a>
            ) : (
              <div>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface LiveVideoSectionProps {
  query: string;
  context: string;
}

type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; configured: boolean; videos: LiveVideo[]; searchUrl: string; error?: string };

// Searches only when asked, because YouTube rations live searches to about a hundred a day.
// Keyed by query so switching to a different subject starts from a clean state.
export function LiveVideoSection(props: LiveVideoSectionProps) {
  return <LiveVideoSearch key={props.query} {...props} />;
}

function LiveVideoSearch({ query, context }: LiveVideoSectionProps) {
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  const play = useLiveVideo((store) => store.play);

  const search = async () => {
    setState({ status: 'loading' });
    try {
      const response = await fetch(`/api/live-video?q=${encodeURIComponent(query)}`);
      const payload = (await response.json()) as {
        configured?: boolean;
        videos?: LiveVideo[];
        searchUrl?: string;
        error?: string;
      };
      setState({
        status: 'done',
        configured: Boolean(payload.configured),
        videos: payload.videos ?? [],
        searchUrl: payload.searchUrl ?? '',
        error: payload.error,
      });
    } catch {
      setState({ status: 'done', configured: true, videos: [], searchUrl: '', error: 'Live video search failed.' });
    }
  };

  if (state.status === 'idle') {
    return (
      <button type="button" className="trade-detail-action" onClick={search}>
        Find live video: “{query}”
      </button>
    );
  }

  if (state.status === 'loading') {
    return <p className="intel-card-muted">Searching live broadcasts…</p>;
  }

  return (
    <div className="live-video">
      {state.videos.length > 0 ? (
        <>
          <ul className="live-video-grid">
            {state.videos.map((video) => (
              <li key={video.videoId}>
                <button
                  type="button"
                  onClick={() => play({ videoId: video.videoId, title: video.title, channel: video.channel, context })}
                >
                  <span className="live-video-thumb">
                    {video.thumbnail ? <img src={video.thumbnail} alt="" loading="lazy" /> : null}
                    <em>LIVE</em>
                  </span>
                  <strong>{video.title}</strong>
                  <small>{video.channel}</small>
                </button>
              </li>
            ))}
          </ul>
          <p className="intel-card-muted">
            Third-party streams matched by keyword. Not verified, may be unrelated, replayed or graphic.
          </p>
        </>
      ) : (
        <p className="intel-card-muted">
          {state.error
            ? state.error
            : state.configured
              ? 'No embeddable live broadcast found for this right now.'
              : 'Live video search needs a YouTube API key (YOUTUBE_API_KEY in .env.local).'}
        </p>
      )}
      {state.searchUrl ? (
        <a className="intel-card-link" href={state.searchUrl} target="_blank" rel="noopener noreferrer">
          Search live on YouTube ↗
        </a>
      ) : null}
    </div>
  );
}
