'use client';

import { useEffect, useState } from 'react';

import type { PositioningReading, StreamPayload, StreamReading } from '@/lib/streams/live';

interface StreamState extends Pick<StreamPayload, 'readings' | 'positioning' | 'unavailable' | 'needsKey' | 'sources'> {
  loaded: boolean;
}

const REFRESH_MS = 30 * 60_000;

let latest: StreamState = { readings: [], positioning: [], unavailable: [], needsKey: [], sources: [], loaded: false };
let inFlight: Promise<void> | null = null;
let lastFetch = 0;
const listeners = new Set<(state: StreamState) => void>();

async function refresh() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const response = await fetch('/api/streams');
      if (response.ok) {
        const payload = (await response.json()) as Partial<StreamPayload>;
        latest = {
          readings: payload.readings ?? [],
          positioning: payload.positioning ?? [],
          unavailable: payload.unavailable ?? [],
          needsKey: payload.needsKey ?? [],
          sources: payload.sources ?? [],
          loaded: true,
        };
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

// Rates, credit, liquidity and positioning for the dashboard.
export function useStreams(): StreamState {
  const [state, setState] = useState<StreamState>(latest);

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

export function formatReading(reading: Pick<StreamReading, 'unit' | 'value'>): string {
  switch (reading.unit) {
    case 'pct':
      return `${reading.value.toFixed(2)}%`;
    case 'usd-bn':
      // Both the Fed and the Treasury report in millions of dollars.
      return `$${Math.round(reading.value / 1000).toLocaleString()}bn`;
    case 'thousands':
      return `${Math.round(reading.value / 1000).toLocaleString()}k`;
    case 'mbbl':
      return `${(reading.value / 1000).toFixed(1)}m bbl`;
    case 'bcf':
      return `${Math.round(reading.value).toLocaleString()} bcf`;
    default:
      return reading.value.toFixed(2);
  }
}

// Changes in rates are quoted in basis points; everything else in its own unit.
export function formatReadingChange(unit: StreamReading['unit'], change: number | null): string {
  if (change === null) return '–';
  const sign = change >= 0 ? '+' : '−';
  const size = Math.abs(change);
  switch (unit) {
    case 'pct':
      return `${sign}${Math.round(size * 100)} bp`;
    case 'usd-bn':
      return `${sign}$${Math.round(size / 1000).toLocaleString()}bn`;
    case 'thousands':
      return `${sign}${Math.round(size / 1000).toLocaleString()}k`;
    case 'mbbl':
      return `${sign}${(size / 1000).toFixed(1)}m`;
    case 'bcf':
      return `${sign}${Math.round(size).toLocaleString()}`;
    default:
      return `${sign}${size.toFixed(2)}`;
  }
}

export function describePositioning(reading: Pick<PositioningReading, 'netPct'>): string {
  const side = reading.netPct >= 0 ? 'net long' : 'net short';
  return `${side} ${Math.abs(reading.netPct).toFixed(1)}%`;
}
