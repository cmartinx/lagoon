import { upsertSeries } from '@/lib/research/recorder';
import { aggregateDaily, MIN_SCORED_FOR_TONE } from '@/lib/sentiment/aggregate';
import { socialSeriesName, type SocialTopic } from '@/lib/sentiment/topics';
import type { SocialProvider } from '@/lib/sentiment/types';

// Turns one provider's posts for one topic and one UTC day into two stored daily series:
//   social:<provider>:<topic>:volume  how much was posted (an attention series, like news coverage)
//   social:<provider>:<topic>:tone    average tone of the sampled posts, from -1 to +1
// Only finished days are stored. A day's value is known once the day is over, so storing partial days
// would let research peek at numbers that were still changing.

export const POSTS_PER_DAY = 200;

export interface DayOutcome {
  day: string;
  sampled: number;
  volume: number | null; // null when the sample hit its cap and the network gave no total
  tone: number | null;
}

export function dayWindow(day: string): { since: Date; until: Date } {
  const since = new Date(`${day}T00:00:00.000Z`);
  return { since, until: new Date(since.getTime() + 24 * 60 * 60_000) };
}

export async function collectDay(provider: SocialProvider, topic: SocialTopic, day: string, limit = POSTS_PER_DAY): Promise<DayOutcome> {
  const terms = provider.id === 'stocktwits' ? topic.cashtags : topic.terms;
  if (terms.length === 0) return { day, sampled: 0, volume: null, tone: null };

  const { since, until } = dayWindow(day);
  const result = await provider.search(terms, { since, until, limit });
  const inWindow = result.posts.filter((post) => post.createdAt >= since.getTime() && post.createdAt < until.getTime());
  const daily = aggregateDaily(inWindow).find((row) => row.day === day);

  const sampled = daily?.posts ?? 0;
  // Each term has its own share of the cap, so one busy term can be cut short while the day's total stays under it.
  const capped = sampled >= limit || Boolean(result.truncated);
  // StockTwits only reaches recent messages, so its counts say nothing about volume.
  const volume =
    provider.id === 'stocktwits' ? null : typeof result.totalMatches === 'number' ? result.totalMatches : capped ? null : sampled;
  const tone = daily && daily.scored >= MIN_SCORED_FOR_TONE ? daily.tone : null;

  if (volume !== null) upsertSeries(socialSeriesName(provider.id, topic.id, 'volume'), [{ day, value: volume }]);
  if (tone !== null) upsertSeries(socialSeriesName(provider.id, topic.id, 'tone'), [{ day, value: tone }]);
  return { day, sampled, volume, tone };
}

// UTC days from `daysBack` days ago up to yesterday, oldest first.
export function finishedDays(daysBack: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let back = daysBack; back >= 1; back -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back));
    out.push(date.toISOString().slice(0, 10));
  }
  return out;
}
