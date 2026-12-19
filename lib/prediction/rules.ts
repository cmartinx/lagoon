import type { PredictionMarket } from '@/lib/prediction/types';

// Do two markets that read alike actually pay out on the same thing?
//
// A locked spread is only locked if both venues resolve the question the same way. This compares the
// two venues' titles and resolution rules and reports what it can tell. It reads wording, not meaning,
// so it can clear a pair that differs in a way it has no check for: a person's reading (recorded as a
// review) always overrides it.

export type RuleVerdict =
  | 'same' // no difference found
  | 'one-way' // one venue's YES covers every case the other's does, plus more: only one direction is safe
  | 'different' // not the same bet
  | 'unclear'; // something could not be compared

export interface RuleCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail' | 'one-way';
  detail: string;
}

export interface RuleReport {
  verdict: RuleVerdict;
  // For one-way: the venue whose YES is the wider bet. Buying YES there and NO on the other is covered
  // in every outcome; the reverse can lose both legs.
  widerYes: 'polymarket' | 'kalshi' | null;
  checks: RuleCheck[];
}

type Comparator = 'gte' | 'gt' | 'lte' | 'lt' | 'between';

const COMPARATORS: Array<[RegExp, Comparator]> = [
  [/\bbetween\b|\bto\b\s*\$?\d/, 'between'],
  [/\bat least\b|\bor more\b|\bor above\b|\bor higher\b|\bor greater\b|≥|\bno less than\b|\+(?=\s|$|\?|bps)/, 'gte'],
  [/\bat most\b|\bor less\b|\bor below\b|\bor lower\b|\bor fewer\b|≤|\bno more than\b/, 'lte'],
  [/\babove\b|\bmore than\b|\bgreater than\b|\bover\b|\bexceeds?\b|\bhigher than\b|>/, 'gt'],
  [/\bbelow\b|\bless than\b|\bfewer than\b|\bunder\b|\blower than\b|</, 'lt'],
];

const WORDS: Record<Comparator, string> = { gte: 'at least', gt: 'more than', lte: 'at most', lt: 'less than', between: 'between' };

export function comparator(text: string): Comparator | null {
  const lower = text.toLowerCase();
  for (const [pattern, kind] of COMPARATORS) if (pattern.test(lower)) return kind;
  return null;
}

// Words that change which contest or measure a question is about. One venue having one and the other
// not is the usual way two similar titles turn out to be different bets.
const SCOPE_WORDS = [
  'primary', 'caucus', 'nomination', 'nominee', 'runoff', 'round', 'advance', 'popcornmeter', 'senate', 'house',
  'governor', 'mayor', 'announce', 'run', 'resign', 'impeach', 'convicted', 'charged', 'indicted', 'quarter', 'annual', 'monthly',
  'weekly', 'opening', 'weekend', 'domestic', 'worldwide', 'core', 'headline', 'meet', 'call', 'visit', 'dip', 'reach', 'close',
];
const SCOPE_ALIASES: Record<string, string> = { nominee: 'nomination', nominated: 'nomination', announces: 'announce', runs: 'run', running: 'run', meets: 'meet' };

function scopeWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().replace(/[^a-z]+/g, ' ').split(' ')) {
    const base = SCOPE_ALIASES[word] ?? word;
    if (SCOPE_WORDS.includes(base)) out.add(base);
  }
  return out;
}

// Places. A question about one country is never the same bet as the same question about another.
const PLACES = [
  'us', 'usa', 'america', 'american', 'uk', 'kingdom', 'britain', 'british', 'england', 'japan', 'mexico', 'canada', 'china', 'india', 'germany', 'france',
  'italy', 'spain', 'brazil', 'argentina', 'chile', 'colombia', 'peru', 'russia', 'ukraine', 'israel', 'iran', 'turkey', 'korea', 'australia',
  'zealand', 'switzerland', 'sweden', 'norway', 'poland', 'eurozone', 'europe', 'venezuela', 'taiwan', 'hong', 'singapore', 'indonesia', 'nigeria',
  'egypt', 'saudi', 'pakistan', 'philippines', 'thailand', 'vietnam', 'netherlands', 'belgium', 'ireland', 'portugal', 'greece', 'hungary', 'czech',
];
const PLACE_ALIASES: Record<string, string> = { us: 'usa', america: 'usa', american: 'usa', kingdom: 'uk', britain: 'uk', british: 'uk', england: 'uk' };

function places(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.replace(/U\.S\.|U\.K\./g, (m) => m.replace(/\./g, '')).toLowerCase().replace(/[^a-z]+/g, ' ').split(' ')) {
    if (PLACES.includes(word)) out.add(PLACE_ALIASES[word] ?? word);
  }
  return out;
}

const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DEADLINE = new RegExp(`\\b(by|before|through|until)\\s+(?:the end of\\s+)?${MONTH}\\.?\\s+(\\d{1,2})`, 'i');

// "by Dec 22" includes the 22nd; "before Dec 22" does not.
function deadline(text: string): { inclusive: boolean; key: string } | null {
  const match = DEADLINE.exec(text);
  if (!match) return null;
  return { inclusive: match[1].toLowerCase() !== 'before', key: `${match[2].slice(0, 3).toLowerCase()}-${Number(match[3])}` };
}

// Conditions that settle a market early or oddly. Present in one venue's rules and not the other's,
// each is a way for the two to resolve apart.
const SPECIAL_TERMS: Array<[RegExp, string]> = [
  [/\bwithdraw|\bsuspend(s|ing)? (their|his|her) campaign|ending, suspending/i, 'a withdrawal clause'],
  [/50-50|50\/50/i, 'a 50-50 resolution'],
  [/\bcancel(l)?ed\b|\bpostponed\b/i, 'a cancellation clause'],
  [/\bdies\b|\bdeath\b/i, 'a death clause'],
  [/\brevis(ed|ion)/i, 'a rule on data revisions'],
];

const SOURCE_WORDS = /\b(cdc|bls|bureau of labor statistics|federal reserve|fred|rotten tomatoes|cme|coinbase|binance|ap\b|associated press|new york times|reuters|sec|fec|noaa|nws|bea|treasury|box office mojo|the numbers|chainlink|uma|pyth|nasdaq|nyse|wsj|bloomberg|ons|eurostat|imf|world bank|opec|eia)\b/gi;

function sources(text: string): Set<string> {
  return new Set((text.match(SOURCE_WORDS) ?? []).map((word) => word.toLowerCase().replace('bureau of labor statistics', 'bls').replace('associated press', 'ap')));
}

export function checkRules(polymarket: PredictionMarket, kalshi: PredictionMarket): RuleReport {
  const checks: RuleCheck[] = [];
  const wider: Array<'polymarket' | 'kalshi'> = [];
  const pmText = `${polymarket.title} ${polymarket.rules ?? ''}`;
  const ksText = `${kalshi.title} ${kalshi.rules ?? ''}`;

  // 1. Are both sets of rules there to read?
  if (!polymarket.rules || !kalshi.rules) {
    checks.push({ name: 'Rules text', status: 'warn', detail: `${!polymarket.rules ? 'Polymarket' : 'Kalshi'} published no rules text for this market, so only the titles were compared.` });
  } else {
    checks.push({ name: 'Rules text', status: 'pass', detail: 'Both venues publish resolution rules for this market.' });
  }

  // 2. Same contest or measure?
  const pmScope = scopeWords(polymarket.title);
  const ksScope = scopeWords(kalshi.title);
  const onlyPm = [...pmScope].filter((word) => !ksScope.has(word));
  const onlyKs = [...ksScope].filter((word) => !pmScope.has(word));
  if (onlyPm.length || onlyKs.length) {
    const parts = [onlyPm.length ? `Polymarket says "${onlyPm.join('", "')}"` : '', onlyKs.length ? `Kalshi says "${onlyKs.join('", "')}"` : ''].filter(Boolean);
    checks.push({ name: 'Same question', status: 'fail', detail: `${parts.join(' and ')}, and the other does not. These look like different questions.` });
  } else {
    checks.push({ name: 'Same question', status: 'pass', detail: 'Neither title names a contest or measure the other leaves out.' });
  }

  // 2b. Same country? Looked for in titles and rules, since Kalshi often names the country only in the rules.
  const pmPlaces = places(polymarket.title);
  const ksPlaces = places(kalshi.title);
  const pmAll = places(pmText);
  const ksAll = places(ksText);
  const strayPm = [...pmPlaces].filter((place) => !ksAll.has(place));
  const strayKs = [...ksPlaces].filter((place) => !pmAll.has(place));
  if ((strayPm.length && ksAll.size) || (strayKs.length && pmAll.size)) {
    checks.push({ name: 'Same place', status: 'fail', detail: `The two questions name different places (${[...strayPm, ...strayKs].join(', ')} appears on one side only).` });
  }

  // 3. Threshold wording: "at least 39" and "above 39" differ when the number lands exactly on 39.
  const pmCompare = comparator(polymarket.title);
  const ksCompare = comparator(kalshi.title.split(' — ').slice(-2).join(' '));
  if (pmCompare || ksCompare) {
    if (pmCompare === ksCompare) {
      checks.push({ name: 'Threshold', status: 'pass', detail: 'Both venues put the threshold the same way.' });
    } else if (!pmCompare || !ksCompare) {
      checks.push({ name: 'Threshold', status: 'fail', detail: `${pmCompare ? 'Polymarket' : 'Kalshi'} asks for "${WORDS[(pmCompare ?? ksCompare) as Comparator]}" a level where the other asks for exactly that level.` });
    } else if ((pmCompare === 'gte' && ksCompare === 'gt') || (pmCompare === 'lte' && ksCompare === 'lt')) {
      wider.push('polymarket');
      checks.push({ name: 'Threshold', status: 'one-way', detail: 'Polymarket counts a result exactly on the threshold and Kalshi does not. Polymarket YES is the wider bet.' });
    } else if ((ksCompare === 'gte' && pmCompare === 'gt') || (ksCompare === 'lte' && pmCompare === 'lt')) {
      wider.push('kalshi');
      checks.push({ name: 'Threshold', status: 'one-way', detail: 'Kalshi counts a result exactly on the threshold and Polymarket does not. Kalshi YES is the wider bet.' });
    } else {
      checks.push({ name: 'Threshold', status: 'fail', detail: `The venues ask opposite or incompatible things about the threshold ("${WORDS[pmCompare]}" against "${WORDS[ksCompare]}").` });
    }
  }

  // 4. Deadline.
  const pmDeadline = deadline(polymarket.title);
  const ksDeadline = deadline(kalshi.title);
  const gapDays = polymarket.closesAt !== null && kalshi.closesAt !== null ? Math.abs(polymarket.closesAt - kalshi.closesAt) / 86_400_000 : null;
  if (pmDeadline && ksDeadline && pmDeadline.key === ksDeadline.key && pmDeadline.inclusive !== ksDeadline.inclusive) {
    const side = pmDeadline.inclusive ? 'polymarket' : 'kalshi';
    wider.push(side);
    checks.push({ name: 'Deadline', status: 'one-way', detail: `${side === 'polymarket' ? 'Polymarket' : 'Kalshi'} includes the deadline day itself and the other stops the day before. Its YES is the wider bet.` });
  } else if (pmDeadline && ksDeadline && pmDeadline.key !== ksDeadline.key) {
    checks.push({ name: 'Deadline', status: 'fail', detail: 'The two titles name different deadline dates.' });
  } else if (gapDays !== null && gapDays > 10) {
    checks.push({ name: 'Deadline', status: 'warn', detail: `The markets close ${Math.round(gapDays)} days apart, which often means different cut-off dates.` });
  } else if (gapDays === null) {
    checks.push({ name: 'Deadline', status: 'warn', detail: 'One venue gave no closing date to compare.' });
  } else {
    checks.push({ name: 'Deadline', status: 'pass', detail: gapDays < 1.5 ? 'Both close within a day of each other.' : `Closing dates are ${Math.round(gapDays)} days apart.` });
  }

  // 5. Resolution source.
  const pmSources = sources(`${pmText} ${polymarket.resolutionSource ?? ''}`);
  const ksSources = sources(`${ksText} ${kalshi.resolutionSource ?? ''}`);
  if (pmSources.size && ksSources.size) {
    const shared = [...pmSources].filter((name) => ksSources.has(name));
    if (shared.length) checks.push({ name: 'Source', status: 'pass', detail: `Both name ${shared.join(', ').toUpperCase()} as a source.` });
    else checks.push({ name: 'Source', status: 'warn', detail: `Different sources named: Polymarket ${[...pmSources].join(', ').toUpperCase()}, Kalshi ${[...ksSources].join(', ').toUpperCase()}.` });
  } else {
    checks.push({ name: 'Source', status: 'warn', detail: 'Could not find a named resolution source on both sides to compare. Polymarket questions are settled by its UMA oracle, Kalshi by the exchange.' });
  }

  // 6. Special settlement terms on one side only.
  if (polymarket.rules && kalshi.rules) {
    for (const [pattern, label] of SPECIAL_TERMS) {
      const inPm = pattern.test(polymarket.rules);
      const inKs = pattern.test(kalshi.rules);
      if (inPm !== inKs) checks.push({ name: 'Special terms', status: 'warn', detail: `Only ${inPm ? 'Polymarket' : 'Kalshi'} has ${label}.` });
    }
  }

  let verdict: RuleVerdict;
  let widerYes: RuleReport['widerYes'] = null;
  if (checks.some((check) => check.status === 'fail')) verdict = 'different';
  else if (wider.length > 0) {
    if (new Set(wider).size > 1) verdict = 'different';
    else {
      verdict = 'one-way';
      widerYes = wider[0];
    }
  } else if (checks.some((check) => check.status === 'warn')) verdict = 'unclear';
  else verdict = 'same';

  return { verdict, widerYes, checks };
}
