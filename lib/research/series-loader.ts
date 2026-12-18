import { INSTRUMENTS } from '@/lib/markets/instruments';
import type { NamedSeries } from '@/lib/research/correlation';
import { listSeries, loadPrices, loadSeries } from '@/lib/research/queries';
import { NEWS_TOPICS, topicSeriesName } from '@/lib/research/topics';
import { PROVIDER_BY_ID } from '@/lib/sentiment/providers';
import { parseSocialSeriesName, SOCIAL_TOPICS } from '@/lib/sentiment/topics';

// Everything Lagoon holds as a daily series: instrument closes, news coverage by topic, and social
// posting volume and tone by network and topic.
export function loadAllSeries(): NamedSeries[] {
  const out: NamedSeries[] = [];

  for (const instrument of INSTRUMENTS) {
    const points = loadPrices(instrument.symbol).map((row) => ({ day: row.day, value: row.close }));
    if (points.length > 0) out.push({ id: instrument.id, label: instrument.name, kind: 'price', points });
  }

  const stored = new Set(listSeries().map((row) => row.name));
  for (const topic of NEWS_TOPICS) {
    const name = topicSeriesName(topic.id);
    if (!stored.has(name)) continue;
    out.push({ id: name, label: `News: ${topic.label}`, kind: 'attention', points: loadSeries(name) });
  }

  const topicLabels = new Map(SOCIAL_TOPICS.map((topic) => [topic.id, topic.label]));
  for (const name of [...stored].sort()) {
    const parsed = parseSocialSeriesName(name);
    if (!parsed) continue;
    const network = PROVIDER_BY_ID[parsed.providerId]?.label ?? parsed.providerId;
    const topic = topicLabels.get(parsed.topicId) ?? parsed.topicId;
    out.push({
      id: name,
      label: `${network} ${parsed.measure === 'tone' ? 'tone' : 'volume'}: ${topic}`,
      kind: parsed.measure === 'tone' ? 'sentiment' : 'attention',
      points: loadSeries(name),
    });
  }

  return out;
}
