import type { DataSourceResult } from '@/lib/data-sources/types';

export interface SearchResult {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  subtitle?: string;
  link?: string;
  score: number;
  location?: { lat: number; lng: number };
}

function textScore(value: string, query: string): number {
  const haystack = value.toLowerCase();
  const needle = query.toLowerCase();
  if (!haystack.includes(needle)) return 0;

  if (haystack === needle) return 1;
  if (haystack.startsWith(needle)) return 0.85;
  return 0.65;
}

function collectNews(sourceId: string, sourceName: string, result: DataSourceResult, query: string): SearchResult[] {
  const data = Array.isArray(result.data) ? result.data : [];

  return data.reduce<SearchResult[]>((acc, item, idx) => {
      const row = item as Record<string, unknown>;
      const title = String(row.title ?? row.question ?? row.name ?? 'Untitled');
      const subtitle = String(row.source ?? row.domain ?? row.country ?? row.event_type ?? '');
      const score = Math.max(textScore(title, query), textScore(subtitle, query));
      if (score === 0) return acc;

      acc.push({
        id: `${sourceId}-${idx}-${title}`,
        sourceId,
        sourceName,
        title,
        subtitle: subtitle || undefined,
        link: typeof row.link === 'string' ? row.link : typeof row.url === 'string' ? row.url : undefined,
        score,
      });
      return acc;
    }, []);
}

function collectGeo(sourceId: string, sourceName: string, result: DataSourceResult, query: string): SearchResult[] {
  const features = result.geoFeatures?.features ?? [];

  return features.reduce<SearchResult[]>((acc, feature, idx) => {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const title = String(props.title ?? props.place ?? props.name ?? props.eventType ?? 'Event');
      const subtitle = String(props.country ?? props.location ?? props.sourceId ?? '');
      const score = Math.max(textScore(title, query), textScore(subtitle, query));
      if (score === 0) return acc;

      const coordinates =
        feature.geometry.type === 'Point'
          ? feature.geometry.coordinates
          : feature.geometry.type === 'Polygon'
            ? feature.geometry.coordinates[0]?.[0]
            : null;

      const location =
        coordinates && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number'
          ? { lng: coordinates[0], lat: coordinates[1] }
          : undefined;

      acc.push({
        id: `${sourceId}-geo-${idx}`,
        sourceId,
        sourceName,
        title,
        subtitle: subtitle || undefined,
        score,
        location,
      });
      return acc;
    }, []);
}

export function runUnifiedSearch(
  query: string,
  dataset: Array<{ sourceId: string; sourceName: string; result: DataSourceResult | null }>,
): SearchResult[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const results = dataset.flatMap(({ sourceId, sourceName, result }) => {
    if (!result) return [];
    return [
      ...collectNews(sourceId, sourceName, result, normalized),
      ...collectGeo(sourceId, sourceName, result, normalized),
    ];
  });

  return results.sort((a, b) => b.score - a.score).slice(0, 50);
}
