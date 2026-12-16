import { ensureFeatureCollection, makePointFeature } from '@/lib/data-sources/helpers';
import { GDELT_ARTICLES_URL, GDELT_FEEDS, type GdeltFeedConfig } from '@/lib/data/gdelt-feeds';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface RawGdeltArticle {
  title?: string;
  url?: string;
  domain?: string;
  seendate?: string;
  sourcecountry?: string;
  socialimage?: string;
  tone?: number | string;
}

interface RawGdeltArticlesResponse {
  articles?: RawGdeltArticle[];
}

interface RawGeoFeature {
  id?: string | number;
  geometry?: {
    type?: string;
    coordinates?: unknown[];
  };
  properties?: Record<string, unknown>;
}

interface RawGdeltGeoResponse {
  features?: RawGeoFeature[];
}

export interface NewsArticle {
  id: string;
  title: string;
  url: string;
  source: string;
  country: string;
  imageUrl?: string;
  timestamp: string;
  tone?: number;
}

export interface GdeltGeoFetchResult {
  geo: GeoJSON.FeatureCollection;
  meta: {
    counts: Record<string, number>;
    errors: string[];
    fetchedAt: string;
  };
}

function asIsoTimestamp(input: unknown): string {
  const raw = typeof input === 'string' ? input : '';
  const direct = Date.parse(raw);
  if (!Number.isNaN(direct)) return new Date(direct).toISOString();

  const compact = raw.replace(/[^0-9]/g, '');
  if (compact.length >= 14) {
    const year = compact.slice(0, 4);
    const month = compact.slice(4, 6);
    const day = compact.slice(6, 8);
    const hh = compact.slice(8, 10);
    const mm = compact.slice(10, 12);
    const ss = compact.slice(12, 14);
    const parsed = Date.parse(`${year}-${month}-${day}T${hh}:${mm}:${ss}Z`);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }

  return nowIso();
}

function normalizeArticle(article: RawGdeltArticle, index: number): NewsArticle {
  const title = String(article.title ?? '').trim() || 'Untitled';
  const url = String(article.url ?? '').trim();
  return {
    id: `gdelt-article-${index}-${(url || title).slice(0, 96)}`,
    title,
    url,
    source: String(article.domain ?? article.sourcecountry ?? 'GDELT').trim() || 'GDELT',
    country: String(article.sourcecountry ?? '').trim() || 'Unknown',
    imageUrl: String(article.socialimage ?? '').trim() || undefined,
    timestamp: asIsoTimestamp(article.seendate),
    tone: Number.isFinite(toNumber(article.tone, Number.NaN)) ? toNumber(article.tone, Number.NaN) : undefined,
  };
}

export async function fetchGdeltArticles(): Promise<NewsArticle[]> {
  const payload = await fetchJson<RawGdeltArticlesResponse>(GDELT_ARTICLES_URL, undefined, 20_000);
  const rows = Array.isArray(payload.articles) ? payload.articles : [];
  return rows.map(normalizeArticle);
}

function normalizeGeoFeature(
  feature: RawGeoFeature,
  feed: GdeltFeedConfig,
  index: number,
): GeoJSON.Feature | null {
  if (feature.geometry?.type !== 'Point') return null;
  const coordinates = Array.isArray(feature.geometry.coordinates) ? feature.geometry.coordinates : [];
  const lng = toNumber(coordinates[0], Number.NaN);
  const lat = toNumber(coordinates[1], Number.NaN);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const properties = feature.properties ?? {};
  const title = String(properties.name ?? properties.title ?? properties.EventText ?? feed.label).trim() || feed.label;
  const snippet = String(properties.snippet ?? properties.description ?? properties.URL ?? '').trim();
  const articleUrl = String(properties.url ?? properties.URL ?? '').trim();
  const tone = toNumber(properties.tone ?? properties.Tone ?? properties.avgTone, Number.NaN);

  return makePointFeature(String(feature.id ?? `${feed.id}-${index}`), lng, lat, {
    layerId: feed.layerId,
    sourceId: feed.id,
    feedType: feed.key,
    feedLabel: feed.label,
    color: feed.color,
    value: Math.max(1, Math.abs(toNumber(properties.value, 1))),
    title,
    snippet,
    articleUrl,
    sourceUrl: articleUrl,
    tone: Number.isFinite(tone) ? tone : undefined,
    locationName: String(properties.name ?? properties.location ?? properties.country ?? '').trim(),
    timestamp: asIsoTimestamp(properties.seendate ?? properties.seenDate ?? properties.datetime ?? properties.date),
    latitude: lat,
    longitude: lng,
  });
}

export async function fetchMergedGdeltGeoFeeds(): Promise<GdeltGeoFetchResult> {
  const feeds = Object.values(GDELT_FEEDS);

  const settled = await Promise.allSettled(
    feeds.map(async (feed) => {
      const payload = await fetchJson<RawGdeltGeoResponse>(feed.url, undefined, 20_000);
      const rawFeatures = Array.isArray(payload.features) ? payload.features : [];
      const features = rawFeatures
        .map((feature, index) => normalizeGeoFeature(feature, feed, index))
        .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

      return {
        feed,
        features,
      };
    }),
  );

  const counts: Record<string, number> = {};
  const errors: string[] = [];
  const merged: GeoJSON.Feature[] = [];

  settled.forEach((result, index) => {
    const feed = feeds[index];
    if (result.status === 'fulfilled') {
      const rows = result.value.features.slice(0, 500);
      counts[feed.id] = rows.length;
      merged.push(...rows);
      return;
    }

    counts[feed.id] = 0;
    const message = result.reason instanceof Error ? result.reason.message : 'Unknown fetch error';
    errors.push(`${feed.id}: ${message}`);
  });

  return {
    geo: ensureFeatureCollection(merged),
    meta: {
      counts,
      errors,
      fetchedAt: nowIso(),
    },
  };
}
