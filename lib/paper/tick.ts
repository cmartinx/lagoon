import { fetchDailyCloses } from '@/lib/markets/history';
import { instrumentsInPlay, isFinalBar, runPaperPass, type TickResult } from '@/lib/paper/ledger';
import { refreshPatternEvents } from '@/lib/research/discovery-store';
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

  // Discovered patterns in paper trading: write any new days their condition held as events, so the pass
  // below sees them. A weather source that cannot be reached only delays those signals.
  try {
    const patterns = await refreshPatternEvents(now, { fetchWeather: options.fetchPrices !== false });
    for (const failure of patterns.weatherFailed) console.warn(`[LAGOON] paper: no weather for ${failure}`);
  } catch (error) {
    console.warn(`[LAGOON] paper: pattern events not refreshed (${error instanceof Error ? error.message : error})`);
  }

  const result = runPaperPass(now, { ok: pricesOk.length, failed: pricesFailed });
  return { ...result, pricesOk, pricesFailed };
}
