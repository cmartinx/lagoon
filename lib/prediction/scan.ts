import { fetchKalshiMarkets } from '@/lib/prediction/kalshi';
import { matchMarkets, type CrossVenuePair } from '@/lib/prediction/match';
import { fetchPolymarketMarkets } from '@/lib/prediction/polymarket';

export interface PredictionScan {
  fetchedAt: number;
  polymarketCount: number;
  kalshiCount: number;
  pairs: CrossVenuePair[];
  errors: string[];
}

const CACHE_MS = 60_000;
const state = globalThis as typeof globalThis & { __lagoonPrediction?: { at: number; scan: PredictionScan }; __lagoonPredictionRun?: Promise<PredictionScan> };

export async function scanPredictionMarkets(force = false): Promise<PredictionScan> {
  const cached = state.__lagoonPrediction;
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.scan;
  if (state.__lagoonPredictionRun) return state.__lagoonPredictionRun;

  state.__lagoonPredictionRun = (async () => {
    const [polymarket, kalshi] = await Promise.allSettled([fetchPolymarketMarkets(), fetchKalshiMarkets()]);
    const errors: string[] = [];
    if (polymarket.status === 'rejected') errors.push(`Polymarket: ${polymarket.reason instanceof Error ? polymarket.reason.message : 'unavailable'}`);
    if (kalshi.status === 'rejected') errors.push(`Kalshi: ${kalshi.reason instanceof Error ? kalshi.reason.message : 'unavailable'}`);
    const pm = polymarket.status === 'fulfilled' ? polymarket.value : [];
    const ks = kalshi.status === 'fulfilled' ? kalshi.value : [];
    const scan: PredictionScan = { fetchedAt: Date.now(), polymarketCount: pm.length, kalshiCount: ks.length, pairs: matchMarkets(pm, ks), errors };
    // Do not cache a failed read, so the next request tries again.
    if (errors.length === 0) state.__lagoonPrediction = { at: Date.now(), scan };
    return scan;
  })().finally(() => {
    state.__lagoonPredictionRun = undefined;
  });
  return state.__lagoonPredictionRun;
}
