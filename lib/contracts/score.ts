import { distanceKm } from '@/lib/contracts/gazetteer';
import type { ContractProfile, ProfileConcept, ProfilePlace } from '@/lib/contracts/profile';

// Scoring: how directly does one item bear on what the contract's rules say resolves it?
//
// Every score is the sum of a few named parts, and every part writes down its reason, so the page can
// say why an item was linked. Sharing a place or a word with the contract is never enough on its own to
// rank high: an item has to be the kind of thing the rules measure, where and when the rules say.

export type Tier = 'criterion' | 'driver' | 'context';

export interface Reason {
  // What matched, in a sentence a person can check.
  text: string;
  points: number;
}

export interface Scored {
  score: number; // 0 to 100
  tier: Tier;
  reasons: Reason[];
}

export const TIER_LABEL: Record<Tier, string> = {
  criterion: 'On the resolution test',
  driver: 'Likely driver',
  context: 'Context',
};

// Below this an item is not shown at all.
export const MIN_SCORE = 35;

function tierFor(score: number, onTest: boolean): Tier {
  if (onTest && score >= 70) return 'criterion';
  if (score >= 50) return 'driver';
  return 'context';
}

function finish(reasons: Reason[], onTest: boolean, cap = 100): Scored {
  const total = reasons.reduce((sum, reason) => sum + reason.points, 0);
  const score = Math.max(0, Math.min(cap, Math.round(total)));
  return { score, tier: tierFor(score, onTest), reasons: reasons.filter((reason) => reason.text) };
}

// ── Events ──────────────────────────────────────────────────────────────────────────────────────────

export interface EventItem {
  id: string;
  layer: string;
  title: string;
  lat: number | null;
  lng: number | null;
  magnitude: number | null;
  time: number;
  // Built-in demonstration data. Scored like anything else, labelled wherever it is shown.
  sample?: boolean;
  url?: string;
}

const LAYER_NOUN: Record<string, string> = {
  earthquakes: 'An earthquake',
  conflicts: 'A conflict event',
  'gdelt-conflict': 'A conflict report',
  'gdelt-unrest': 'An unrest report',
  'gdelt-disaster': 'A disaster report',
  'gdelt-breaking': 'A breaking-news report',
  volcanoes: 'A volcano alert',
  'gdacs-disasters': 'A disaster alert',
  'weather-alerts': 'A weather alert',
  outbreaks: 'An outbreak report',
  'internet-outages': 'An internet outage',
  'chokepoint-news': 'A chokepoint news-pressure reading',
  'chokepoint-status': 'A chokepoint status change',
  fires: 'A fire detection',
  jamming: 'GPS interference',
  radiation: 'A radiation reading',
  faa: 'An airport disruption',
};

const WEIGHT_BY_PRECISION = { point: 1, region: 0.9, country: 0.7 } as const;

function mentions(text: string, name: string): boolean {
  const escaped = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(text.toLowerCase());
}

interface PlaceFit {
  entry: ProfilePlace;
  points: number;
  text: string;
}

// Best fit between an item's position or title and the places the contract names.
function placeFit(profile: ContractProfile, lat: number | null, lng: number | null, title: string): PlaceFit | null {
  let best: PlaceFit | null = null;
  for (const entry of profile.places) {
    const { place } = entry;
    const source = entry.where === 'question' ? 'the question' : 'the rules';
    const weight = WEIGHT_BY_PRECISION[place.precision] * (entry.where === 'question' ? 1 : 0.85);
    let fit: PlaceFit | null = null;

    if (lat !== null && lng !== null) {
      const km = distanceKm(place.lat, place.lng, lat, lng);
      if (km <= place.radiusKm) {
        // Full marks at the place itself, three quarters at the edge of its footprint.
        const closeness = 1 - 0.25 * (km / place.radiusKm);
        const where = place.precision === 'country' ? `Inside ${place.name}` : `${Math.round(km).toLocaleString()} km from ${place.name}`;
        fit = { entry, points: 30 * weight * closeness, text: `${where}, which ${source} name${source === 'the rules' ? '' : 's'}.` };
      }
    }
    if (!fit && [place.name, entry.matched, ...place.aliases].some((name) => name.length >= 4 && mentions(title, name))) {
      fit = { entry, points: 24 * weight, text: `Its title names ${place.name}, which ${source} name${source === 'the rules' ? '' : 's'}.` };
    }
    if (fit && (!best || fit.points > best.points)) best = fit;
  }
  return best;
}

const DAY = 86_400_000;

export function scoreEvent(profile: ContractProfile, event: EventItem, now = Date.now()): Scored | null {
  // Something that happened after the contract closed cannot bear on it.
  if (profile.window.to !== null && event.time > profile.window.to) return null;

  const measuring = profile.concepts.filter((entry) => entry.concept.measures.includes(event.layer));
  const driving = profile.concepts.filter((entry) => entry.concept.drives.includes(event.layer));
  const noun = LAYER_NOUN[event.layer] ?? 'An event';
  const reasons: Reason[] = [];
  let onTest = false;

  const strongest = (entries: ProfileConcept[]) => entries.find((entry) => entry.where === 'question') ?? entries[0];

  if (measuring.length > 0) {
    const entry = strongest(measuring);
    const source = entry.where === 'question' ? 'the question' : 'the resolution rules';
    reasons.push({ text: `${noun} is the kind of thing ${source} turn${source === 'the question' ? 's' : ''} on (“${entry.matched}”).`, points: entry.where === 'question' ? 40 : 34 });
    onTest = true;
  } else if (driving.length > 0) {
    const entry = strongest(driving);
    reasons.push({ text: `${noun} can move the odds on this kind of question (${entry.concept.label.toLowerCase()}), but is not what the rules count.`, points: 22 });
  }

  const fit = placeFit(profile, event.lat, event.lng, event.title);
  const kindPoints = reasons.reduce((sum, reason) => sum + reason.points, 0);

  if (profile.places.length > 0) {
    if (fit) reasons.push({ text: fit.text, points: fit.points });
    else if (kindPoints > 0) {
      // Right kind of event, wrong place: almost always irrelevant.
      reasons.push({ text: `It is not in ${profile.places.map((entry) => entry.place.name).slice(0, 3).join(' or ')}, where the contract is about.`, points: -kindPoints * 0.75 });
      onTest = false;
    }
  } else if (onTest) {
    reasons.push({ text: 'The contract names no place, so one anywhere can count.', points: 15 });
  }

  if (kindPoints === 0) {
    // Same place, unrelated kind of event. Worth showing only for a specific place, and only as context.
    if (!fit || fit.entry.place.precision === 'country') return null;
  }

  if (profile.threshold?.kind === 'magnitude' && event.layer === 'earthquakes' && onTest) {
    const need = profile.threshold.value;
    if (event.magnitude !== null && event.magnitude >= need) {
      reasons.push({ text: `Magnitude ${event.magnitude.toFixed(1)} meets the ${need.toFixed(1)} the contract requires.`, points: 18 });
    } else {
      // A near miss is worth seeing (magnitudes get revised). Anything well short of the bar is noise.
      if (event.magnitude === null || event.magnitude < need - 1) return null;
      const short = need - event.magnitude;
      if (short <= 0.3) {
        reasons.push({ text: `Magnitude ${event.magnitude.toFixed(1)} is ${short.toFixed(1)} short of the ${need.toFixed(1)} the contract requires. It does not count as reported, but USGS revises magnitudes, so watch it.`, points: -14 });
      } else {
        reasons.push({ text: `Magnitude ${event.magnitude.toFixed(1)} is below the ${need.toFixed(1)} the contract requires, so it does not count.`, points: -30 });
      }
      onTest = false;
    }
  } else if (onTest && event.layer === 'earthquakes' && (event.magnitude ?? 0) < 5) {
    // No bar could be read from the contract. Small quakes happen hundreds of times a day and settle nothing.
    return null;
  } else if (onTest) {
    reasons.push({ text: '', points: 6 });
  }

  const from = profile.window.from;
  const age = now - event.time;
  if (from !== null && event.time < from) {
    reasons.push({ text: 'It happened before this contract opened.', points: -10 });
    onTest = false;
  } else if (age <= 3 * DAY) reasons.push({ text: 'Within the last three days.', points: 14 });
  else if (age <= 14 * DAY) reasons.push({ text: 'Within the last two weeks.', points: 9 });
  else reasons.push({ text: '', points: 3 });

  const scored = finish(reasons, onTest, onTest ? 100 : kindPoints > 0 ? 69 : 48);
  return scored.score >= MIN_SCORE ? scored : null;
}

// ── Headlines ───────────────────────────────────────────────────────────────────────────────────────

export interface HeadlineItem {
  id: string;
  title: string;
  source: string;
  url?: string;
  time: number;
}

function lastName(actor: string): string | null {
  const words = actor.split(/\s+/);
  const last = words[words.length - 1];
  return words.length > 1 && last.length >= 4 ? last : null;
}

const QUESTION_STOP = new Set([
  'will', 'the', 'and', 'for', 'with', 'from', 'that', 'this', 'before', 'after', 'than', 'have', 'has', 'been', 'being', 'into', 'over',
  'under', 'above', 'below', 'least', 'most', 'more', 'less', 'does', 'what', 'when', 'which', 'who', 'how', 'any', 'another', 'next',
  'end', 'year', 'month', 'week', 'day', 'days', 'market', 'resolve', 'resolves', 'yes', 'between', 'during', 'their', 'there', 'announce',
  'announces', 'happen', 'occur', 'occurs', 'reach', 'reaches', 'january', 'february', 'march', 'april', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', 'first', 'second', 'third', 'again', 'still', 'ever', 'official', 'officially',
]);

// What a headline has to say to be about the resolution test: the concepts' own vocabulary plus the
// distinctive words of the question itself ("visit", "Mars", "nomination").
export function criterionTerms(profile: ContractProfile): string[] {
  const terms = new Set<string>();
  for (const entry of profile.concepts) for (const term of entry.concept.newsTerms) terms.add(term);
  const named = [
    ...profile.places.flatMap((entry) => [entry.place.name, entry.matched, ...entry.place.aliases]),
    ...profile.actors,
  ]
    .join(' ')
    .toLowerCase();
  for (const word of profile.question.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)) {
    if (word.length < 4 || QUESTION_STOP.has(word) || /^\d/.test(word) || named.includes(word)) continue;
    terms.add(word);
  }
  return [...terms];
}

function quoteList(items: string[]): string {
  const unique = [...new Set(items)].slice(0, 3).map((item) => `“${item}”`);
  return unique.length <= 1 ? unique.join('') : `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`;
}

function nameList(items: string[]): string {
  const unique = [...new Set(items)].slice(0, 3);
  return unique.length <= 1 ? unique.join('') : `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`;
}

// A word and its simple inflections ("strike", "strikes", "striking" share a stem of five letters).
function termHit(title: string, term: string): boolean {
  if (term.includes(' ') || term.length < 5) return mentions(title, term) || mentions(title, `${term}s`);
  const stem = term.replace(/(ing|ed|es|s|e)$/, '');
  const escaped = (stem.length >= 4 ? stem : term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![a-z0-9])${escaped}[a-z]{0,4}(?![a-z0-9])`).test(title.toLowerCase());
}

export function scoreHeadline(profile: ContractProfile, headline: HeadlineItem, now = Date.now()): Scored | null {
  if (profile.window.to !== null && headline.time > profile.window.to) return null;
  const title = headline.title;
  const reasons: Reason[] = [];

  const placeHits = profile.places.filter((entry) =>
    [entry.place.name, entry.matched, ...entry.place.aliases].some((name) => name.length >= 3 && mentions(title, name)),
  );
  const actorHits = profile.actors.filter((actor) => mentions(title, actor) || (lastName(actor) !== null && mentions(title, lastName(actor)!)));
  const named = profile.places.length + profile.actors.length;
  const testHits = criterionTerms(profile).filter((term) => termHit(title, term));

  const subjects = [...actorHits, ...placeHits.map((entry) => entry.place.name)];

  if (named > 0) {
    // The contract is about someone or somewhere. A headline that names none of them is about
    // something else, however many of the right verbs it uses.
    if (subjects.length === 0) return null;
    const share = subjects.length / named;
    reasons.push({ text: `Names ${nameList(subjects)}, ${subjects.length === named ? 'who or where the contract is about' : `${subjects.length} of the ${named} names in the contract`}.`, points: 26 + 14 * share });
    if (testHits.length > 0) {
      reasons.push({ text: `Mentions ${quoteList(testHits)}, the subject of the resolution test.`, points: 26 + Math.min(14, (testHits.length - 1) * 7) });
    } else {
      reasons.push({ text: 'Says nothing about what the contract resolves on, so it is background only.', points: 0 });
    }
  } else {
    // No names: the topic is the whole identity ("Fed cuts in January"), so ask for two of its words.
    if (testHits.length < 2) return null;
    reasons.push({ text: `Mentions ${quoteList(testHits)}, the subject of the resolution test.`, points: 44 + Math.min(26, (testHits.length - 2) * 13) });
  }

  const age = now - headline.time;
  if (headline.time > 0 && age <= 2 * DAY) reasons.push({ text: 'Published in the last two days.', points: 12 });
  else if (headline.time > 0 && age <= 7 * DAY) reasons.push({ text: 'Published this week.', points: 7 });
  if (profile.window.from !== null && headline.time > 0 && headline.time < profile.window.from) {
    reasons.push({ text: 'Published before this contract opened.', points: -15 });
  }

  const onTest = testHits.length > 0 && (named === 0 || subjects.length > 0);
  // A headline is a report, not the outcome: it never ranks as the test itself unless it carries both
  // the contract's subject and its test.
  const scored = finish(reasons, onTest, onTest ? 88 : 46);
  return scored.score >= MIN_SCORE ? scored : null;
}

// ── Cameras ─────────────────────────────────────────────────────────────────────────────────────────

export interface CameraItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  source: string;
  imageUrl?: string;
}

// A camera is only worth linking when the contract is about a specific place. It shows conditions
// there; it settles nothing, except loosely for weather, where what it shows is what is measured.
export function scoreCamera(profile: ContractProfile, camera: CameraItem): (Scored & { km: number; placeName: string }) | null {
  const showsIt = profile.concepts.find((entry) => entry.concept.camerasShowIt);
  let best: (Scored & { km: number; placeName: string }) | null = null;
  for (const entry of profile.places) {
    const { place } = entry;
    if (place.precision === 'country') continue;
    const reach = place.precision === 'point' ? Math.max(40, Math.min(place.radiusKm, 120)) : Math.min(place.radiusKm, 250);
    const km = distanceKm(place.lat, place.lng, camera.lat, camera.lng);
    if (km > reach) continue;
    const closeness = 1 - km / reach;
    const reasons: Reason[] = [
      { text: `${km < 1 ? 'Under 1' : Math.round(km).toLocaleString()} km from ${place.name}, which ${entry.where === 'question' ? 'the question names' : 'the rules name'}.`, points: 30 + 16 * closeness },
    ];
    if (showsIt) reasons.push({ text: `Shows conditions on the ground, which is what this kind of question (${showsIt.concept.label.toLowerCase()}) measures.`, points: 16 });
    else reasons.push({ text: 'Shows the place only. It cannot settle the contract.', points: 0 });
    const scored = finish(reasons, false, showsIt ? 66 : 48);
    if (scored.score >= MIN_SCORE && (!best || scored.score > best.score)) best = { ...scored, km, placeName: place.name };
  }
  return best;
}
