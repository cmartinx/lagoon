import type { Instrument } from '@/lib/markets/instruments';
import { fetchCoinbaseDaily } from '@/lib/streams/sources';

// Recent daily closes for one instrument, from the same public sources as the live quotes: Yahoo Finance's
// unofficial chart endpoint, or Coinbase for crypto. The newest bar may still be forming; callers that
// need a settled close must check for themselves.

interface YahooChart {
  chart?: {
    result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }>;
    error?: { description?: string } | null;
  };
}

export async function fetchDailyCloses(instrument: Instrument, range: '1mo' | '3mo' | '1y' = '3mo'): Promise<Array<{ day: string; close: number }>> {
  if (instrument.source === 'coinbase') {
    const days = range === '1mo' ? 31 : range === '3mo' ? 93 : 366;
    return (await fetchCoinbaseDaily(instrument.symbol, days)).map((candle) => ({ day: candle.day, close: candle.value }));
  }
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(instrument.symbol)}?range=${range}&interval=1d`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'User-Agent': 'Mozilla/5.0 (Lagoon dashboard)', Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Yahoo answered ${response.status}`);
  const payload = (await response.json()) as YahooChart;
  const result = payload.chart?.result?.[0];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const rows: Array<{ day: string; close: number }> = [];
  (result?.timestamp ?? []).forEach((timestamp, index) => {
    const close = closes[index];
    if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return;
    rows.push({ day: new Date(timestamp * 1000).toISOString().slice(0, 10), close });
  });
  if (rows.length === 0) throw new Error(payload.chart?.error?.description ?? 'no closes returned');
  return rows;
}
