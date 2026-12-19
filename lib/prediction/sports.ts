import type { PredictionMarket } from '@/lib/prediction/types';
import type { RuleCheck, RuleReport } from '@/lib/prediction/rules';

// Pairing game winners across venues. Wording is no help here ("Utah wins" against "Utah Utes"), so a
// pair needs the same two teams or players, the same side, and start times that agree.

export interface SportsPair {
  polymarket: PredictionMarket;
  kalshi: PredictionMarket;
  similarity: number; // how well the two names agree, 0 to 1
  startGapHours: number | null;
}

// Words that carry no identity in a club or team name.
const FILLER = new Set([
  'fc', 'afc', 'cf', 'sc', 'ac', 'bc', 'bk', 'kk', 'cd', 'ud', 'sd', 'fk', 'sk', 'if', 'as', 'ss', 'us', 'rc', 'ca', 'club', 'de', 'del', 'la', 'el', 'the',
  'team', 'esports', 'gaming', 'basket', 'basketball', 'football', 'futbol', 'calcio', 'hockey', 'hc', 'ehc', 'hk', 'ik', 'women', 'w', 'u', 'univ',
]);
const ALIASES: Record<string, string> = { st: 'state', saint: 'state', mt: 'mount', intl: 'international', utd: 'united', 'n': 'north', 's': 'south', 'e': 'east', 'w': 'west' };

export function nameTokens(name: string): string[] {
  const plain = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const tokens = plain.split(' ').filter(Boolean).map((token) => ALIASES[token] ?? token);
  const kept = tokens.filter((token) => !FILLER.has(token));
  return kept.length > 0 ? kept : tokens;
}

// 1 when the shorter name's words all appear in the longer one ("Utah" in "Utah Utes"), counting a word
// that is a prefix of the other ("Crivellaro" and "Crivel", "G" and "Gabriele") as half a match.
export function nameScore(a: string, b: string): number {
  const x = nameTokens(a);
  const y = nameTokens(b);
  if (x.length === 0 || y.length === 0) return 0;
  const [small, large] = x.length <= y.length ? [x, y] : [y, x];
  let hit = 0;
  for (const token of small) {
    if (large.includes(token)) hit += 1;
    else if (large.some((other) => (other.startsWith(token) || token.startsWith(other)) && Math.min(other.length, token.length) >= 3)) hit += 0.5;
  }
  const cover = hit / small.length;
  // A one-word name inside a much longer one is weaker evidence than two names of the same length.
  return cover * (0.85 + 0.15 * (small.length / large.length));
}

const HOUR = 3_600_000;
// Kalshi publishes when a game should end, so its start is an estimate. Team games must agree within
// this many hours; tennis and other one-off matches move around their day and get a wider window.
const TEAM_WINDOW_H = 9;
const MATCH_WINDOW_H = 40;
const MIN_NAME = 0.6;

function isMatchPlay(kalshi: PredictionMarket): boolean {
  return /MATCH$/.test(kalshi.seriesTicker ?? '');
}

export function matchSports(polymarket: PredictionMarket[], kalshi: PredictionMarket[]): SportsPair[] {
  const pm = polymarket.filter((market) => market.sport);
  const ks = kalshi.filter((market) => market.sport);

  // Index Kalshi sides by every word of the side's name.
  const byToken = new Map<string, PredictionMarket[]>();
  for (const market of ks) {
    for (const token of new Set(nameTokens(market.sport!.side))) {
      const bucket = byToken.get(token);
      if (bucket) bucket.push(market);
      else byToken.set(token, [market]);
    }
  }

  // US leagues: Polymarket names the nickname ("Lakers") and Kalshi the city ("Los Angeles L"), so the
  // names share no word. Both venues do carry the same short code (LAL), which is matched instead.
  const byCode = new Map<string, PredictionMarket[]>();
  for (const market of ks) {
    const code = market.sport!.code;
    if (!code) continue;
    const bucket = byCode.get(code);
    if (bucket) bucket.push(market);
    else byCode.set(code, [market]);
  }
  const pmOpponentCode = new Map<string, string | undefined>();
  for (const market of pm) if (market.id.includes('#')) pmOpponentCode.set(market.id, pm.find((other) => other.id === market.id.replace(/#(\d)$/, (_, n) => `#${1 - Number(n)}`))?.sport?.code);
  const ksOpponentCode = (market: PredictionMarket) => ks.find((other) => other !== market && other.id.startsWith(market.id.slice(0, market.id.lastIndexOf('-') + 1)))?.sport?.code;

  const candidates: SportsPair[] = [];
  for (const p of pm) {
    const side = p.sport!;
    const seen = new Set<PredictionMarket>();
    for (const token of nameTokens(side.side)) for (const market of byToken.get(token) ?? []) seen.add(market);
    if (side.code) for (const market of byCode.get(side.code) ?? []) seen.add(market);
    for (const k of seen) {
      const other = k.sport!;
      // Schools and clubs often field a men's and a women's side on the same day. Players are unique, so match play skips this.
      if (!isMatchPlay(k) && Boolean(side.women) !== Boolean(other.women)) continue;
      const sameCodes = Boolean(side.code) && side.code === other.code && Boolean(pmOpponentCode.get(p.id)) && pmOpponentCode.get(p.id) === ksOpponentCode(k);
      const own = Math.max(nameScore(side.side, other.side), sameCodes ? 0.86 : 0);
      const opp = Math.max(nameScore(side.opponent, other.opponent), sameCodes ? 0.86 : 0);
      if (own < MIN_NAME || opp < MIN_NAME) continue;
      // The same pairing the wrong way round ("A beats B" against "B beats A") must not score.
      if (nameScore(side.side, other.opponent) > own && nameScore(side.opponent, other.side) > opp) continue;
      const gap = side.startsAt !== null && other.startsAt !== null ? Math.abs(side.startsAt - other.startsAt) / HOUR : null;
      if (gap === null || gap > (isMatchPlay(k) ? MATCH_WINDOW_H : TEAM_WINDOW_H)) continue;
      candidates.push({ polymarket: p, kalshi: k, similarity: Math.min(own, opp), startGapHours: gap });
    }
  }

  // One partner each: best names first, then the closest start.
  candidates.sort((a, b) => b.similarity - a.similarity || (a.startGapHours ?? 99) - (b.startGapHours ?? 99));
  const usedPm = new Set<string>();
  const usedKs = new Set<string>();
  const out: SportsPair[] = [];
  for (const pair of candidates) {
    if (usedPm.has(pair.polymarket.id) || usedKs.has(pair.kalshi.id)) continue;
    usedPm.add(pair.polymarket.id);
    usedKs.add(pair.kalshi.id);
    out.push(pair);
  }
  return out;
}

// ── Rules ────────────────────────────────────────────────────────────────────
//
// Game markets are written from a handful of templates on each venue. The checks below look for the
// clauses that decide whether "this side wins" pays the same on both: what counts as a win, what a draw
// does, and what a game that is never played does.

const has = (text: string, pattern: RegExp) => pattern.test(text);

export function checkSportsRules(pm: PredictionMarket, ks: PredictionMarket, pair: { similarity: number; startGapHours: number | null }): RuleReport & { recognised: boolean } {
  const p = (pm.rules ?? '').replace(/\s+/g, ' ');
  const k = (ks.rules ?? '').replace(/\s+/g, ' ');
  const checks: RuleCheck[] = [];
  let verdict = 'same' as RuleReport['verdict'];
  let widerYes = null as RuleReport['widerYes'];
  let recognised = true;
  const worse = (next: RuleReport['verdict']) => {
    const rank = { same: 0, 'one-way': 1, unclear: 2, different: 3 } as const;
    if (rank[next] > rank[verdict]) verdict = next;
  };

  checks.push({
    name: 'Same game',
    status: pair.similarity >= 0.85 && (pair.startGapHours ?? 99) <= 6 ? 'pass' : 'warn',
    detail: `${pm.sport?.side} against ${pm.sport?.opponent} on Polymarket, ${ks.sport?.side} against ${ks.sport?.opponent} on Kalshi. Start times ${pair.startGapHours === null ? 'unknown' : `${pair.startGapHours.toFixed(1)} hours apart`} (Kalshi's is estimated from its expected end).`,
  });
  if (pair.similarity < 0.85) worse('unclear');

  if (!p || !k) {
    checks.push({ name: 'Rules text', status: 'warn', detail: 'One venue returned no rules text.' });
    return { verdict: 'unclear', widerYes: null, checks, recognised: false };
  }

  // What counts as a win.
  const ksRegulation = has(k, /90 minutes|regulation|does not include extra time/i);
  const pmRegulation = has(p, /90 minutes|regular time|regulation|stoppage/i);
  const pmYesNo = !pm.sport?.twoWay;
  if (ks.sport?.draw || ksRegulation) {
    if (pmYesNo) {
      const ok = ksRegulation === pmRegulation || (ksRegulation && pmRegulation);
      checks.push({
        name: 'What counts as a win',
        status: ok ? 'pass' : 'warn',
        detail: ok ? 'Both pay only on a win in regular time; a draw pays NO on both.' : 'One venue counts regular time only and the other does not say so.',
      });
      if (!ok) worse('unclear');
    } else {
      // Kalshi has a separate draw market, Polymarket splits a draw 50-50 between the two sides.
      checks.push({
        name: 'Draws',
        status: 'one-way',
        detail: 'Kalshi pays NO on this side if the game is drawn; Polymarket splits a draw 50-50. Only YES on Polymarket with NO on Kalshi is covered in a draw.',
      });
      worse('one-way');
      widerYes = 'polymarket';
    }
  } else if (pmYesNo) {
    checks.push({ name: 'Draws', status: 'warn', detail: 'Polymarket lists a draw outcome for this game and Kalshi does not.' });
    worse('unclear');
    recognised = false;
  } else {
    checks.push({ name: 'What counts as a win', status: 'pass', detail: 'Both pay on the official winner, overtime included, with no draw outcome on either.' });
  }

  // A game that is never played.
  const ksFair = has(k, /fair (market )?price|\$0\.50/i);
  const pmHalf = has(p, /50-50|50\/50/i);
  const pmFair = has(p, /last fair market price/i);
  const pmNo = pmYesNo && has(p, /will resolve to "No"/i);
  if (ksFair && pmNo) {
    checks.push({
      name: 'Game never played',
      status: 'one-way',
      detail: 'If the game is cancelled Polymarket pays NO and Kalshi settles at a fair price. Only YES on Kalshi with NO on Polymarket is covered then.',
    });
    if (verdict === 'one-way' && widerYes === 'polymarket') worse('unclear');
    else {
      worse('one-way');
      widerYes = 'kalshi';
    }
  } else if (ksFair && (pmHalf || pmFair)) {
    checks.push({
      name: 'Game never played',
      status: 'warn',
      detail: `If the game is cancelled, forfeited before it starts or pushed back past each venue's window, Kalshi settles at a fair price or 50¢ and Polymarket ${pmHalf ? 'splits 50-50' : 'at its last fair price'}. The two can differ and the windows are not identical, so a game that is not played can lose money on the pair.`,
    });
  } else {
    checks.push({ name: 'Game never played', status: 'warn', detail: 'Could not find how one of the venues settles a cancelled game.' });
    worse('unclear');
    recognised = false;
  }

  // Retirements and walkovers (tennis and similar).
  if (has(k, /retirement/i)) {
    const ok = has(k, /retirement, default, or disqualification/i) && has(p, /retires or is disqualified/i);
    checks.push({
      name: 'Retirements',
      status: ok ? 'pass' : 'warn',
      detail: ok ? 'Both pay the official winner if a match that started ends by retirement or disqualification.' : 'The two venues word retirements and walkovers differently.',
    });
    if (!ok) worse('unclear');
  }

  // Maps against matches in esports, halves against full games.
  const part = /\b(map \d|game \d|first half|1st half|quarter|set \d|first set|inning)\b/i;
  if (has(pm.title + ' ' + p.slice(0, 300), part) !== has(ks.title + ' ' + k.slice(0, 300), part)) {
    checks.push({ name: 'Whole game', status: 'fail', detail: 'One venue appears to be about part of the game (a map, half or set) and the other about the whole.' });
    worse('different');
  }

  return { verdict, widerYes, checks, recognised: recognised && verdict !== 'unclear' && verdict !== 'different' };
}
