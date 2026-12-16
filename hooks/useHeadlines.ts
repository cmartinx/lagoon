'use client';

import { useMemo } from 'react';

import { useDataSource } from '@/hooks/useDataSource';
import { mergeHeadlines, type Headline } from '@/lib/news/related';

// All headlines currently loaded from the news sources, de-duplicated.
export function useHeadlines(): Headline[] {
  const gdelt = useDataSource<Parameters<typeof mergeHeadlines>[0]>('gdelt');
  const rss = useDataSource<Parameters<typeof mergeHeadlines>[1]>('rss-feeds');
  return useMemo(() => mergeHeadlines(gdelt.data, rss.data), [gdelt.data, rss.data]);
}
