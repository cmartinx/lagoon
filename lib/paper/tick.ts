import { fetchDailyCloses } from '@/lib/markets/history';
import { instrumentsInPlay, isFinalBar, runPaperPass, type TickResult } from '@/lib/paper/ledger';
import { loadPrices } from '@/lib/research/queries';
import { upsertDailyPrices } from '@/lib/research/recorder';

export interface PaperTick extends TickResult {
  pricesOk: string[];
  pricesFailed: string[];
}

// Fetches settled closes for whatever the ledger is waiting on, then runs one pass. With nothing enrolled,
// waiting or open, it makes no network requests at all.
export async function paperTick(options: { now?: number; fetchPrices?: boolean } = {}): Promise<PaperTick> {
  const now = options.now ?? Date.now();
  const pricesOk: string[] = [];
  const pricesFailed: string[] = [];

  if (options.fetchPrices !== false) {
    for (const instrument of instrumentsInPlay()) {
      try {
        const rows = await fetchDailyCloses(instrument, loadPrices(instrument.symbol).length > 0 ? '1mo' : '1y');
        // Only settled bars go into the store, so a half-formed day can never become a fill price.
        upsertDailyPrices(instrument.symbol, rows.filter((row) => isFinalBar(row.day, now, instrument.continuous)));
        pricesOk.push(instrument.name);
      } catch (error) {
        pricesFailed.push(instrument.name);
        console.warn(`[LAGOON] paper: no closes for ${instrument.name} (${error instanceof Error ? error.message : error})`);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  const result = runPaperPass(now, { ok: pricesOk.length, failed: pricesFailed });
  return { ...result, pricesOk, pricesFailed };
}
