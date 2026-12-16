'use client';

import { useEffect, useState } from 'react';

import type { Quote } from '@/lib/markets/quotes';

interface QuoteState {
  quotes: Quote[];
  source: string;
  loaded: boolean;
}

const REFRESH_MS = 10 * 60_000;

let latest: QuoteState = { quotes: [], source: '', loaded: false };
let inFlight: Promise<void> | null = null;
let lastFetch = 0;
const listeners = new Set<(state: QuoteState) => void>();

async function refresh() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const response = await fetch('/api/quotes');
      if (response.ok) {
        const payload = (await response.json()) as { quotes?: Quote[]; source?: string };
        latest = { quotes: payload.quotes ?? [], source: payload.source ?? '', loaded: true };
      } else {
        latest = { ...latest, loaded: true };
      }
    } catch {
      latest = { ...latest, loaded: true };
    } finally {
      lastFetch = Date.now();
      inFlight = null;
      listeners.forEach((listener) => listener(latest));
    }
  })();
  return inFlight;
}

export function formatPrice(quote: Pick<Quote, 'price'>): string {
  const digits = quote.price >= 1000 ? 0 : quote.price >= 100 ? 1 : 2;
  return quote.price.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatPct(value: number | null): string {
  if (value === null) return '–';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

export function useMarketQuotes(): QuoteState {
  const [state, setState] = useState<QuoteState>(latest);

  useEffect(() => {
    listeners.add(setState);
    if (Date.now() - lastFetch > REFRESH_MS) void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      listeners.delete(setState);
      window.clearInterval(timer);
    };
  }, []);

  return state;
}
