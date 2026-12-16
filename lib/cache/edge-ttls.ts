const DEFAULT_EDGE_CACHE = 'public, s-maxage=30, stale-while-revalidate=60';

export const EDGE_CACHE_HEADERS: Record<string, string> = {
  flights: 'public, s-maxage=15, stale-while-revalidate=30',
  scanners: 'public, s-maxage=30, stale-while-revalidate=60',
  polymarket: 'public, s-maxage=30, stale-while-revalidate=60',
  conflicts: 'public, s-maxage=300, stale-while-revalidate=600',
  fires: 'public, s-maxage=300, stale-while-revalidate=600',
  cameras: 'public, s-maxage=300, stale-while-revalidate=600',
  'air-quality': 'public, s-maxage=300, stale-while-revalidate=900',
  'news/rss': 'public, s-maxage=300, stale-while-revalidate=600',
  'service-status': 'public, s-maxage=300, stale-while-revalidate=600',
  'cyber-threats': 'public, s-maxage=1800, stale-while-revalidate=3600',
  satellite: 'public, s-maxage=3600, stale-while-revalidate=7200',
  'ai-brief': 'public, s-maxage=1800, stale-while-revalidate=3600',
  'dot-cameras/catalog': 'public, s-maxage=21600, stale-while-revalidate=43200',
  'travel-advisories': 'public, s-maxage=43200, stale-while-revalidate=86400',
  sanctions: 'public, s-maxage=86400, stale-while-revalidate=172800',
  'data/static': 'public, max-age=604800, immutable',
};

const SOURCE_TO_CACHE_KEY: Record<string, string> = {
  opensky: 'flights',
  polymarket: 'polymarket',
  acled: 'conflicts',
  'nasa-firms': 'fires',
  cameras: 'cameras',
  'cyber-threats': 'cyber-threats',
  'rss-feeds': 'news/rss',
  'service-status': 'service-status',
  'travel-advisories': 'travel-advisories',
  ofac: 'sanctions',
  satellite: 'satellite',
};

export function getEdgeCacheHeader(cacheKey: string, fallback = DEFAULT_EDGE_CACHE): string {
  return EDGE_CACHE_HEADERS[cacheKey] ?? fallback;
}

export function getEdgeCacheHeaderForSource(sourceId: string, fallback = DEFAULT_EDGE_CACHE): string {
  return getEdgeCacheHeader(SOURCE_TO_CACHE_KEY[sourceId] ?? sourceId, fallback);
}
