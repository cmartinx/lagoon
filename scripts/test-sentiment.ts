// Checks for social sentiment: run with `npm run test:sentiment`. All data here is synthetic; no network.
import assert from 'node:assert/strict';

process.env.LAGOON_DB_PATH = ':memory:';

import { scanCorrelations, transform } from '@/lib/research/correlation';
import { upsertDailyPrices, upsertSeries } from '@/lib/research/recorder';
import { listSeries, loadSeries } from '@/lib/research/queries';
import { loadAllSeries } from '@/lib/research/series-loader';
import { aggregateDaily } from '@/lib/sentiment/aggregate';
import { collectDay, finishedDays } from '@/lib/sentiment/collect';
import { scoreText } from '@/lib/sentiment/lexicon';
import { buildXQuery } from '@/lib/sentiment/providers/x';
import { parseSocialSeriesName, SOCIAL_TOPICS, socialSeriesName } from '@/lib/sentiment/topics';
import type { SearchWindow, SocialPost, SocialProvider } from '@/lib/sentiment/types';

function fakeProvider(id: string, make: (window: SearchWindow) => SocialPost[], total?: number): SocialProvider {
  return {
    id,
    label: id,
    supportsHistory: true,
    costNote: 'test',
    configured: () => true,
    search: async (_terms, window) => ({ posts: make(window), totalMatches: total }),
  };
}

async function main() {
  // 1. The lexicon reads direction, negation and emoji, and stays quiet on neutral text.
  {
    assert.ok(scoreText('Oil rally continues, very bullish 🚀')! > 0.5);
    assert.ok(scoreText('Tanker attacked, shipping disrupted, prices could crash')! < -0.5);
    assert.ok(scoreText('This is not bullish at all')! < 0, 'negation flips');
    assert.equal(scoreText('The meeting is on Tuesday at noon'), null, 'neutral text is unscored');
    assert.equal(scoreText('see https://example.com/crash-report'), null, 'links are ignored');
    console.log('ok  lexicon: direction, negation, emoji, neutral');
  }

  // 2. Daily aggregation: author labels win, duplicates count once, unscored posts do not dilute tone.
  {
    const at = (day: string, hour: number) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
    const posts: SocialPost[] = [
      { id: 'a', text: 'crash incoming', createdAt: at('2026-01-05', 3), label: 'bullish' },
      { id: 'a', text: 'crash incoming', createdAt: at('2026-01-05', 3), label: 'bullish' },
      { id: 'b', text: 'nothing to see here', createdAt: at('2026-01-05', 23) },
      { id: 'c', text: 'bearish', createdAt: at('2026-01-06', 0) },
    ];
    const daily = aggregateDaily(posts, new Map([['2026-01-07', 42]]));
    assert.equal(daily.length, 3);
    assert.deepEqual(daily[0], { day: '2026-01-05', posts: 2, volume: 2, scored: 1, tone: 1 });
    assert.ok(daily[1].tone! < 0);
    assert.equal(daily[2].volume, 42, 'network totals fill days with no sample');
    console.log('ok  aggregation: labels, duplicates, UTC days, totals');
  }

  // 3. Series names round-trip, every topic has search terms, and X gets one OR query.
  {
    const name = socialSeriesName('bluesky', 'red-sea', 'tone');
    assert.deepEqual(parseSocialSeriesName(name), { providerId: 'bluesky', topicId: 'red-sea', measure: 'tone' });
    assert.equal(parseSocialSeriesName('news:red-sea'), null);
    assert.ok(SOCIAL_TOPICS.length >= 10 && SOCIAL_TOPICS.every((topic) => topic.terms.length > 0));
    assert.equal(buildXQuery(['"crude oil"', 'opec']), '("crude oil" OR opec) lang:en -is:retweet');
    assert.deepEqual(finishedDays(2, new Date('2026-03-01T12:00:00Z')), ['2026-02-27', '2026-02-28']);
    console.log('ok  naming, topics, X query, finished days only');
  }

  // 4. collectDay stores volume and tone, drops a capped sample's volume, and ignores posts outside the day.
  {
    const topic = SOCIAL_TOPICS.find((item) => item.id === 'oil-supply')!;
    const few = fakeProvider('fake', (window) => [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, text: 'oil rally, bullish', createdAt: window.since.getTime() + i * 1000 })),
      { id: 'late', text: 'crash crash crash', createdAt: window.until.getTime() + 1000 },
    ]);
    const outcome = await collectDay(few, topic, '2026-02-10');
    assert.equal(outcome.sampled, 6, 'the post after midnight is left out');
    assert.equal(outcome.volume, 6);
    assert.ok(outcome.tone! > 0.5);
    assert.deepEqual(loadSeries(socialSeriesName('fake', 'oil-supply', 'volume')), [{ day: '2026-02-10', value: 6 }]);

    const capped = fakeProvider('capped', (window) =>
      Array.from({ length: window.limit }, (_, i) => ({ id: `q${i}`, text: 'bearish', createdAt: window.since.getTime() + i })),
    );
    const cappedOutcome = await collectDay(capped, topic, '2026-02-10', 50);
    assert.equal(cappedOutcome.volume, null, 'a capped sample is not a volume');
    assert.ok(cappedOutcome.tone! < 0);

    const cutShort: SocialProvider = { ...few, id: 'cutshort', search: async (terms, window) => ({ ...(await few.search(terms, window)), truncated: true }) };
    assert.equal((await collectDay(cutShort, topic, '2026-02-10')).volume, null, 'a search cut short for one term is not a volume');

    const totalled = fakeProvider('totalled', (window) => [{ id: 'x', text: 'bullish', createdAt: window.since.getTime() }], 1234);
    assert.equal((await collectDay(totalled, topic, '2026-02-10')).volume, 1234, 'network total wins');
    assert.equal((await collectDay(totalled, topic, '2026-02-10')).tone, null, 'too few scored posts: no tone stored');
    console.log('ok  collect: volume, cap, totals, day boundary, minimum sample');
  }

  // 5. Stored social series reach the scanner with the right kind, and a planted lead is found.
  {
    const days: string[] = [];
    const date = new Date(Date.UTC(2023, 0, 2));
    while (days.length < 400) {
      if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) days.push(date.toISOString().slice(0, 10));
      date.setUTCDate(date.getUTCDate() + 1);
    }
    let state = 99;
    const random = () => {
      state = (state * 1664525 + 1013904223) % 4294967296;
      return state / 4294967296 - 0.5;
    };
    const tone = days.map(() => random() * 0.8);
    // Brent's return tomorrow follows today's tone surprise, plus noise.
    let price = 80;
    const closes = days.map((day, i) => {
      if (i > 0) price *= Math.exp(0.02 * tone[i - 1] + 0.004 * random());
      return { day, close: price };
    });
    upsertDailyPrices('BZ=F', closes);
    upsertSeries(
      socialSeriesName('bluesky', 'oil-supply', 'tone'),
      days.map((day, i) => ({ day, value: tone[i] })),
    );

    assert.ok(listSeries().some((row) => row.name === 'social:bluesky:oil-supply:tone'));
    const series = loadAllSeries();
    const social = series.find((item) => item.id === 'social:bluesky:oil-supply:tone')!;
    assert.equal(social.kind, 'sentiment');
    assert.equal(social.label, 'Bluesky tone: Oil supply');

    // Tone keeps its sign through the transform (no log of a negative number).
    const transformed = transform({
      id: 't',
      label: 't',
      kind: 'sentiment',
      points: days.slice(0, 30).map((day) => ({ day, value: -0.5 })),
    });
    assert.ok([...transformed.values()].every((value) => Number.isFinite(value) && Math.abs(value) < 1e-12));

    const result = scanCorrelations(series.filter((item) => item.id === social.id || item.id === 'brent'));
    const lead = result.leads.find((row) => row.a === social.id && row.b === 'brent');
    assert.ok(lead && lead.lag === 1 && lead.r > 0.3, `planted lead found, got ${JSON.stringify(result.leads[0])}`);
    console.log('ok  scanner: social tone loaded as sentiment, planted one-day lead found');
  }

  console.log('\nall sentiment checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
