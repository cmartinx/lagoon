// News topics whose daily coverage Lagoon tracks as a series, so attention can be compared with prices.
// Queries use GDELT's search syntax: quoted phrases, OR groups in parentheses.

export interface NewsTopic {
  id: string;
  label: string;
  query: string;
}

export const NEWS_TOPICS: NewsTopic[] = [
  { id: 'hormuz', label: 'Strait of Hormuz', query: '"strait of hormuz"' },
  { id: 'red-sea', label: 'Red Sea shipping', query: '("red sea" OR "bab el-mandeb") (shipping OR tanker OR houthi)' },
  { id: 'suez', label: 'Suez Canal', query: '"suez canal"' },
  { id: 'malacca', label: 'Strait of Malacca', query: '"strait of malacca"' },
  { id: 'panama', label: 'Panama Canal', query: '"panama canal"' },
  { id: 'black-sea', label: 'Black Sea shipping', query: '"black sea" (grain OR shipping OR port)' },
  { id: 'taiwan-strait', label: 'Taiwan Strait', query: '"taiwan strait"' },
  { id: 'oil-supply', label: 'Oil supply', query: '("oil supply" OR "crude supply" OR "opec")' },
  { id: 'lng', label: 'LNG and gas supply', query: '("lng" OR "gas supply" OR "gas pipeline")' },
  { id: 'sanctions', label: 'Sanctions', query: 'sanctions' },
  { id: 'tariffs', label: 'Tariffs', query: '(tariff OR tariffs)' },
  { id: 'missile-strike', label: 'Missile and drone strikes', query: '("missile strike" OR "drone strike" OR "airstrike")' },
  { id: 'earthquake', label: 'Earthquakes', query: 'earthquake' },
  { id: 'drought', label: 'Drought and crop failure', query: '(drought OR "crop failure")' },
];

export function topicSeriesName(id: string): string {
  return `news:${id}`;
}
