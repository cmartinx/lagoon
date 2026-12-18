import { getJson, sleep } from '@/lib/sentiment/providers/http';
import type { SearchResult, SearchWindow, SocialPost, SocialProvider } from '@/lib/sentiment/types';

// StockTwits: market chatter organised by ticker, and authors can tag a post Bullish or Bearish, which
// beats any word list. Its public stream endpoint has worked without a key, but StockTwits closed new
// API registrations years ago and does not document this access, so it may stop working at any time.
// Only the most recent messages are reachable, so it is used for live recording, not the backfill.
// Off unless LAGOON_STOCKTWITS=on.

interface StreamResponse {
  cursor?: { more?: boolean; max?: number };
  messages?: Array<{ id: number; body?: string; created_at?: string; entities?: { sentiment?: { basic?: string } | null } }>;
}

export const stocktwitsProvider: SocialProvider = {
  id: 'stocktwits',
  label: 'StockTwits',
  supportsHistory: false,
  costNote: 'Free but unofficial: undocumented public endpoint, recent messages only. Opt in with LAGOON_STOCKTWITS=on.',
  configured: () => process.env.LAGOON_STOCKTWITS === 'on',

  // Terms here are tickers without the $.
  async search(symbols: string[], window: SearchWindow): Promise<SearchResult> {
    const posts: SocialPost[] = [];
    for (const symbol of symbols) {
      let max: number | undefined;
      for (let page = 0; page < 5 && posts.length < window.limit; page += 1) {
        const url = `https://api.stocktwits.com/api/2/streams/symbol/${encodeURIComponent(symbol)}.json${max ? `?max=${max}` : ''}`;
        const response = await getJson<StreamResponse>(url);
        let older = false;
        for (const message of response.messages ?? []) {
          const created = Date.parse(message.created_at ?? '');
          if (Number.isNaN(created)) continue;
          if (created < window.since.getTime()) older = true;
          if (created < window.since.getTime() || created >= window.until.getTime()) continue;
          const basic = message.entities?.sentiment?.basic;
          posts.push({
            id: `${symbol}:${message.id}`,
            text: message.body ?? '',
            createdAt: created,
            label: basic === 'Bullish' ? 'bullish' : basic === 'Bearish' ? 'bearish' : undefined,
          });
        }
        if (older || !response.cursor?.more) break;
        max = response.cursor.max;
        await sleep(1000);
      }
    }
    return { posts };
  },
};
