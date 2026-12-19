import { listSeries } from '@/lib/research/queries';
import { collectDay, finishedDays } from '@/lib/sentiment/collect';
import { configuredProviders } from '@/lib/sentiment/providers';
import { SOCIAL_TOPICS, socialSeriesName } from '@/lib/sentiment/topics';

// Keeps social series current while the server runs: fills in any of the last few finished days that are
// missing. Cheap when nothing is missing. StockTwits only reaches recent messages, so it records
// yesterday only; history-capable providers catch up on up to three days.

let running = false;

export async function recordRecentSocial(log: (line: string) => void = () => {}): Promise<number> {
  if (running) return 0;
  running = true;
  let stored = 0;
  try {
    const have = new Map(listSeries().map((row) => [row.name, row.to]));
    for (const provider of configuredProviders()) {
      // Paid providers are never run on a timer: X only loads when someone runs the backfill on purpose.
      if (provider.id === 'x') continue;
      const days = finishedDays(provider.supportsHistory ? 3 : 1);
      for (const topic of SOCIAL_TOPICS) {
        const latest = have.get(socialSeriesName(provider.id, topic.id, 'tone')) ?? '';
        for (const day of days) {
          if (day <= latest) continue;
          try {
            const outcome = await collectDay(provider, topic, day);
            if (outcome.tone !== null || outcome.volume !== null) stored += 1;
          } catch (error) {
            log(`[LAGOON] social ${provider.id}/${topic.id} ${day}: ${error instanceof Error ? error.message : error}`);
            break;
          }
        }
      }
    }
  } finally {
    running = false;
  }
  return stored;
}
