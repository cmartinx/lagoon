// Checks for the research engine: run with `npm run test:research`.
import assert from 'node:assert/strict';

process.env.LAGOON_DB_PATH = ':memory:';

import { runEventStudy, type DailyClose, type StudyEvent } from '@/lib/research/event-study';
import { getDb } from '@/lib/research/db';
import { featureToEvent, insertEvents, recordSourceResult, upsertDailyPrices } from '@/lib/research/recorder';
import { loadEvents, loadPrices, loadSummary } from '@/lib/research/queries';

function rng(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

// Weekday closes following a random walk with no drift.
function randomWalk(days: number, seed: number): DailyClose[] {
  const random = rng(seed);
  const out: DailyClose[] = [];
  let price = 100;
  const date = new Date(Date.UTC(2020, 0, 1));
  while (out.length < days) {
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      const shock = (random() + random() + random() + random() - 2) * 0.012;
      price *= 1 + shock;
      out.push({ day: date.toISOString().slice(0, 10), close: price });
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return out;
}

function eventsEvery(prices: DailyClose[], step: number, hourUtc: number): StudyEvent[] {
  const events: StudyEvent[] = [];
  for (let i = 30; i < prices.length - 30; i += step) {
    events.push({ id: `e${i}`, title: `event ${i}`, time: Date.parse(`${prices[i].day}T${String(hourUtc).padStart(2, '0')}:00:00Z`) });
  }
  return events;
}

// 1. No planted effect: nothing should look significant.
{
  const prices = randomWalk(1500, 7);
  const result = runEventStudy(eventsEvery(prices, 23, 10), prices, { clusterDays: 0 });
  assert.ok(result.eventsUsed >= 50, 'enough events');
  for (const row of [...result.reaction, ...result.tradable]) {
    assert.ok((row.placeboP ?? 1) > 0.01, `null case flagged at horizon ${row.horizon}: p=${row.placeboP}`);
  }
  console.log('ok  null case stays quiet');
}

// 2. A same-day jump shows up as a reaction but leaves nothing to trade afterwards.
{
  const prices = randomWalk(1500, 11);
  const events = eventsEvery(prices, 23, 10);
  const dayIndex = new Map(prices.map((row, index) => [row.day, index]));
  for (const event of events) {
    const index = dayIndex.get(new Date(event.time).toISOString().slice(0, 10))!;
    // +3% on the event day's close, carried forward.
    for (let i = index; i < prices.length; i += 1) prices[i] = { ...prices[i], close: prices[i].close * 1.03 };
  }
  const result = runEventStudy(events, prices, { clusterDays: 0 });
  const reaction1 = result.reaction.find((row) => row.horizon === 1)!;
  const tradable5 = result.tradable.find((row) => row.horizon === 5)!;
  assert.ok(reaction1.meanAbnormal > 0.02 && (reaction1.placeboP ?? 1) < 0.01, 'reaction detected');
  assert.ok(Math.abs(tradable5.meanAbnormal) < 0.01, `no tradable leftover, got ${tradable5.meanAbnormal}`);
  console.log('ok  instant jump: seen as reaction, not as tradable');
}

// 3. A slow drift after the event is tradable and detected.
{
  const prices = randomWalk(1500, 19);
  const events = eventsEvery(prices, 23, 10);
  const dayIndex = new Map(prices.map((row, index) => [row.day, index]));
  for (const event of events) {
    const index = dayIndex.get(new Date(event.time).toISOString().slice(0, 10))!;
    for (let step = 1; step <= 5; step += 1) {
      for (let i = index + step; i < prices.length; i += 1) prices[i] = { ...prices[i], close: prices[i].close * 1.006 };
    }
  }
  const result = runEventStudy(events, prices, { clusterDays: 0 });
  const tradable5 = result.tradable.find((row) => row.horizon === 5)!;
  assert.ok(tradable5.meanAbnormal > 0.02 && (tradable5.placeboP ?? 1) < 0.01, `drift detected, got ${tradable5.meanAbnormal}`);
  console.log('ok  post-event drift: detected as tradable');
}

// 4. An event after the close cannot use that day's close.
{
  const prices = randomWalk(200, 3);
  const day = prices[100].day;
  const before = runEventStudy([{ id: 'a', title: 'a', time: Date.parse(`${day}T10:00:00Z`) }], prices);
  const after = runEventStudy([{ id: 'b', title: 'b', time: Date.parse(`${day}T22:30:00Z`) }], prices);
  assert.equal(before.sample[0].entryDay, prices[100].day);
  assert.equal(after.sample[0].entryDay, prices[101].day);
  console.log('ok  late events enter at the next close');
}

// 5. Clustering and small-sample warning.
{
  const prices = randomWalk(300, 5);
  const base = Date.parse(`${prices[100].day}T10:00:00Z`);
  const result = runEventStudy(
    [0, 1, 2, 40].map((offset, index) => ({ id: `c${index}`, title: 'c', time: base + offset * 86_400_000 })),
    prices,
    { clusterDays: 5 },
  );
  assert.equal(result.eventsClustered, 2);
  assert.equal(result.eventsUsed, 2);
  assert.ok(result.warnings.some((warning) => warning.startsWith('Only 2 events')));
  console.log('ok  bursts are folded, small samples are flagged');
}

// 6. Store: first_seen is written once and never moved; samples are refused.
{
  getDb();
  const quake = (id: string, magnitude: number): GeoJSON.Feature => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [56.4, 26.5] },
    properties: { layerId: 'earthquakes', sourceId: 'usgs-earthquakes', title: `M${magnitude}`, magnitude, time: 1_700_000_000_000 },
  });
  assert.equal(recordSourceResult('usgs-earthquakes', [quake('q1', 6.1), quake('q2', 3.0)], 1_700_000_600_000), 1);
  assert.equal(recordSourceResult('usgs-earthquakes', [quake('q1', 6.1)], 1_800_000_000_000), 0);
  const stored = loadEvents({ layer: 'earthquakes' });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].time, 1_700_000_600_000, 'first_seen unchanged by a later sighting');

  const sample: GeoJSON.Feature = {
    type: 'Feature',
    id: 's1',
    geometry: { type: 'Point', coordinates: [0, 0] },
    properties: { layerId: 'conflicts', sourceId: 'conflicts-static', title: 'sample' },
  };
  assert.equal(featureToEvent(sample, Date.now()), null);

  // Six conflict reports beside Hormuz flip it to disrupted exactly once.
  const reports: GeoJSON.Feature[] = Array.from({ length: 6 }, (_, index) => ({
    type: 'Feature',
    id: `g${index}`,
    geometry: { type: 'Point', coordinates: [56.4 + index * 0.05, 26.5] },
    properties: { layerId: 'gdelt-conflict', sourceId: 'gdelt', title: `report ${index}` },
  }));
  recordSourceResult('gdelt', reports, 1_700_001_000_000);
  recordSourceResult('gdelt', reports, 1_700_002_000_000);
  const changes = loadEvents({ layer: 'chokepoint-disrupted' });
  assert.equal(changes.length, 1);
  assert.equal(loadEvents({ layer: 'earthquakes', nearChokepoint: 'hormuz' }).length, 1);
  assert.equal(loadEvents({ layer: 'earthquakes', nearChokepoint: 'panama' }).length, 0);

  insertEvents([{ id: 'earthquakes:old', layer: 'earthquakes', source: 'usgs-archive', title: 'old', lat: 0, lng: 0, magnitude: 7, eventTime: 1, firstSeen: 1, backfilled: true }]);
  assert.equal(loadEvents({ layer: 'earthquakes', includeBackfilled: false }).length, 1);
  assert.equal(loadEvents({ layer: 'earthquakes' }).length, 2);

  upsertDailyPrices('BZ=F', [{ day: '2026-01-02', close: 70 }, { day: '2026-01-02', close: 71 }]);
  assert.deepEqual(loadPrices('BZ=F'), [{ day: '2026-01-02', close: 71 }]);
  assert.equal(loadSummary().layers.find((row) => row.layer === 'earthquakes')?.count, 2);
  console.log('ok  store keeps first-seen, refuses samples, tracks status changes');
}

console.log('\nall research checks passed');
