import { scoreText } from '@/lib/sentiment/lexicon';
import type { SocialPost } from '@/lib/sentiment/types';

export interface DailySentiment {
  day: string;
  posts: number; // posts sampled that day
  volume: number; // network's own match count when known, otherwise `posts`
  scored: number; // posts that carried any tone at all
  tone: number | null; // mean score of scored posts, in [-1, 1]
}

// Groups posts by UTC day and averages their tone. A post the author tagged bullish or bearish counts
// as +1 or -1; anything else is scored with the lexicon.
export function aggregateDaily(posts: SocialPost[], totals: Map<string, number> = new Map()): DailySentiment[] {
  const byDay = new Map<string, { posts: number; scored: number; sum: number }>();
  const seen = new Set<string>();
  for (const post of posts) {
    if (seen.has(post.id)) continue;
    seen.add(post.id);
    const day = new Date(post.createdAt).toISOString().slice(0, 10);
    const bucket = byDay.get(day) ?? { posts: 0, scored: 0, sum: 0 };
    bucket.posts += 1;
    const score = post.label === 'bullish' ? 1 : post.label === 'bearish' ? -1 : scoreText(post.text);
    if (score !== null) {
      bucket.scored += 1;
      bucket.sum += score;
    }
    byDay.set(day, bucket);
  }
  for (const day of totals.keys()) if (!byDay.has(day)) byDay.set(day, { posts: 0, scored: 0, sum: 0 });

  return [...byDay.entries()]
    .map(([day, bucket]) => ({
      day,
      posts: bucket.posts,
      volume: totals.get(day) ?? bucket.posts,
      scored: bucket.scored,
      tone: bucket.scored > 0 ? bucket.sum / bucket.scored : null,
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

// Fewer scored posts than this and a day's tone is mostly noise, so it is not stored.
export const MIN_SCORED_FOR_TONE = 5;
