// Social sentiment: posts from public social networks, scored for tone and counted by day, so that what
// people are saying can be compared with prices like any other series.

export interface SocialPost {
  id: string;
  text: string;
  createdAt: number; // ms since epoch, as reported by the network
  // Some networks let the author tag a post bullish or bearish (StockTwits). Preferred over the lexicon.
  label?: 'bullish' | 'bearish';
}

export interface SearchWindow {
  since: Date;
  until: Date;
  limit: number; // most posts to return; providers page until they reach it
}

export interface SearchResult {
  posts: SocialPost[];
  // The network's own count of matches in the window, when it gives one. Without it, volume is the
  // number of posts sampled, which is capped by `limit`.
  totalMatches?: number;
  // The search stopped at its cap for at least one term while more posts remained, so the number of
  // posts returned is a sample size, not a count of what was posted.
  truncated?: boolean;
}

export interface SocialProvider {
  id: string; // short and stable: it becomes part of series names
  label: string;
  // True when the provider can run with the environment it has (keys present, or none needed).
  configured(): boolean;
  // Whether it can answer for windows in the past, so the backfill can use it.
  supportsHistory: boolean;
  // Plain note on what using it costs, shown in logs and docs.
  costNote: string;
  search(terms: string[], window: SearchWindow): Promise<SearchResult>;
}
