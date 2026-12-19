import { loadCatalog, loadContract, venueLabel, type ContractDetail } from '@/lib/contracts/catalog';
import { gatherCameras, gatherEvents, gatherHeadlines } from '@/lib/contracts/evidence';
import { buildProfile, describeProfile, type ContractProfile } from '@/lib/contracts/profile';
import { MIN_SCORE, scoreCamera, scoreEvent, scoreHeadline, type CameraItem, type EventItem, type HeadlineItem, type Reason, type Scored, type Tier } from '@/lib/contracts/score';
import { fetchDailyCloses } from '@/lib/markets/history';
import { INSTRUMENT_BY_ID } from '@/lib/markets/instruments';
import { fetchOddsHistory, type OddsPoint } from '@/lib/prediction/history';
import { twinsFor } from '@/lib/prediction/arb';
import { matchMarkets } from '@/lib/prediction/match';
import { mid, type PredictionMarket, type Venue } from '@/lib/prediction/types';
import { listSeries, loadPrices, loadSeries } from '@/lib/research/queries';
import { NEWS_TOPICS, topicSeriesName } from '@/lib/research/topics';
import { PROVIDER_BY_ID } from '@/lib/sentiment/providers';
import { parseSocialSeriesName } from '@/lib/sentiment/topics';
import { STREAM_BY_ID } from '@/lib/streams/catalog';

// One contract, with everything Lagoon holds that bears on it, ranked by how directly each item bears
// on the contract's resolution test. Read-only: nothing here can place an order.

export interface Linked<T> extends Scored {
  item: T;
}

export interface LinkedSeries extends Scored {
  id: string;
  label: string;
  kind: 'settles' | 'input' | 'coverage' | 'social' | 'moves-with';
  points: Array<{ day: string; value: number }>;
  // Why there is no line to draw, when there is none.
  missing?: string;
}

export interface Twin {
  market: PredictionMarket;
  similarity: number;
  // True when the pair comes from the arbitrage tracker's rule-checked table.
  checked: boolean;
  cautions: string[];
}

export interface ContractIntel {
  fetchedAt: number;
  contract: ContractDetail;
  venueName: string;
  probability: number | null;
  profile: {
    reading: string;
    criterion: string;
    hasRules: boolean;
    concepts: Array<{ id: string; label: string; where: string; matched: string }>;
    places: Array<{ id: string; name: string; lat: number; lng: number; precision: string; where: string; matched: string }>;
    actors: string[];
    threshold: ContractProfile['threshold'];
    newsQuery: string | null;
  };
  history: { points: OddsPoint[]; note?: string };
  events: Array<Linked<EventItem>>;
  headlines: Array<Linked<HeadlineItem>>;
  cameras: Array<Linked<CameraItem> & { km: number; placeName: string }>;
  series: LinkedSeries[];
  twins: Twin[];
  // How many candidates were looked at and dropped, so "nothing linked" can be told from "nothing read".
  considered: { events: number; headlines: number; cameras: number };
  notes: string[];
}

function rank<T extends Scored>(rows: T[], limit: number): T[] {
  return rows.sort((a, b) => b.score - a.score).slice(0, limit);
}

function sayReasons(...reasons: Array<[string, number]>): Reason[] {
  return reasons.map(([text, points]) => ({ text, points }));
}

function seriesRow(id: string, label: string, kind: LinkedSeries['kind'], score: number, tier: Tier, why: string, points: LinkedSeries['points'], missing?: string): LinkedSeries {
  return { id, label, kind, score, tier, reasons: sayReasons([why, score]), points: points.slice(-180), missing: points.length < 2 ? missing ?? 'Not loaded yet. Run the backfill to fill it.' : undefined };
}

// Which of Lagoon's daily series belong on this contract's page.
async function linkSeries(profile: ContractProfile): Promise<LinkedSeries[]> {
  const out = new Map<string, LinkedSeries>();
  const add = (row: LinkedSeries) => {
    const existing = out.get(row.id);
    if (!existing || existing.score < row.score) out.set(row.id, row);
  };
  let stored = new Set<string>();
  try {
    stored = new Set(listSeries().map((row) => row.name));
  } catch {
    // The store is optional here: live prices still load.
  }

  const priceLevel = profile.threshold?.kind === 'price';
  const instruments: Array<{ id: string; score: number; tier: Tier; kind: LinkedSeries['kind']; why: string }> = [];
  for (const entry of profile.concepts) {
    const { concept } = entry;
    for (const id of concept.settlesOn ?? []) {
      // A price is the settlement value only when the question sets a level for it.
      if (priceLevel) instruments.push({ id, score: entry.where === 'question' ? 92 : 80, tier: 'criterion', kind: 'settles', why: `The contract sets a ${profile.threshold!.text} level on this kind of price (“${entry.matched}”). Check the rules for the exact reference price.` });
      else instruments.push({ id, score: 58, tier: 'driver', kind: 'input', why: `The underlying market for this ${concept.label.toLowerCase()} question.` });
    }
    for (const id of concept.movesWith) {
      instruments.push({ id, score: 40, tier: 'context', kind: 'moves-with', why: `Tends to move with ${concept.label.toLowerCase()} news. A market read, not evidence about the outcome.` });
    }
  }

  const best = new Map<string, (typeof instruments)[number]>();
  for (const row of instruments) if (!best.has(row.id) || best.get(row.id)!.score < row.score) best.set(row.id, row);
  await Promise.all(
    [...best.values()].slice(0, 8).map(async (row) => {
      const instrument = INSTRUMENT_BY_ID[row.id];
      if (!instrument) return;
      let points: LinkedSeries['points'] = [];
      let missing: string | undefined;
      try {
        points = loadPrices(instrument.symbol).map((close) => ({ day: close.day, value: close.close }));
      } catch {
        points = [];
      }
      if (points.length < 20) {
        try {
          points = (await fetchDailyCloses(instrument, '3mo')).map((close) => ({ day: close.day, value: close.close }));
        } catch (error) {
          missing = `Prices could not be read (${error instanceof Error ? error.message : 'unknown error'}).`;
        }
      }
      add(seriesRow(`price:${row.id}`, instrument.name, row.kind, row.score, row.tier, row.why, points, missing));
    }),
  );

  for (const entry of profile.concepts) {
    for (const id of entry.concept.streams) {
      const stream = STREAM_BY_ID[id];
      if (!stream) continue;
      add(seriesRow(id, stream.label, 'input', 55, 'driver', `A published input to ${entry.concept.label.toLowerCase()} questions.`, stored.has(id) ? loadSeries(id) : []));
    }
  }

  // Coverage and social series exist per topic. A chokepoint topic belongs only when the contract names
  // that chokepoint; a subject topic (oil supply, tariffs) belongs when the contract is about that subject.
  const TOPIC_PLACE: Record<string, string[]> = {
    hormuz: ['chokepoint:hormuz', 'persian-gulf'],
    'red-sea': ['red-sea', 'chokepoint:bab-el-mandeb', 'country:YE'],
    suez: ['chokepoint:suez'],
    malacca: ['chokepoint:malacca'],
    panama: ['chokepoint:panama', 'country:PA'],
    'black-sea': ['black-sea', 'chokepoint:bosphorus'],
    'taiwan-strait': ['taiwan-strait', 'country:TW'],
  };
  const placeIds = new Set(profile.places.map((entry) => entry.place.id));
  const topics = new Map<string, string>();
  for (const entry of profile.concepts) {
    for (const id of entry.concept.topics) {
      const needs = TOPIC_PLACE[id];
      if (needs) {
        const named = needs.find((placeId) => placeIds.has(placeId));
        if (named) topics.set(id, `the contract names ${profile.places.find((place) => place.place.id === named)!.place.name}`);
      } else topics.set(id, `Lagoon reads the contract's subject as “${entry.concept.label.toLowerCase()}”`);
    }
  }
  for (const [id, because] of topics) {
    const topic = NEWS_TOPICS.find((item) => item.id === id);
    if (!topic) continue;
    const name = topicSeriesName(id);
    add(seriesRow(name, `News coverage: ${topic.label}`, 'coverage', 62, 'driver', `Daily share of news about ${topic.label}; linked because ${because}.`, stored.has(name) ? loadSeries(name) : []));
    for (const seriesName of stored) {
      const social = parseSocialSeriesName(seriesName);
      if (!social || social.topicId !== id) continue;
      const network = PROVIDER_BY_ID[social.providerId]?.label ?? social.providerId;
      add(seriesRow(seriesName, `${network} ${social.measure === 'tone' ? 'tone' : 'volume'}: ${topic.label}`, 'social', 48, 'context', `Social posting about ${topic.label}; linked because ${because}. Noisy, and not evidence about the outcome.`, loadSeries(seriesName)));
    }
  }

  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 14);
}

// The same question on other venues. Pairs the arbitrage tracker has checked against both venues' rules
// come first and say what the check found; failing that, a match on wording alone, labelled as such.
async function findTwins(market: PredictionMarket): Promise<Twin[]> {
  const catalog = await loadCatalog().catch(() => null);
  const live = new Map((catalog?.markets ?? []).map((item) => [`${item.venue}:${item.id}`, item]));
  const out: Twin[] = [];

  try {
    for (const twin of twinsFor(market.venue, market.id).slice(0, 3)) {
      const other = live.get(`${twin.venue}:${twin.marketId}`) ?? (await loadContract(twin.venue, twin.marketId).then((detail) => detail.market).catch(() => null));
      if (!other) continue;
      out.push({
        market: other,
        similarity: 1,
        checked: true,
        cautions: [
          twin.safe
            ? twin.verified
              ? 'The arbitrage tracker checked both venues’ rules and treats these as the same bet in at least one direction.'
              : 'Paired by the arbitrage tracker. Its automatic rule check passed, but nobody has confirmed it.'
            : 'Paired by the arbitrage tracker, but its rule check says these are NOT the same bet.',
        ],
      });
    }
  } catch {
    // The tracker's table is optional; fall through to wording.
  }
  if (out.length > 0 || !catalog) return out;

  const others = catalog.markets.filter((item) => item.venue !== market.venue);
  if (others.length === 0) return [];
  const pairs = market.venue === 'polymarket' ? matchMarkets([market], others, { minSimilarity: 0.5, limit: 3 }) : matchMarkets(others, [market], { minSimilarity: 0.5, limit: 3 });
  return pairs.map((pair) => ({
    market: market.venue === 'polymarket' ? pair.kalshi : pair.polymarket,
    similarity: pair.similarity,
    checked: false,
    cautions: ['Matched on wording only. Read both venues’ rules before treating these as the same bet.', ...pair.cautions],
  }));
}

export async function buildContractIntel(venue: string, id: string, now = Date.now()): Promise<ContractIntel> {
  const contract = await loadContract(venue, id);
  const { market } = contract;
  const profile = buildProfile({ question: market.title, rules: contract.rules, opensAt: contract.opensAt, closesAt: market.closesAt });

  const [events, headlines, cameras, series, twins, history] = await Promise.all([
    gatherEvents(profile, now),
    gatherHeadlines(profile),
    gatherCameras(profile),
    linkSeries(profile),
    findTwins(market).catch(() => [] as Twin[]),
    market.historyKey
      ? fetchOddsHistory(market.venue as Venue, market.id, market.historyKey, 400).then(
          (points) => ({ points, note: points.length === 0 ? 'The venue returned no finished days yet.' : undefined }),
          (error: unknown) => ({ points: [] as OddsPoint[], note: `Price history could not be read from ${venueLabel(market.venue)} (${error instanceof Error ? error.message : 'unknown error'}).` }),
        )
      : Promise.resolve({ points: [] as OddsPoint[], note: 'This venue gave no key for price history.' }),
  ]);

  const linkedEvents: Array<Linked<EventItem>> = [];
  for (const item of events.items) {
    const scored = scoreEvent(profile, item, now);
    if (scored) linkedEvents.push({ ...scored, item });
  }
  const linkedHeadlines: Array<Linked<HeadlineItem>> = [];
  for (const item of headlines.items) {
    const scored = scoreHeadline(profile, item, now);
    if (scored) linkedHeadlines.push({ ...scored, item });
  }
  const linkedCameras: ContractIntel['cameras'] = [];
  for (const item of cameras.items) {
    const scored = scoreCamera(profile, item);
    if (scored) linkedCameras.push({ ...scored, item });
  }

  // Background-only headlines are capped hard: they are what floods a page.
  const onTest = rank(linkedHeadlines.filter((row) => row.tier !== 'context'), 14);
  const background = rank(linkedHeadlines.filter((row) => row.tier === 'context'), 4);

  const notes = [...events.notes, ...headlines.notes, ...cameras.notes];
  if (!profile.hasRules) notes.unshift('The venue returned no rules text for this contract, so links are judged against the question alone.');
  if (profile.concepts.length === 0 && profile.places.length === 0 && profile.actors.length === 0) {
    notes.unshift('Lagoon found nothing in this contract that any of its inputs covers. Expect an empty page.');
  }

  return {
    fetchedAt: now,
    contract,
    venueName: venueLabel(market.venue),
    probability: mid(market),
    profile: {
      reading: describeProfile(profile),
      criterion: profile.criterion,
      hasRules: profile.hasRules,
      concepts: profile.concepts.map((entry) => ({ id: entry.concept.id, label: entry.concept.label, where: entry.where, matched: entry.matched })),
      places: profile.places.map((entry) => ({ id: entry.place.id, name: entry.place.name, lat: entry.place.lat, lng: entry.place.lng, precision: entry.place.precision, where: entry.where, matched: entry.matched })),
      actors: profile.actors,
      threshold: profile.threshold,
      newsQuery: headlines.query,
    },
    history,
    events: rank(linkedEvents, 24),
    headlines: [...onTest, ...background],
    cameras: rank(linkedCameras, 8),
    series,
    twins,
    considered: { events: events.items.length, headlines: headlines.items.length, cameras: cameras.items.length },
    notes,
  };
}

export { MIN_SCORE };
