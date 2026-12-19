import { mid, type PredictionMarket } from '@/lib/prediction/types';

// Finding the same question on two venues, and measuring how differently it is priced.
//
// Matching is done on wording, so it can be wrong: two questions can read alike and still resolve
// differently (different deadline, different source, different definition). Every match is a candidate
// for a human to check against both venues' rules.

export interface CrossVenuePair {
  polymarket: PredictionMarket;
  kalshi: PredictionMarket;
  similarity: number;
  midGap: number | null; // Polymarket probability minus Kalshi probability
  // Buying YES on one venue and NO on the other pays 1.00 whatever happens (if both resolve the same
  // way). If the two together cost less than 1.00 at quoted prices, the difference is locked in
  // before fees. Null when either side lacks a quote.
  lockedSpread: number | null;
  buyYesOn: 'polymarket' | 'kalshi' | null;
  closeGapDays: number | null;
  cautions: string[];
}

const STOP = new Set([
  'will', 'the', 'a', 'an', 'be', 'by', 'in', 'on', 'of', 'to', 'at', 'for', 'or', 'and', 'is', 'are', 'before', 'after', 'end',
  'this', 'that', 'than', 'with', 'from', 'what', 'who', 'which', 'when', 'how', 'any', 'have', 'has', 'does', 'do', 'its', 'it',
  'yes', 'no', 'market', 'during', 'above', 'below', 'over', 'under', 'more', 'less', 'least', 'most', 'next', 'new',
]);

const MONTHS: Record<string, string> = {
  jan: 'm01', january: 'm01', feb: 'm02', february: 'm02', mar: 'm03', march: 'm03', apr: 'm04', april: 'm04', may: 'm05',
  jun: 'm06', june: 'm06', jul: 'm07', july: 'm07', aug: 'm08', august: 'm08', sep: 'm09', sept: 'm09', september: 'm09',
  oct: 'm10', october: 'm10', nov: 'm11', november: 'm11', dec: 'm12', december: 'm12',
};

// Different words the two venues use for the same thing.
const SYNONYMS: Record<string, string> = {
  federal: 'fed', reserve: 'fed', fomc: 'fed', hike: 'increase', raise: 'increase', cut: 'decrease', lower: 'decrease',
  bp: 'bps', basis: 'bps', point: 'bps', nominee: 'nomination', nominated: 'nomination', btc: 'bitcoin', eth: 'ethereum',
  president: 'presidential', presidency: 'presidential', us: 'usa', america: 'usa', american: 'usa', united: 'usa', state: 'usa',
  pm: 'prime', minister: 'prime', released: 'release', announces: 'announce', announced: 'announce', leave: 'out', leaves: 'out',
  recession: 'recession', gdp: 'gdp', cpi: 'inflation', tomatometer: 'tomatoes',
};

export function tokens(title: string): string[] {
  const words = title
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/(\d),(?=\d{3})/g, '$1')
    // "25bps" and "25 bps" are the same thing.
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9.%$]+/g, ' ')
    .split(' ')
    .map((word) => word.replace(/^[.$]+|[.%]+$/g, ''))
    .filter(Boolean);

  const out: string[] = [];
  for (const word of words) {
    if (MONTHS[word]) out.push(MONTHS[word]);
    else if (STOP.has(word)) continue;
    else if (/^\d/.test(word)) out.push(String(Number(word)) === 'NaN' ? word : String(Number(word)));
    else if (SYNONYMS[word]) out.push(SYNONYMS[word]);
    else if (word.length >= 3) {
      const stem = word.endsWith('s') && word.length > 4 ? word.slice(0, -1) : word;
      out.push(SYNONYMS[stem] ?? stem);
    }
  }
  return [...new Set(out)];
}

function isNumber(token: string): boolean {
  return /^\d/.test(token);
}

export function matchMarkets(
  polymarket: PredictionMarket[],
  kalshi: PredictionMarket[],
  options: { minSimilarity?: number; limit?: number } = {},
): CrossVenuePair[] {
  const minSimilarity = options.minSimilarity ?? 0.62;
  const limit = options.limit ?? 60;

  const pm = polymarket.map((market) => ({ market, tokens: tokens(market.title), total: 0 }));
  const ks = kalshi.map((market) => ({ market, tokens: tokens(market.title) }));

  // Rare words identify a question; common ones ("price", "rate") do not.
  const frequency = new Map<string, number>();
  for (const entry of [...pm, ...ks]) for (const token of entry.tokens) frequency.set(token, (frequency.get(token) ?? 0) + 1);
  const total = pm.length + ks.length;
  const weight = (token: string) => Math.log(1 + total / (frequency.get(token) ?? 1));

  // Index Kalshi markets by token so each Polymarket market is only compared with plausible candidates.
  const index = new Map<string, number[]>();
  ks.forEach((entry, position) => {
    for (const token of entry.tokens) {
      const bucket = index.get(token);
      if (bucket) bucket.push(position);
      else index.set(token, [position]);
    }
  });

  const best = new Map<string, CrossVenuePair>();

  for (const left of pm) {
    const candidates = new Set<number>();
    for (const token of left.tokens) {
      const bucket = index.get(token);
      // Skip words so common that they would pull in a large share of all markets.
      if (bucket && bucket.length <= Math.max(50, ks.length * 0.02)) for (const position of bucket) candidates.add(position);
    }

    const leftSet = new Set(left.tokens);
    left.total = left.tokens.reduce((sum, token) => sum + weight(token), 0);
    const leftNumbers = left.tokens.filter(isNumber);

    for (const position of candidates) {
      const right = ks[position];
      let shared = 0;
      let union = 0;
      let rightTotal = 0;
      let sharedWords = 0;
      for (const token of right.tokens) {
        if (leftSet.has(token)) {
          shared += weight(token);
          if (!isNumber(token)) sharedWords += 1;
        }
      }
      for (const token of new Set([...left.tokens, ...right.tokens])) union += weight(token);
      for (const token of right.tokens) rightTotal += weight(token);
      // Kalshi titles repeat themselves (event, question, outcome), so plain overlap-over-union undersells
      // a good match. Blend it with how much of the shorter title is covered by the other.
      const smaller = Math.min(left.total, rightTotal);
      const similarity = union > 0 && smaller > 0 ? 0.5 * (shared / union) + 0.5 * (shared / smaller) : 0;
      if (similarity < minSimilarity || sharedWords < 2) continue;

      // Thresholds, years and dates must agree: "above 4.5%" and "above 4.0%" are different questions.
      const rightNumbers = right.tokens.filter(isNumber);
      if (leftNumbers.length > 0 && rightNumbers.length > 0) {
        const same = leftNumbers.length === rightNumbers.length && leftNumbers.every((token) => rightNumbers.includes(token));
        if (!same) continue;
      }

      const pair = buildPair(left.market, right.market, similarity);
      // Deadlines months apart are different bets even with identical wording.
      if (pair.closeGapDays !== null && pair.closeGapDays > 45) continue;

      const existing = best.get(right.market.id);
      if (!existing || existing.similarity < similarity) best.set(right.market.id, pair);
    }
  }

  // One Kalshi market per Polymarket market too: keep each side's strongest match.
  const byPolymarket = new Map<string, CrossVenuePair>();
  for (const pair of best.values()) {
    const existing = byPolymarket.get(pair.polymarket.id);
    if (!existing || existing.similarity < pair.similarity) byPolymarket.set(pair.polymarket.id, pair);
  }

  return [...byPolymarket.values()]
    .sort((a, b) => (b.lockedSpread ?? -1) - (a.lockedSpread ?? -1) || Math.abs(b.midGap ?? 0) - Math.abs(a.midGap ?? 0))
    .slice(0, limit);
}

export function buildPair(polymarket: PredictionMarket, kalshi: PredictionMarket, similarity: number): CrossVenuePair {
  const pmMid = mid(polymarket);
  const ksMid = mid(kalshi);
  const cautions: string[] = [];

  let lockedSpread: number | null = null;
  let buyYesOn: CrossVenuePair['buyYesOn'] = null;

  const quoted = polymarket.yesBid !== null && polymarket.yesAsk !== null && kalshi.yesBid !== null && kalshi.yesAsk !== null;
  if (quoted) {
    // Buying NO costs one minus the best YES bid.
    const yesPolymarketNoKalshi = polymarket.yesAsk! + (1 - kalshi.yesBid!);
    const yesKalshiNoPolymarket = kalshi.yesAsk! + (1 - polymarket.yesBid!);
    const cheapest = Math.min(yesPolymarketNoKalshi, yesKalshiNoPolymarket);
    lockedSpread = 1 - cheapest;
    buyYesOn = yesPolymarketNoKalshi <= yesKalshiNoPolymarket ? 'polymarket' : 'kalshi';
  } else {
    cautions.push('One side has no two-way quote, so only last prices can be compared.');
  }

  const closeGapDays =
    polymarket.closesAt !== null && kalshi.closesAt !== null ? Math.abs(polymarket.closesAt - kalshi.closesAt) / 86_400_000 : null;
  if (closeGapDays !== null && closeGapDays > 3) cautions.push(`Deadlines differ by ${Math.round(closeGapDays)} days.`);
  if (similarity < 0.75) cautions.push('Wording only partly matches; check both questions say the same thing.');
  if ((polymarket.liquidity ?? 0) < 1000 || kalshi.volume24h < 50) cautions.push('Thin market: quoted prices may hold only for tiny size.');

  return {
    polymarket,
    kalshi,
    similarity,
    midGap: pmMid !== null && ksMid !== null ? pmMid - ksMid : null,
    lockedSpread,
    buyYesOn,
    closeGapDays,
    cautions,
  };
}
