// A small, transparent tone scorer for short market-related posts. It is deliberately simple: a word
// list with finance terms, negation and a few emoji, so anyone can read why a post scored as it did.
// It is not a trained model and will misread sarcasm. Treat the daily average as a rough gauge.

const POSITIVE: Record<string, number> = {
  bullish: 2,
  bull: 1.5,
  rally: 1.5,
  rallies: 1.5,
  rallying: 1.5,
  surge: 1.5,
  surges: 1.5,
  soaring: 1.5,
  soar: 1.5,
  moon: 1.5,
  mooning: 1.5,
  breakout: 1.5,
  upside: 1,
  gain: 1,
  gains: 1,
  gained: 1,
  rise: 0.7,
  rises: 0.7,
  rising: 0.7,
  up: 0.3,
  higher: 0.7,
  buy: 1,
  buying: 1,
  bought: 0.7,
  long: 0.7,
  calls: 0.7,
  beat: 1,
  beats: 1,
  strong: 1,
  strength: 1,
  recovery: 1,
  recover: 1,
  rebound: 1,
  reopen: 1,
  reopened: 1,
  reopening: 1,
  ceasefire: 1.5,
  truce: 1.5,
  deal: 0.7,
  agreement: 0.7,
  easing: 1,
  eases: 1,
  eased: 1,
  calm: 0.7,
  resolved: 1,
  record: 0.5,
  profit: 1,
  profits: 1,
  growth: 1,
  good: 1,
  great: 1.5,
  positive: 1,
  optimistic: 1.5,
  confident: 1,
  win: 1,
  winning: 1,
  safe: 0.7,
  relief: 1.5,
};

const NEGATIVE: Record<string, number> = {
  bearish: 2,
  bear: 1.5,
  crash: 2,
  crashes: 2,
  crashing: 2,
  plunge: 1.5,
  plunges: 1.5,
  plunging: 1.5,
  tank: 1.5,
  tanking: 1.5,
  dump: 1.5,
  dumping: 1.5,
  selloff: 1.5,
  'sell-off': 1.5,
  drop: 1,
  drops: 1,
  dropped: 1,
  fall: 0.7,
  falls: 0.7,
  falling: 0.7,
  down: 0.3,
  lower: 0.7,
  sell: 1,
  selling: 1,
  short: 0.7,
  puts: 0.7,
  miss: 1,
  misses: 1,
  weak: 1,
  weakness: 1,
  recession: 1.5,
  crisis: 1.5,
  war: 1.5,
  attack: 1.5,
  attacks: 1.5,
  attacked: 1.5,
  strike: 1,
  strikes: 1,
  missile: 1,
  missiles: 1,
  drone: 0.5,
  explosion: 1.5,
  seized: 1.5,
  blockade: 1.5,
  closed: 1,
  closure: 1,
  shutdown: 1.5,
  disruption: 1.5,
  disrupted: 1.5,
  shortage: 1.5,
  shortages: 1.5,
  sanctions: 1,
  escalation: 1.5,
  escalate: 1.5,
  escalating: 1.5,
  threat: 1,
  threatens: 1,
  fear: 1.5,
  fears: 1.5,
  panic: 2,
  risk: 0.5,
  loss: 1,
  losses: 1,
  bad: 1,
  terrible: 1.5,
  worse: 1,
  worst: 1.5,
  negative: 1,
  pessimistic: 1.5,
  collapse: 2,
  default: 1.5,
  inflation: 0.7,
  drought: 1,
  killed: 1.5,
  dead: 1.5,
  deaths: 1.5,
};

const NEGATORS = new Set(['not', 'no', 'never', "don't", 'dont', "isn't", 'isnt', "won't", 'wont', "can't", 'cant', 'without', 'hardly']);

const EMOJI: Array<[RegExp, number]> = [
  [/🚀|📈|🟢|💰|🐂/gu, 1.5],
  [/📉|🔴|💀|🩸|🐻|😱/gu, -1.5],
];

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .split(/[^a-z0-9'$-]+/)
    .filter(Boolean);
}

// Score in [-1, 1], or null when the post holds no scored words (so it does not drag the average to 0).
export function scoreText(text: string): number | null {
  const tokens = tokenize(text);
  let total = 0;
  let hits = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const weight = (POSITIVE[token] ?? 0) - (NEGATIVE[token] ?? 0);
    if (weight === 0) continue;
    const negated = NEGATORS.has(tokens[i - 1] ?? '') || NEGATORS.has(tokens[i - 2] ?? '');
    total += negated ? -weight * 0.7 : weight;
    hits += 1;
  }
  for (const [pattern, weight] of EMOJI) {
    const count = text.match(pattern)?.length ?? 0;
    total += count * weight;
    hits += count;
  }
  if (hits === 0) return null;
  // Squash so that one strong word is about ±0.6 and piles of them approach ±1.
  return Math.tanh(total / 2.5);
}
