import { getJson, sleep } from '@/lib/sentiment/providers/http';
import type { SearchResult, SearchWindow, SocialPost, SocialProvider } from '@/lib/sentiment/types';

// X (Twitter): the biggest market-chatter network, and the only one here that costs money. Off until
// X_BEARER_TOKEN is set. As of December 2026 X sells API access pay-per-use (about $0.005 per post read,
// $0.005–0.01 per count request); check developer.x.com before relying on these numbers.
//
// To keep a bill from surprising anyone:
//   - Volume comes from the counts endpoint, one cheap request per window, not from reading posts.
//   - Tone reads a small sample of posts per day, and every run stops at X_MAX_POSTS (default 1,000
//     posts, roughly $5) across all topics.
// Windows older than seven days need full-archive search, which X may not include in every plan; if X
// refuses, the error says so and the backfill moves on.

const API = 'https://api.x.com/2';
const RECENT_LIMIT_MS = 7 * 24 * 60 * 60_000;

interface XSearchResponse {
  data?: Array<{ id: string; text: string; created_at?: string }>;
  meta?: { next_token?: string; result_count?: number };
}

interface XCountsResponse {
  data?: Array<{ start: string; end: string; tweet_count: number }>;
  meta?: { next_token?: string; total_tweet_count?: number };
}

let postsReadThisRun = 0;
export function xPostsReadThisRun() {
  return postsReadThisRun;
}

function budget(): number {
  const value = Number(process.env.X_MAX_POSTS ?? 1000);
  return Number.isFinite(value) && value >= 0 ? value : 1000;
}

function headers() {
  return { Authorization: `Bearer ${process.env.X_BEARER_TOKEN}` };
}

// X search syntax supports OR natively, so one query covers every term.
export function buildXQuery(terms: string[]): string {
  const joined = terms.length === 1 ? terms[0] : `(${terms.join(' OR ')})`;
  return `${joined} lang:en -is:retweet`;
}

export const xProvider: SocialProvider = {
  id: 'x',
  label: 'X',
  supportsHistory: true,
  costNote: 'Paid, pay-per-use. Needs X_BEARER_TOKEN; capped at X_MAX_POSTS posts read per run.',
  configured: () => Boolean(process.env.X_BEARER_TOKEN),

  async search(terms: string[], window: SearchWindow): Promise<SearchResult> {
    if (!process.env.X_BEARER_TOKEN) throw new Error('X_BEARER_TOKEN is not set');
    const query = buildXQuery(terms);
    const archive = Date.now() - window.since.getTime() > RECENT_LIMIT_MS;
    const range = {
      start_time: window.since.toISOString(),
      end_time: new Date(Math.min(window.until.getTime(), Date.now() - 15_000)).toISOString(),
    };

    // Volume: one count request per window.
    const counts = await getJson<XCountsResponse>(
      `${API}/tweets/counts/${archive ? 'all' : 'recent'}?${new URLSearchParams({ query, granularity: 'day', ...range })}`,
      headers(),
    );
    const totalMatches = counts.meta?.total_tweet_count ?? counts.data?.reduce((sum, row) => sum + row.tweet_count, 0);

    // Tone: a capped sample.
    const posts: SocialPost[] = [];
    let next: string | undefined;
    const want = Math.min(window.limit, Math.max(0, budget() - postsReadThisRun));
    while (posts.length < want) {
      const params = new URLSearchParams({
        query,
        ...range,
        max_results: String(Math.max(10, Math.min(archive ? 500 : 100, want - posts.length))),
        'tweet.fields': 'created_at',
      });
      if (next) params.set('next_token', next);
      const page = await getJson<XSearchResponse>(`${API}/tweets/search/${archive ? 'all' : 'recent'}?${params}`, headers());
      for (const item of page.data ?? []) {
        const created = Date.parse(item.created_at ?? '');
        if (!Number.isNaN(created)) posts.push({ id: item.id, text: item.text, createdAt: created });
      }
      postsReadThisRun += page.data?.length ?? 0;
      next = page.meta?.next_token;
      if (!next || !page.data?.length) break;
      // Full-archive search allows one request per second.
      await sleep(1100);
    }

    return { posts, totalMatches };
  },
};
