'use client';

import { useCallback, useState } from 'react';

interface SearchItem {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  subtitle?: string;
  link?: string;
  score: number;
  location?: { lat: number; lng: number };
}

interface SearchResponse {
  query: string;
  count: number;
  results: SearchItem[];
}

export function useSearch() {
  const [results, setResults] = useState<SearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (query: string) => {
    const normalized = query.trim();
    if (!normalized) {
      setResults([]);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(normalized)}`);

      if (!response.ok) {
        throw new Error(`Search failed (${response.status})`);
      }

      const payload = (await response.json()) as SearchResponse;
      setResults(payload.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown search error');
    } finally {
      setLoading(false);
    }
  }, []);

  return {
    results,
    loading,
    error,
    search,
  };
}
