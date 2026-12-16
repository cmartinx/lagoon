import type { NextRequest } from 'next/server';

import { TTLCache } from '@/lib/cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Finds YouTube broadcasts that are live right now for a search phrase.
// Needs YOUTUBE_API_KEY (YouTube Data API v3). Search is rationed by Google to roughly 100 calls a day
// on a default project, so results are cached and searches only run when someone asks for them.

export interface LiveVideo {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
  startedAt: string;
}

interface LiveVideoPayload {
  configured: boolean;
  query: string;
  videos: LiveVideo[];
  searchUrl: string;
  error?: string;
}

interface YouTubeSearch {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      channelTitle?: string;
      publishedAt?: string;
      liveBroadcastContent?: string;
      thumbnails?: { medium?: { url?: string }; high?: { url?: string }; default?: { url?: string } };
    };
  }>;
  error?: { message?: string };
}

const cache = new TTLCache<LiveVideo[]>();
const CACHE_MS = 20 * 60_000;
const MAX_QUERY_LENGTH = 80;

// YouTube's own results page with its "Live" filter applied, as a fallback that needs no key.
function youtubeLiveSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgJAAQ%3D%3D`;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get('q') ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH);
  if (query.length < 3) {
    return Response.json({ error: 'Query too short' }, { status: 400 });
  }

  const searchUrl = youtubeLiveSearchUrl(query);
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    return Response.json({ configured: false, query, videos: [], searchUrl } satisfies LiveVideoPayload);
  }

  const cacheKey = query.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached) {
    return Response.json({ configured: true, query, videos: cached, searchUrl } satisfies LiveVideoPayload);
  }

  try {
    const params = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      eventType: 'live',
      videoEmbeddable: 'true',
      safeSearch: 'moderate',
      order: 'viewCount',
      maxResults: '8',
      q: query,
      key,
    });
    const response = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`, {
      signal: AbortSignal.timeout(8000),
    });
    const payload = (await response.json()) as YouTubeSearch;

    if (!response.ok) {
      const message = payload.error?.message ?? `YouTube returned ${response.status}`;
      console.error('[LAGOON] live-video: search failed —', message);
      return Response.json({
        configured: true,
        query,
        videos: [],
        searchUrl,
        error: response.status === 403 ? 'YouTube search quota used up for today, or the key lacks access.' : 'YouTube search failed.',
      } satisfies LiveVideoPayload);
    }

    const videos: LiveVideo[] = (payload.items ?? [])
      .filter((item) => /^[\w-]{6,20}$/.test(item.id?.videoId ?? '') && item.snippet?.liveBroadcastContent === 'live')
      .map((item) => ({
        videoId: item.id!.videoId!,
        title: decodeEntities(item.snippet?.title ?? 'Live stream'),
        channel: decodeEntities(item.snippet?.channelTitle ?? 'Unknown channel'),
        thumbnail:
          item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.high?.url ?? item.snippet?.thumbnails?.default?.url ?? '',
        startedAt: item.snippet?.publishedAt ?? '',
      }));

    // An empty result is cached too: asking again within minutes would only burn the daily allowance.
    cache.set(cacheKey, videos, CACHE_MS);
    return Response.json({ configured: true, query, videos, searchUrl } satisfies LiveVideoPayload);
  } catch (error) {
    console.error('[LAGOON] live-video: search failed —', error instanceof Error ? error.message : error);
    return Response.json({ configured: true, query, videos: [], searchUrl, error: 'YouTube search failed.' } satisfies LiveVideoPayload);
  }
}
