import type { Venue } from '@/lib/prediction/types';

// Daily price history for one yes/no market, as a probability between 0 and 1. Both venues publish
// this without a key. Only finished days are returned; today's figure is still moving.

export interface OddsPoint {
  day: string;
  value: number;
}

const AGENT = 'Mozilla/5.0 (Lagoon dashboard)';

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': AGENT, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim());
  return response.json();
}

function probability(value: unknown): number | null {
  const number = typeof value === 'string' && value !== '' ? Number(value) : typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : null;
}

function dayOf(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function finished(byDay: Map<string, number>, today: string): OddsPoint[] {
  return [...byDay.entries()]
    .filter(([day]) => day < today)
    .map(([day, value]) => ({ day, value }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

// Polymarket: { data: [{ timestamp (seconds), price, resolution_seconds }] }. Daily buckets are stamped
// at the midnight UTC that starts them; the last entry (resolution 0) is the live price and is left
// out. Each bucket is filed under the day it covers, like a crypto candle: complete at midnight UTC.
export function parsePolymarketHistory(payload: unknown, today = new Date().toISOString().slice(0, 10)): OddsPoint[] {
  const rows = (payload as { data?: Array<Record<string, unknown>> })?.data;
  const byDay = new Map<string, number>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const value = probability(row.price);
    if (typeof row.timestamp !== 'number' || value === null || row.resolution_seconds === 0) continue;
    byDay.set(dayOf(row.timestamp), value);
  }
  return finished(byDay, today);
}

export async function fetchPolymarketHistory(tokenId: string, timeoutMs = 20_000): Promise<OddsPoint[]> {
  if (!/^\d{6,90}$/.test(tokenId)) return [];
  const url = `https://data-api.polymarket.com/v2/prices-history?token_id=${tokenId}&interval=max&bucket_seconds=86400`;
  return parsePolymarketHistory(await getJson(url, timeoutMs));
}

// Kalshi: { candlesticks: [{ end_period_ts, price: { close_dollars }, yes_bid: { close_dollars },
// yes_ask: { close_dollars } }] }. A daily candle ends at midnight US Eastern, so it is filed under the
// UTC day it ended on: known well before that day's US close. The midpoint of the closing quote is
// preferred, because on a quiet day the last trade can be stale.
export function parseKalshiCandles(payload: unknown, today = new Date().toISOString().slice(0, 10)): OddsPoint[] {
  const rows = (payload as { candlesticks?: Array<Record<string, unknown>> })?.candlesticks;
  const close = (part: unknown): number | null => {
    const box = (part ?? {}) as Record<string, unknown>;
    const dollars = probability(box.close_dollars);
    if (dollars !== null) return dollars;
    // Older responses quote whole cents.
    return typeof box.close === 'number' && box.close >= 0 && box.close <= 100 ? box.close / 100 : null;
  };
  const byDay = new Map<string, number>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row.end_period_ts !== 'number') continue;
    const bid = close(row.yes_bid);
    const ask = close(row.yes_ask);
    const quoted = bid !== null && ask !== null && bid > 0 && ask < 1 && ask >= bid ? (bid + ask) / 2 : null;
    const value = quoted ?? close(row.price);
    if (value !== null) byDay.set(dayOf(row.end_period_ts), value);
  }
  return finished(byDay, today);
}

export async function fetchKalshiHistory(seriesTicker: string, ticker: string, days: number, timeoutMs = 20_000): Promise<OddsPoint[]> {
  if (!/^[A-Za-z0-9._-]{2,80}$/.test(seriesTicker) || !/^[A-Za-z0-9._-]{2,120}$/.test(ticker)) return [];
  const end = Math.floor(Date.now() / 1000);
  // The endpoint returns at most 5,000 candles; daily candles never get near that.
  const start = end - Math.min(days, 4000) * 86_400;
  const url =
    `https://external-api.kalshi.com/trade-api/v2/series/${encodeURIComponent(seriesTicker)}/markets/${encodeURIComponent(ticker)}` +
    `/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=1440`;
  return parseKalshiCandles(await getJson(url, timeoutMs));
}

export function fetchOddsHistory(venue: Venue, id: string, historyKey: string, days: number): Promise<OddsPoint[]> {
  return venue === 'polymarket' ? fetchPolymarketHistory(historyKey) : fetchKalshiHistory(historyKey, id, days);
}
