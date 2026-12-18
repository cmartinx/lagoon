import { INSTRUMENTS } from '@/lib/markets/instruments';
import { listTracked } from '@/lib/prediction/tracked';
import type { NamedSeries } from '@/lib/research/correlation';
import { listSeries, loadPrices, loadSeries } from '@/lib/research/queries';
import { NEWS_TOPICS, topicSeriesName } from '@/lib/research/topics';
import { STREAMS } from '@/lib/streams/catalog';

// Everything Lagoon holds as a daily series: instrument closes, news coverage by topic, and the public
// data streams (rates, credit, liquidity, positioning, inventories), and tracked prediction-market odds.
export function loadAllSeries(): NamedSeries[] {
  const out: NamedSeries[] = [];

  for (const instrument of INSTRUMENTS) {
    const points = loadPrices(instrument.symbol).map((row) => ({ day: row.day, value: row.close }));
    if (points.length > 0) {
      out.push({ id: instrument.id, label: instrument.name, kind: 'price', points, continuous: instrument.continuous });
    }
  }

  const stored = new Set(listSeries().map((row) => row.name));
  for (const topic of NEWS_TOPICS) {
    const name = topicSeriesName(topic.id);
    if (!stored.has(name)) continue;
    out.push({ id: name, label: `News: ${topic.label}`, kind: 'attention', points: loadSeries(name) });
  }

  for (const stream of STREAMS) {
    if (!stored.has(stream.id)) continue;
    out.push({ id: stream.id, label: stream.label, kind: stream.kind, points: loadSeries(stream.id), derived: stream.derived });
  }

  const venueName = { polymarket: 'Polymarket', kalshi: 'Kalshi' } as const;
  for (const market of listTracked()) {
    if (!stored.has(market.name)) continue;
    const title = market.title.length > 80 ? `${market.title.slice(0, 79)}…` : market.title;
    out.push({ id: market.name, label: `Odds: ${title} (${venueName[market.venue]})`, kind: 'odds', points: loadSeries(market.name) });
  }

  return out;
}
