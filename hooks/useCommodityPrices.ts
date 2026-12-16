'use client';

import { useEffect, useState } from 'react';

import type { CommodityQuote } from '@/app/api/commodities/route';
import type { CommodityId } from '@/lib/data/trade-routes';

interface PriceState {
  quotes: CommodityQuote[];
  source: string;
  loaded: boolean;
}

const REFRESH_MS = 10 * 60_000;

// Shared across components (and readable from non-React code such as map popups).
let latest: PriceState = { quotes: [], source: '', loaded: false };
let inFlight: Promise<void> | null = null;
let lastFetch = 0;
const listeners = new Set<(state: PriceState) => void>();

async function refresh() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const response = await fetch('/api/commodities');
      if (response.ok) {
        const payload = (await response.json()) as { quotes?: CommodityQuote[]; source?: string };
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

export function getCachedQuote(commodity: CommodityId): CommodityQuote | undefined {
  return latest.quotes.find((quote) => quote.commodity === commodity);
}

export function formatQuote(quote: CommodityQuote): string {
  const digits = quote.price >= 100 ? 1 : 2;
  const price = quote.price.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${price} ${quote.currency} ${quote.unit}`;
}

export function formatChange(changePct: number | null): string {
  if (changePct === null) return '';
  return `${changePct >= 0 ? '+' : ''}${changePct.toFixed(1)}%`;
}

export function useCommodityPrices(): PriceState {
  const [state, setState] = useState<PriceState>(latest);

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
