import { getJson, HttpError, sleep } from '@/lib/sentiment/providers/http';
import type { SearchResult, SearchWindow, SocialPost, SocialProvider } from '@/lib/sentiment/types';

// Bluesky: free, open, and searchable back to the network's start (2023). Post search runs on the public
// AppView with no account. Bluesky has at times answered unauthenticated search with 403 to shed load;
// if that happens, set BLUESKY_HANDLE and BLUESKY_APP_PASSWORD (an app password from Settings → App
// passwords, not your real password) and search goes through your own account instead.
// Volume caveat: Bluesky's user base is smaller and skews differently from X's, and it grew sharply in
// late 2024, so raw volume trends partly reflect the network's growth. The correlation scanner looks at
// surprises against the recent average, which absorbs slow growth but not sudden jumps.

const PUBLIC_APPVIEW = 'https://public.api.bsky.app';
const PDS = 'https://bsky.social';

interface SearchPostsResponse {
  cursor?: string;
  hitsTotal?: number;
  posts?: Array<{ uri?: string; indexedAt?: string; record?: { text?: string; createdAt?: string } }>;
}

let session: { token: string; expires: number } | null = null;

async function authToken(): Promise<string | null> {
  const identifier = process.env.BLUESKY_HANDLE;
  const password = process.env.BLUESKY_APP_PASSWORD;
  if (!identifier || !password) return null;
  if (session && session.expires > Date.now()) return session.token;
  const created = await getJson<{ accessJwt?: string }>(
    `${PDS}/xrpc/com.atproto.server.createSession`,
    { 'Content-Type': 'application/json' },
    { method: 'POST', body: JSON.stringify({ identifier, password }) },
  );
  if (!created.accessJwt) throw new Error('Bluesky sign-in returned no token');
  // Access tokens last a couple of hours; renew well before that.
  session = { token: created.accessJwt, expires: Date.now() + 60 * 60_000 };
  return session.token;
}

let useAuth = false;

async function searchOnce(params: URLSearchParams): Promise<SearchPostsResponse> {
  if (!useAuth) {
    try {
      return await getJson<SearchPostsResponse>(`${PUBLIC_APPVIEW}/xrpc/app.bsky.feed.searchPosts?${params}`);
    } catch (error) {
      if (!(error instanceof HttpError) || (error.status !== 401 && error.status !== 403)) throw error;
      if (!process.env.BLUESKY_HANDLE) {
        throw new Error('Bluesky refused anonymous search. Set BLUESKY_HANDLE and BLUESKY_APP_PASSWORD in .env.local.');
      }
      useAuth = true;
    }
  }
  const token = await authToken();
  return getJson<SearchPostsResponse>(`${PDS}/xrpc/app.bsky.feed.searchPosts?${params}`, { Authorization: `Bearer ${token}` });
}

export const blueskyProvider: SocialProvider = {
  id: 'bluesky',
  label: 'Bluesky',
  supportsHistory: true,
  costNote: 'Free. No key needed; an app password is the fallback if anonymous search is refused.',
  configured: () => true,

  async search(terms: string[], window: SearchWindow): Promise<SearchResult> {
    const posts: SocialPost[] = [];
    const seen = new Set<string>();
    let totalMatches: number | undefined;
    let truncated = false;
    const perTerm = Math.max(25, Math.ceil(window.limit / terms.length));

    for (const term of terms) {
      let cursor: string | undefined;
      let fetched = 0;
      do {
        const params = new URLSearchParams({
          q: term,
          sort: 'latest',
          lang: 'en',
          since: window.since.toISOString(),
          until: window.until.toISOString(),
          limit: String(Math.min(100, perTerm - fetched)),
        });
        if (cursor) params.set('cursor', cursor);
        const page = await searchOnce(params);
        // Every page of a search repeats the same total, so count it once per term, on the first page.
        if (!cursor && typeof page.hitsTotal === 'number') totalMatches = (totalMatches ?? 0) + page.hitsTotal;
        for (const item of page.posts ?? []) {
          const text = item.record?.text ?? '';
          const created = Date.parse(item.record?.createdAt ?? item.indexedAt ?? '');
          if (!item.uri || !text || Number.isNaN(created) || seen.has(item.uri)) continue;
          seen.add(item.uri);
          posts.push({ id: item.uri, text, createdAt: created });
        }
        fetched += page.posts?.length ?? 0;
        cursor = page.posts?.length ? page.cursor : undefined;
        await sleep(250);
      } while (cursor && fetched < perTerm);
      if (cursor) truncated = true;
    }

    return { posts, totalMatches, truncated };
  },
};
