import { fetchOddsHistory } from '@/lib/prediction/history';
import { fetchKalshiMarkets } from '@/lib/prediction/kalshi';
import { fetchPolymarketMarkets } from '@/lib/prediction/polymarket';
import { mid, type PredictionMarket, type Venue } from '@/lib/prediction/types';
import { getDb } from '@/lib/research/db';
import { upsertSeries } from '@/lib/research/recorder';

// Prediction-market odds as daily series, so they can be compared with prices, yields and news.
//
// A market is one question with an end date, so there is no permanent series to subscribe to. Instead
// Lagoon keeps a shortlist of topics, picks the busiest live markets under each on both venues, and
// from then on records each picked market's daily probability until it closes. Picking is by wording
// and volume, so the list should be read before its results are trusted.

export interface OddsTopic {
  id: string;
  label: string;
  match: RegExp;
  exclude?: RegExp;
}

export const ODDS_TOPICS: OddsTopic[] = [
  { id: 'fed', label: 'Fed policy', match: /\b(fed|fomc|federal reserve)\b.*\b(rate|rates|cut|hike|bps|increase|decrease)\b|\bfed funds\b/i },
  { id: 'recession', label: 'Recession', match: /\brecession\b/i },
  // US only: other countries' monthly prints are plentiful on Polymarket and are not what the rates data here follows.
  { id: 'inflation', label: 'US inflation', match: /\b(inflation|cpi)\b/i, exclude: /\b(argentina|china|japan|turkey|uk|euro|eurozone|germany|canada|mexico|brazil|india|russia|venezuela)/i },
  { id: 'oil', label: 'Oil price', match: /\b(crude|wti|brent)\b|\boil\b.*(\$|price|barrel)/i },
  { id: 'tariffs', label: 'Tariffs and trade', match: /\btariffs?\b|\btrade deal\b/i },
  { id: 'conflict', label: 'War and ceasefire', match: /\b(ceasefire|invade|invasion|peace deal|military strike|strike on|war)\b/i, exclude: /\bbox office|star wars|console war|price war\b/i },
  { id: 'hormuz', label: 'Shipping chokepoints', match: /\b(hormuz|red sea|suez|taiwan strait|houthi)\b/i },
  { id: 'shutdown', label: 'US fiscal standoffs', match: /\b(government shutdown|debt ceiling|debt limit)\b/i },
  { id: 'crypto', label: 'Bitcoin thresholds', match: /\bbitcoin\b.*\$/i },
];

const PER_TOPIC_PER_VENUE = 3;
// A market pinned near 0 or 1 barely moves and says nothing; a market nobody trades says less.
const MIN_PROBABILITY = 0.04;
const MAX_PROBABILITY = 0.96;
const MIN_VOLUME_24H = 500;
// A market about this week is gone before it has a history. Only ones with at least a month left
// are worth starting; the first live run otherwise filled the list with "week of" and "December 14-20" markets.
const MIN_DAYS_LEFT = 30;
const SHORT_LIVED = /\bweek of\b|\b(today|tomorrow|this week)\b|\b[a-z]+ \d{1,2}\s?[-–]\s?\d{1,2}\b|\bon [a-z]+ \d{1,2}\b/i;

export interface TrackedMarket {
  name: string; // series name: odds:<venue>:<market id>
  venue: Venue;
  marketId: string;
  historyKey: string;
  title: string;
  topic: string;
  url: string | null;
  firstTracked: number;
  closesAt: number | null;
}

export function oddsSeriesName(venue: Venue, id: string): string {
  return `odds:${venue}:${id}`;
}

export function pickTracked(markets: PredictionMarket[], now = Date.now()): Array<{ market: PredictionMarket; topic: OddsTopic }> {
  const out: Array<{ market: PredictionMarket; topic: OddsTopic }> = [];
  const taken = new Set<string>();
  for (const topic of ODDS_TOPICS) {
    for (const venue of ['polymarket', 'kalshi'] as const) {
      const candidates = markets
        .filter((market) => {
          if (market.venue !== venue || !market.historyKey || taken.has(`${venue}:${market.id}`)) return false;
          if (!topic.match.test(market.title) || topic.exclude?.test(market.title) || SHORT_LIVED.test(market.title)) return false;
          if (market.closesAt !== null && market.closesAt - now < MIN_DAYS_LEFT * 86_400_000) return false;
          const price = mid(market);
          return price !== null && price >= MIN_PROBABILITY && price <= MAX_PROBABILITY && market.volume24h >= MIN_VOLUME_24H;
        })
        .sort((a, b) => b.volume24h - a.volume24h)
        .slice(0, PER_TOPIC_PER_VENUE);
      for (const market of candidates) {
        taken.add(`${venue}:${market.id}`);
        out.push({ market, topic });
      }
    }
  }
  return out;
}

function table() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS tracked_markets (
      name          TEXT PRIMARY KEY,
      venue         TEXT NOT NULL,
      market_id     TEXT NOT NULL,
      history_key   TEXT NOT NULL,
      title         TEXT NOT NULL,
      topic         TEXT NOT NULL,
      url           TEXT,
      first_tracked INTEGER NOT NULL,
      closes_at     INTEGER
    );
  `);
  return db;
}

export function listTracked(): TrackedMarket[] {
  return table()
    .prepare(
      `SELECT name, venue, market_id AS marketId, history_key AS historyKey, title, topic, url,
              first_tracked AS firstTracked, closes_at AS closesAt
       FROM tracked_markets ORDER BY topic, venue, first_tracked`,
    )
    .all() as TrackedMarket[];
}

export function trackMarkets(picks: Array<{ market: PredictionMarket; topic: OddsTopic }>, now = Date.now()): number {
  const db = table();
  // A market already on the list keeps its first-tracked time; only its details are refreshed.
  const insert = db.prepare(
    `INSERT INTO tracked_markets (name, venue, market_id, history_key, title, topic, url, first_tracked, closes_at)
     VALUES (@name, @venue, @marketId, @historyKey, @title, @topic, @url, @firstTracked, @closesAt)
     ON CONFLICT(name) DO UPDATE SET history_key = excluded.history_key, title = excluded.title, closes_at = excluded.closes_at`,
  );
  const before = (db.prepare('SELECT COUNT(*) AS count FROM tracked_markets').get() as { count: number }).count;
  db.transaction(() => {
    for (const { market, topic } of picks) {
      insert.run({
        name: oddsSeriesName(market.venue, market.id),
        venue: market.venue,
        marketId: market.id,
        historyKey: market.historyKey ?? '',
        title: market.title.slice(0, 300),
        topic: topic.id,
        url: market.url ?? null,
        firstTracked: now,
        closesAt: market.closesAt,
      });
    }
  })();
  return (db.prepare('SELECT COUNT(*) AS count FROM tracked_markets').get() as { count: number }).count - before;
}

export interface OddsRefresh {
  added: number;
  tracked: number;
  updated: Array<{ market: TrackedMarket; days: number; from: string; to: string }>;
  failed: Array<{ market: TrackedMarket; error: string }>;
  errors: string[]; // venues that could not be read at all
  read: { polymarket: number; kalshi: number }; // yes/no markets read from each venue
  picked: { polymarket: number; kalshi: number }; // of those, how many qualified this time
}

const GRACE_AFTER_CLOSE_MS = 3 * 86_400_000;

// Reads both venues, adds any newly qualifying markets to the list, then loads history for every
// market still open. `days` bounds how far back Kalshi is asked; Polymarket returns a market's whole life.
export async function refreshOdds(days: number, log?: (line: string) => void): Promise<OddsRefresh> {
  const [polymarket, kalshi] = await Promise.allSettled([fetchPolymarketMarkets(), fetchKalshiMarkets()]);
  const errors: string[] = [];
  if (polymarket.status === 'rejected') errors.push(`Polymarket: ${polymarket.reason instanceof Error ? polymarket.reason.message : 'unavailable'}`);
  if (kalshi.status === 'rejected') errors.push(`Kalshi: ${kalshi.reason instanceof Error ? kalshi.reason.message : 'unavailable'}`);

  const live = [...(polymarket.status === 'fulfilled' ? polymarket.value : []), ...(kalshi.status === 'fulfilled' ? kalshi.value : [])];
  const picks = pickTracked(live);
  const added = trackMarkets(picks);
  const count = (list: Array<{ venue: string }>) => ({
    polymarket: list.filter((item) => item.venue === 'polymarket').length,
    kalshi: list.filter((item) => item.venue === 'kalshi').length,
  });
  const read = count(live);
  const picked = count(picks.map((pick) => pick.market));
  log?.(`  read ${read.polymarket} Polymarket and ${read.kalshi} Kalshi yes/no markets; ${picked.polymarket} and ${picked.kalshi} qualify under the topics`);
  for (const venue of ['polymarket', 'kalshi'] as const) {
    // Say why a venue contributed nothing, rather than leaving a silent gap.
    if (read[venue] > 0 && picked[venue] === 0) {
      const onTopic = live.filter((market) => market.venue === venue && ODDS_TOPICS.some((topic) => topic.match.test(market.title)));
      log?.(`  ${venue}: ${onTopic.length} markets match a topic by wording; none passed the price, volume and time-left filters. Busiest: ${onTopic.sort((a, b) => b.volume24h - a.volume24h).slice(0, 3).map((market) => `"${market.title.slice(0, 60)}" (${market.volume24h.toFixed(0)}/24h, ${mid(market)?.toFixed(2) ?? 'no quote'})`).join('; ') || 'none'}`);
    }
  }

  const result: OddsRefresh = { added, tracked: 0, updated: [], failed: [], errors, read, picked };
  const now = Date.now();
  for (const market of listTracked()) {
    if (market.closesAt !== null && market.closesAt + GRACE_AFTER_CLOSE_MS < now) continue;
    result.tracked += 1;
    try {
      const points = await fetchOddsHistory(market.venue, market.marketId, market.historyKey, days);
      if (points.length === 0) throw new Error('no history returned');
      upsertSeries(market.name, points);
      result.updated.push({ market, days: points.length, from: points[0].day, to: points[points.length - 1].day });
      log?.(`  ${`[${market.venue}] ${market.title}`.slice(0, 70).padEnd(70)} ${String(points.length).padStart(4)} days (${points[0].day} → ${points[points.length - 1].day})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.failed.push({ market, error: message });
      log?.(`  ${`[${market.venue}] ${market.title}`.slice(0, 70).padEnd(70)} FAILED (${message})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return result;
}

// At most one refresh an hour from the running server: daily series do not need more.
const REFRESH_EVERY_MS = 60 * 60_000;
const state = globalThis as typeof globalThis & { __lagoonOddsAt?: number; __lagoonOddsRun?: Promise<unknown> };

export function refreshOddsIfDue(): Promise<unknown> {
  if (state.__lagoonOddsRun) return state.__lagoonOddsRun;
  if (state.__lagoonOddsAt && Date.now() - state.__lagoonOddsAt < REFRESH_EVERY_MS) return Promise.resolve();
  state.__lagoonOddsAt = Date.now();
  state.__lagoonOddsRun = refreshOdds(400)
    .catch((error) => console.warn('[LAGOON] odds:', error instanceof Error ? error.message : error))
    .finally(() => {
      state.__lagoonOddsRun = undefined;
    });
  return state.__lagoonOddsRun;
}
