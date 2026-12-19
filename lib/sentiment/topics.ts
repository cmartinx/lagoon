import { NEWS_TOPICS } from '@/lib/research/topics';

// What to search social networks for. Same ids as the news topics so the two can be compared side by
// side. Each term is searched on its own (Bluesky's search does not reliably support OR) and results
// are merged, so keep terms specific: a broad term floods the sample with unrelated posts.

export interface SocialTopic {
  id: string;
  label: string;
  terms: string[];
  // Tickers for networks organised by symbol (StockTwits). ETFs stand in for futures.
  cashtags: string[];
}

const TERMS: Record<string, string[]> = {
  hormuz: ['"strait of hormuz"', 'hormuz'],
  'red-sea': ['"red sea" shipping', 'houthi'],
  suez: ['"suez canal"'],
  malacca: ['"strait of malacca"'],
  panama: ['"panama canal"'],
  'black-sea': ['"black sea" grain', '"black sea" shipping'],
  'taiwan-strait': ['"taiwan strait"'],
  'oil-supply': ['"oil price"', '"crude oil"', 'opec'],
  lng: ['lng', '"natural gas" price'],
  sanctions: ['sanctions oil', 'sanctions russia'],
  tariffs: ['tariffs', 'tariff'],
  'missile-strike': ['"missile strike"', '"drone strike"'],
  earthquake: ['earthquake'],
  drought: ['drought crops', '"crop failure"'],
};

const CASHTAGS: Record<string, string[]> = {
  hormuz: ['USO'],
  'red-sea': ['ZIM'],
  'oil-supply': ['USO', 'XLE'],
  lng: ['UNG', 'LNG'],
  'missile-strike': ['ITA'],
  drought: ['WEAT', 'CORN'],
};

export const SOCIAL_TOPICS: SocialTopic[] = NEWS_TOPICS.filter((topic) => TERMS[topic.id]).map((topic) => ({
  id: topic.id,
  label: topic.label,
  terms: TERMS[topic.id],
  cashtags: CASHTAGS[topic.id] ?? [],
}));

export type SocialMeasure = 'volume' | 'tone';

export function socialSeriesName(providerId: string, topicId: string, measure: SocialMeasure): string {
  return `social:${providerId}:${topicId}:${measure}`;
}

export function parseSocialSeriesName(name: string): { providerId: string; topicId: string; measure: SocialMeasure } | null {
  const match = /^social:([^:]+):([^:]+):(volume|tone)$/.exec(name);
  return match ? { providerId: match[1], topicId: match[2], measure: match[3] as SocialMeasure } : null;
}
