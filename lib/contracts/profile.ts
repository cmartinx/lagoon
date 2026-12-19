import { findConcepts, type Concept } from '@/lib/contracts/concepts';
import { findPlaces, type Place } from '@/lib/contracts/gazetteer';

// Reading a contract: what does it take for this contract to resolve YES?
//
// Everything Lagoon links to a contract is judged against this profile, so it is built from the question
// and from the sentences of the venue's rules that state the resolution test. The rest of the rules
// (which sources count, what happens on a tie, exclusions) is boilerplate for linking purposes: a rule
// that says "strikes by proxies do not count" must not make every headline about proxies relevant.

export type Where = 'question' | 'rules';

export interface ProfilePlace {
  place: Place;
  where: Where;
  matched: string;
}

export interface ProfileConcept {
  concept: Concept;
  where: Where;
  matched: string;
}

export interface Threshold {
  kind: 'magnitude' | 'price' | 'count';
  value: number;
  direction: 'above' | 'below' | 'unknown';
  text: string;
}

export interface ContractProfile {
  question: string;
  // The sentences of the rules that say what resolves YES. Empty when the venue published no rules.
  criterion: string;
  hasRules: boolean;
  places: ProfilePlace[];
  concepts: ProfileConcept[];
  // People and organisations named in the question, as written.
  actors: string[];
  threshold: Threshold | null;
  // The period in which something can count: from when the contract opened until it closes.
  window: { from: number | null; to: number | null };
}

export interface ProfileInput {
  question: string;
  rules?: string | null;
  opensAt?: number | null;
  closesAt?: number | null;
}

const BOILERPLATE =
  /\b(resolution source|primary source|consensus of credible|credible reporting|50-50|50\/50|clarification|will not count|does not count|do not count|not qualify|not be considered|will resolve to "?no|resolves? to "?no|otherwise|expire early|close early|kalshi|polymarket|determin(ed|ation) by|according to|as reported by|for the purposes? of|note:)\b/i;
const STATES_TEST = /\b(resolves?|resolve to|will resolve|then the market|"yes"|\byes\b|if\b)/i;

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z"“(])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

// The part of the rules that states the test. Falls back to the first sentence, which on both venues
// is where the test is written.
const SAYS_YES = /resolv\w*\s+(?:to\s+|as\s+)?["“”']?yes\b|\bthen the market resolves to\b/i;

// The part of the rules that states the test: the sentence that says what resolves YES. Failing that,
// sentences that read like a test and are not boilerplate; failing that, the first sentence, which on
// both venues is where the test is written.
export function resolutionCriterion(rules: string): string {
  const sentences = splitSentences(rules);
  const yes = sentences.filter((sentence) => SAYS_YES.test(sentence));
  if (yes.length > 0) return yes.slice(0, 2).join(' ');
  const test = sentences.filter((sentence) => STATES_TEST.test(sentence) && !BOILERPLATE.test(sentence));
  if (test.length > 0) return test.slice(0, 2).join(' ');
  return sentences[0] ?? '';
}

const NOT_ACTORS = new Set([
  'will', 'who', 'what', 'when', 'which', 'how', 'is', 'are', 'does', 'do', 'did', 'the', 'a', 'an', 'if', 'yes', 'no', 'in', 'on', 'by',
  'before', 'after', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november',
  'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'monday', 'tuesday', 'wednesday',
  'thursday', 'friday', 'saturday', 'sunday', 'q1', 'q2', 'q3', 'q4', 'us', 'u.s', 'next', 'new', 'another', 'any', 'more', 'less',
  'above', 'below', 'over', 'under', 'at', 'least', 'most', 'first', 'last', 'end', 'year', 'month', 'week', 'today', 'tomorrow',
]);

// Proper nouns in the question: runs of capitalised words ("Abdul El-Sayed", "Supreme Court") and
// all-caps acronyms ("FOMC", "NATO"). Place names are handled separately and removed here.
export function findActors(question: string, placeNames: string[]): string[] {
  const places = new Set(placeNames.map((name) => name.toLowerCase()));
  const placeWords = new Set([...places].flatMap((place) => place.split(/[\s-]+/)));
  const out: string[] = [];
  const pattern = /(?:[A-Z][\p{L}'’.-]*[\p{L}]|[A-Z]{2,})(?:\s+(?:(?:of|the|de|van|von|al|bin|el)\s+)?(?:[A-Z][\p{L}'’.-]*[\p{L}]|[A-Z]{2,}))*/gu;
  for (const match of question.matchAll(pattern)) {
    let words = match[0].split(/\s+/);
    // Drop leading question words and month names that happen to be capitalised.
    while (words.length > 0 && NOT_ACTORS.has(words[0].toLowerCase().replace(/[.'’]/g, ''))) words = words.slice(1);
    while (words.length > 0 && NOT_ACTORS.has(words[words.length - 1].toLowerCase().replace(/[.'’]/g, ''))) words = words.slice(0, -1);
    const name = words.join(' ').replace(/[’']s$/, '');
    if (name.length < 3) continue;
    // One capitalised word at the start of a sentence is just how sentences start ("Traffic through…").
    const before = question.slice(0, match.index + match[0].indexOf(words[0] ?? '')).trimEnd();
    const startsSentence = before === '' || /[?.!—:-]$/.test(before);
    if (words.length === 1 && startsSentence && name !== name.toUpperCase()) continue;
    const lower = name.toLowerCase();
    if (places.has(lower) || [...places].some((place) => lower === place || place.includes(lower))) continue;
    // "Mandeb Strait", "Crude Oil", "Bitcoin": a piece of a place name or the subject itself is not an actor.
    if (lower.split(/[\s-]+/).some((word) => word.length >= 4 && placeWords.has(word))) continue;
    if (findConcepts(name).length > 0) continue;
    if (!out.some((existing) => existing.toLowerCase() === lower)) out.push(name);
  }
  return out.slice(0, 6);
}

function parseNumber(text: string): number | null {
  const match = /([\d,]+(?:\.\d+)?)\s*([kmb])?/i.exec(text);
  if (!match) return null;
  const base = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(base)) return null;
  const unit = (match[2] ?? '').toLowerCase();
  return base * (unit === 'k' ? 1e3 : unit === 'm' ? 1e6 : unit === 'b' ? 1e9 : 1);
}

export function findThreshold(text: string): Threshold | null {
  const direction = (around: string): Threshold['direction'] =>
    /\b(above|over|exceed|higher|at least|or (greater|higher|more|above)|reach|hit|≥|>=|\+)/i.test(around)
      ? 'above'
      : /\b(below|under|lower|less than|at most|fall to|drop to|dip to|≤|<=)\b/i.test(around)
        ? 'below'
        : 'unknown';

  const magnitude =
    /\bmagnitude\s*(?:of\s*)?(?:at least\s*|above\s*|over\s*|exceeding\s*|greater than\s*|≥\s*)?(\d(?:\.\d)?)\b/i.exec(text) ??
    /\bM\s?(\d(?:\.\d)?)\s*\+?/.exec(text) ??
    /\b(\d\.\d)\s*\+?\s*(?:or (?:greater|higher|above|more)\s*)?(?:magnitude|earthquake)/i.exec(text) ??
    (/\b(earthquake|quake|magnitude)/i.test(text) ? /\b(\d\.\d)\s*(?:\+|or (?:greater|higher|above|more))/i.exec(text) : null);
  if (magnitude) {
    const value = Number(magnitude[1]);
    if (value >= 3 && value <= 10) return { kind: 'magnitude', value, direction: 'above', text: magnitude[0].trim() };
  }

  const price = /\$\s?[\d,]+(?:\.\d+)?\s*[kmb]?\b/i.exec(text);
  if (price) {
    const value = parseNumber(price[0].replace('$', ''));
    if (value !== null) {
      const start = Math.max(0, price.index - 40);
      return { kind: 'price', value, direction: direction(text.slice(start, price.index + price[0].length + 20)), text: price[0].trim() };
    }
  }
  return null;
}

export function buildProfile(input: ProfileInput): ContractProfile {
  const question = input.question.trim();
  const rules = (input.rules ?? '').trim();
  const criterion = rules ? resolutionCriterion(rules) : '';

  const places = new Map<string, ProfilePlace>();
  for (const mention of findPlaces(question)) places.set(mention.place.id, { ...mention, where: 'question' });
  for (const mention of findPlaces(criterion)) if (!places.has(mention.place.id)) places.set(mention.place.id, { ...mention, where: 'rules' });

  const concepts = new Map<string, ProfileConcept>();
  for (const hit of findConcepts(question)) concepts.set(hit.concept.id, { ...hit, where: 'question' });
  for (const hit of findConcepts(criterion)) if (!concepts.has(hit.concept.id)) concepts.set(hit.concept.id, { ...hit, where: 'rules' });

  // "United States" in "US strike on Iran" is who acts, and every contract on a US venue names the US
  // somewhere. Keep it only when it is the sole place.
  const list = [...places.values()];
  const withoutHome = list.filter((entry) => entry.place.id !== 'country:US');
  const kept = withoutHome.length > 0 ? withoutHome : list;

  const names = kept.flatMap((entry) => [entry.place.name, entry.matched, ...entry.place.aliases]);

  return {
    question,
    criterion,
    hasRules: rules.length > 0,
    places: kept,
    concepts: [...concepts.values()],
    actors: findActors(question, [...names, 'United States', 'US', 'U.S.', 'American']),
    threshold: findThreshold(question) ?? (criterion ? findThreshold(criterion) : null),
    window: { from: input.opensAt ?? null, to: input.closesAt ?? null },
  };
}

// A one-line statement of what the linker thinks the contract turns on, shown on the page so a wrong
// reading is visible.
export function describeProfile(profile: ContractProfile): string {
  const about = profile.concepts.map((entry) => entry.concept.label.toLowerCase());
  const where = profile.places.map((entry) => entry.place.name);
  const who = profile.actors;
  const parts: string[] = [];
  if (about.length > 0) parts.push(about.slice(0, 3).join(', '));
  if (where.length > 0) parts.push(`in or about ${where.slice(0, 4).join(', ')}`);
  if (who.length > 0) parts.push(`involving ${who.slice(0, 3).join(', ')}`);
  if (profile.threshold) {
    parts.push(
      profile.threshold.kind === 'magnitude'
        ? `with a magnitude ${profile.threshold.value} bar`
        : `with a ${profile.threshold.text} level${profile.threshold.direction === 'unknown' ? '' : ` (${profile.threshold.direction})`}`,
    );
  }
  return parts.length > 0 ? parts.join(' ') : 'nothing Lagoon has an input for';
}
