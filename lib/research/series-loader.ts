import { INSTRUMENTS } from '@/lib/markets/instruments';
import type { NamedSeries } from '@/lib/research/correlation';
import { listSeries, loadPrices, loadSeries } from '@/lib/research/queries';
import { NEWS_TOPICS, topicSeriesName } from '@/lib/research/topics';
import { STREAMS } from '@/lib/streams/catalog';

// Everything Lagoon holds as a daily series: instrument closes, news coverage by topic, and the public
// data streams (rates, credit, liquidity, positioning, inventories).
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

  return out;
}
