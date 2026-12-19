// Player props: does the price of an over/under already contain the situation the game is played in?
//
// For every player, game and stat the "line" is the Kalshi strike whose price sat closest to 50 cents
// shortly before tip-off. The question asked of each situation (second night of a back-to-back, a long
// flight, altitude, a generous opponent, a hot streak ...) is whether overs or unders on those lines paid
// more often than their price said. The answer is then put through the same written verification
// criteria as the rest of Lagoon's discovery work, and shown as the same pass/fail scorecard.
//
// Pure functions: nothing here touches the database or the network.

import { kalshiFee } from '@/lib/prediction/fees';
import { milesBetween, TEAMS } from '@/lib/props/teams';
import { falseDiscoveryAdjust, normalTail } from '@/lib/research/correlation';
import { CRITERION_ORDER, type Check, type Criteria, type CriterionId, type Verdict } from '@/lib/research/discovery';
import { mulberry32 } from '@/lib/research/event-study';

export type Stat = 'pts' | 'reb' | 'ast';
export type Scope = 'all' | Stat;
export type Side = 'over' | 'under';

export const STAT_LABELS: Record<Scope, string> = { all: 'points, rebounds and assists', pts: 'points', reb: 'rebounds', ast: 'assists' };
const SCOPES: Scope[] = ['all', 'pts', 'reb', 'ast'];

// Regular seasons, read off the gaps in Kalshi's schedule (pre-season ends, then games every night).
// The end of 2026-27 is not published on Kalshi yet and is assumed.
export const SEASONS = [
  { id: '2025-26', from: '2025-10-21', to: '2026-04-12' },
  { id: '2026-27', from: '2026-10-20', to: '2027-04-11' },
];
export const HOLDOUT_SEASON = '2026-27';
export const seasonOf = (day: string) => SEASONS.find((season) => day >= season.from && day <= season.to)?.id ?? null;

// ── Inputs ───────────────────────────────────────────────────────────────────────────────────────────

export interface GameRow {
  gameKey: string;
  day: string;
  away: string;
  home: string;
  tip: number | null;
}

export interface QuoteRow {
  ticker: string;
  stat: Stat;
  gameKey: string;
  team: string;
  playerId: string;
  player: string;
  strike: number;
  bid: number; // best YES bid shortly before tip
  ask: number;
  result?: 'yes' | 'no'; // absent for a prop that has not settled
}

// ── Situation of one team in one game ────────────────────────────────────────────────────────────────

export interface TeamContext {
  gameKey: string;
  day: string;
  team: string;
  opp: string;
  home: boolean;
  restDays: number | null; // full days off since the previous game; 0 = back-to-back
  oppRestDays: number | null;
  threeInFour: boolean;
  miles: number | null; // from the previous game's arena to this one
  zonesEast: number | null; // time zones crossed since the previous game; positive = eastward
  roadStreak: number; // consecutive road games, this one included (0 at home)
  firstHomeAfterTrip: boolean;
  altitudeVisit: boolean;
  localTipHour: number | null;
  weekday: number; // 0 = Sunday, of the US game date
  slate: number; // regular-season games that day
}

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
const HIGH_ARENAS = new Set(['DEN', 'UTA']);

// Daylight saving in the US runs from the second Sunday of March to the first Sunday of November;
// 8 March to 1 November is within a week of that in every year, and Phoenix stays on standard time.
const dst = (day: string, team: string) => (team !== 'PHX' && day.slice(5) >= '03-08' && day.slice(5) < '11-01' ? 1 : 0);

export const contextKey = (gameKey: string, team: string) => `${gameKey}:${team}`;

export function buildContexts(games: GameRow[]): Map<string, TeamContext> {
  const sorted = games.filter((game) => TEAMS[game.away] && TEAMS[game.home]).sort((a, b) => a.day.localeCompare(b.day) || (a.tip ?? 0) - (b.tip ?? 0));
  const slate = new Map<string, number>();
  for (const game of sorted) slate.set(game.day, (slate.get(game.day) ?? 0) + 1);

  const history = new Map<string, GameRow[]>();
  const rest = new Map<string, number | null>();
  const out = new Map<string, TeamContext>();
  // First the rest of each side, so each can see the other's.
  for (const game of sorted) {
    for (const team of [game.away, game.home]) {
      const past = history.get(team) ?? [];
      const previous = past[past.length - 1];
      const gap = previous ? dayNumber(game.day) - dayNumber(previous.day) - 1 : null;
      rest.set(contextKey(game.gameKey, team), gap !== null && gap >= 0 && gap <= 9 ? gap : null);
    }
    for (const team of [game.away, game.home]) {
      const past = history.get(team) ?? [];
      const previous = past[past.length - 1];
      const restDays = rest.get(contextKey(game.gameKey, team)) ?? null;
      const home = team === game.home;
      const venue = TEAMS[game.home];
      const from = previous && restDays !== null ? TEAMS[previous.home] : null;
      let roadStreak = 0;
      let priorRoad = 0;
      for (let index = past.length - 1; index >= 0 && past[index].home !== team && dayNumber(game.day) - dayNumber(past[index].day) <= 14; index -= 1) priorRoad += 1;
      if (!home) roadStreak = priorRoad + 1;
      const twoBack = past[past.length - 2];
      out.set(contextKey(game.gameKey, team), {
        gameKey: game.gameKey,
        day: game.day,
        team,
        opp: home ? game.away : game.home,
        home,
        restDays,
        oppRestDays: rest.get(contextKey(game.gameKey, home ? game.away : game.home)) ?? null,
        threeInFour: Boolean(twoBack) && dayNumber(game.day) - dayNumber(twoBack.day) <= 3,
        miles: from ? milesBetween(from, venue) : null,
        zonesEast: from ? venue.utc - from.utc : null,
        roadStreak,
        firstHomeAfterTrip: home && priorRoad >= 3,
        altitudeVisit: !home && HIGH_ARENAS.has(game.home),
        localTipHour: game.tip ? (new Date(game.tip).getUTCHours() + new Date(game.tip).getUTCMinutes() / 60 + venue.utc + dst(game.day, game.home) + 24) % 24 : null,
        weekday: new Date(`${game.day}T12:00:00Z`).getUTCDay(),
        slate: slate.get(game.day) ?? 0,
      });
    }
    for (const team of [game.away, game.home]) history.set(team, [...(history.get(team) ?? []), game]);
  }
  return out;
}

// ── Observations: one line per player, game and stat ─────────────────────────────────────────────────

export interface Observation {
  ticker: string;
  stat: Stat;
  gameKey: string;
  day: string;
  season: string;
  team: string;
  playerId: string;
  player: string;
  strike: number;
  bid: number;
  ask: number;
  mid: number;
  yes: 0 | 1 | null; // null = not settled yet (a live prop)
  ctx: TeamContext;
  form: number | null; // overs in the player's previous five lines for this stat
  oppRank: number | null; // 1 = the opponent whose opponents have beaten their lines most, 30 = least
}

export const LINE_RULES = { minMid: 0.3, maxMid: 0.7, maxSpread: 0.1 };

// The line: of a player's strikes for one stat in one game, the tradable one priced closest to 50¢.
export function pickLines(quotes: QuoteRow[]): QuoteRow[] {
  const best = new Map<string, QuoteRow>();
  for (const quote of quotes) {
    const mid = (quote.bid + quote.ask) / 2;
    if (!(quote.bid > 0) || !(quote.ask < 1) || quote.ask - quote.bid > LINE_RULES.maxSpread + 1e-9 || mid < LINE_RULES.minMid || mid > LINE_RULES.maxMid) continue;
    const key = `${quote.gameKey}:${quote.playerId}:${quote.stat}`;
    const held = best.get(key);
    if (!held || Math.abs(mid - 0.5) < Math.abs((held.bid + held.ask) / 2 - 0.5) - 1e-9) best.set(key, quote);
  }
  return [...best.values()];
}

const OPP_MIN = 40; // lines against an opponent before its record counts
const FORM_GAMES = 5;

export function buildObservations(quotes: QuoteRow[], contexts: Map<string, TeamContext>): Observation[] {
  const lines = pickLines(quotes)
    .map((quote) => ({ quote, ctx: contexts.get(contextKey(quote.gameKey, quote.team)) }))
    .filter((item): item is { quote: QuoteRow; ctx: TeamContext } => Boolean(item.ctx) && seasonOf(item.ctx!.day) !== null)
    .sort((a, b) => a.ctx.day.localeCompare(b.ctx.day) || a.quote.gameKey.localeCompare(b.quote.gameKey));

  const playerPast = new Map<string, number[]>();
  // Per season, stat and opponent: how the lines of players facing that opponent have settled so far.
  const allowed = new Map<string, { sum: number; n: number }>();
  const out: Observation[] = [];

  let index = 0;
  while (index < lines.length) {
    // Everything on one date is scored with what was known before that date.
    let end = index;
    while (end < lines.length && lines[end].ctx.day === lines[index].ctx.day) end += 1;
    const ranks = new Map<string, number>();
    const season = seasonOf(lines[index].ctx.day)!;
    for (const stat of ['pts', 'reb', 'ast'] as Stat[]) {
      const table = Object.keys(TEAMS)
        .map((team) => ({ team, record: allowed.get(`${season}:${stat}:${team}`) }))
        .filter((row) => row.record && row.record.n >= OPP_MIN)
        .map((row) => ({ team: row.team, rate: row.record!.sum / row.record!.n }))
        .sort((a, b) => b.rate - a.rate);
      if (table.length >= 24) table.forEach((row, position) => ranks.set(`${stat}:${row.team}`, Math.round((position / (table.length - 1)) * 29) + 1));
    }
    for (let at = index; at < end; at += 1) {
      const { quote, ctx } = lines[at];
      const past = playerPast.get(`${quote.playerId}:${quote.stat}`) ?? [];
      const recent = past.slice(-FORM_GAMES);
      out.push({
        ticker: quote.ticker,
        stat: quote.stat,
        gameKey: quote.gameKey,
        day: ctx.day,
        season,
        team: quote.team,
        playerId: quote.playerId,
        player: quote.player,
        strike: quote.strike,
        bid: quote.bid,
        ask: quote.ask,
        mid: (quote.bid + quote.ask) / 2,
        yes: quote.result === 'yes' ? 1 : quote.result === 'no' ? 0 : null,
        ctx,
        form: recent.length === FORM_GAMES ? recent.reduce((sum, value) => sum + value, 0) : null,
        oppRank: ranks.get(`${quote.stat}:${ctx.opp}`) ?? null,
      });
    }
    for (let at = index; at < end; at += 1) {
      const { quote, ctx } = lines[at];
      if (!quote.result) continue;
      const yes = quote.result === 'yes' ? 1 : 0;
      const key = `${quote.playerId}:${quote.stat}`;
      playerPast.set(key, [...(playerPast.get(key) ?? []), yes]);
      const record = allowed.get(`${season}:${quote.stat}:${ctx.opp}`) ?? { sum: 0, n: 0 };
      record.sum += yes - (quote.bid + quote.ask) / 2;
      record.n += 1;
      allowed.set(`${season}:${quote.stat}:${ctx.opp}`, record);
    }
    index = end;
  }
  return out;
}

// ── Conditions ───────────────────────────────────────────────────────────────────────────────────────

export interface Condition {
  id: string;
  phrase: string; // reads after "Players ..."
  short?: string; // for chart labels and chips, where the full phrase does not fit
  family: 'rest' | 'travel' | 'altitude' | 'venue' | 'opponent' | 'form' | 'control';
  mechanism: 'plausible' | 'none';
  why: string;
  parents?: string[]; // simpler conditions this one narrows
  test: (obs: Observation) => boolean;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const CONDITIONS: Condition[] = [
  { id: 'home', phrase: 'playing at home', family: 'venue', mechanism: 'plausible', why: 'Home teams shoot and are officiated slightly better; the oldest split there is, so the likeliest to be priced.', test: (o) => o.ctx.home },
  { id: 'away', phrase: 'playing on the road', family: 'venue', mechanism: 'plausible', why: 'The mirror of home advantage.', test: (o) => !o.ctx.home },
  { id: 'b2b', phrase: 'on the second night of a back-to-back', family: 'rest', mechanism: 'plausible', why: 'Tired legs and managed minutes: coaches shorten rotations or rest starters.', test: (o) => o.ctx.restDays === 0 },
  { id: 'b2b-away', short: 'on a back-to-back, on the road', phrase: 'on the second night of a back-to-back, on the road', family: 'rest', mechanism: 'plausible', why: 'Fatigue plus a flight the night before.', parents: ['b2b', 'away'], test: (o) => o.ctx.restDays === 0 && !o.ctx.home },
  { id: '3in4', phrase: 'in a third game in four nights', family: 'rest', mechanism: 'plausible', why: 'Accumulated fatigue.', test: (o) => o.ctx.threeInFour },
  { id: 'rest2', phrase: 'with two or more days off beforehand', family: 'rest', mechanism: 'plausible', why: 'Fresh legs; also rust after a long break.', test: (o) => (o.ctx.restDays ?? -1) >= 2 },
  { id: 'rest3', phrase: 'with three or more days off beforehand', family: 'rest', mechanism: 'plausible', why: 'Fresh legs; also rust after a long break.', parents: ['rest2'], test: (o) => (o.ctx.restDays ?? -1) >= 3 },
  { id: 'opp-b2b', short: 'facing a team on a back-to-back', phrase: 'facing a team on the second night of a back-to-back', family: 'rest', mechanism: 'plausible', why: 'A tired defence gives up more.', test: (o) => o.ctx.oppRestDays === 0 },
  { id: 'rest-edge', short: 'with 2+ more days of rest than the opponent', phrase: 'with at least two more days of rest than the opponent', family: 'rest', mechanism: 'plausible', why: 'Rest advantage.', test: (o) => o.ctx.restDays !== null && o.ctx.oppRestDays !== null && o.ctx.restDays - o.ctx.oppRestDays >= 2 },
  { id: 'rest-deficit', short: 'with 2+ fewer days of rest than the opponent', phrase: 'with at least two fewer days of rest than the opponent', family: 'rest', mechanism: 'plausible', why: 'Rest disadvantage.', test: (o) => o.ctx.restDays !== null && o.ctx.oppRestDays !== null && o.ctx.oppRestDays - o.ctx.restDays >= 2 },
  { id: 'long-flight', short: 'after a 1,000+ mile trip on short rest', phrase: 'who travelled 1,000+ miles since a game one or two nights earlier', family: 'travel', mechanism: 'plausible', why: 'A long flight on short rest.', test: (o) => (o.ctx.miles ?? 0) >= 1000 && (o.ctx.restDays ?? 9) <= 1 },
  { id: 'zones-east', short: 'after crossing 2+ time zones eastward', phrase: 'who crossed two or more time zones eastward since their last game', family: 'travel', mechanism: 'plausible', why: 'Eastward travel shortens the body-clock day; the game feels earlier but sleep is lost.', test: (o) => (o.ctx.zonesEast ?? 0) >= 2 },
  { id: 'zones-west', short: 'after crossing 2+ time zones westward', phrase: 'who crossed two or more time zones westward since their last game', family: 'travel', mechanism: 'plausible', why: 'A late tip by the body clock.', test: (o) => (o.ctx.zonesEast ?? 0) <= -2 },
  { id: 'road-3', phrase: 'in the third or later straight road game', family: 'travel', mechanism: 'plausible', why: 'Road-trip fatigue.', parents: ['away'], test: (o) => o.ctx.roadStreak >= 3 },
  { id: 'home-return', short: 'first home game after 3+ on the road', phrase: 'in the first home game after three or more on the road', family: 'travel', mechanism: 'plausible', why: 'The "first game back" let-down coaches talk about.', parents: ['home'], test: (o) => o.ctx.firstHomeAfterTrip },
  { id: 'altitude', phrase: 'visiting Denver or Utah', family: 'altitude', mechanism: 'plausible', why: 'Thin air tires visitors who are not acclimatised.', parents: ['away'], test: (o) => o.ctx.altitudeVisit },
  { id: 'altitude-short', short: 'visiting Denver or Utah on short rest', phrase: 'visiting Denver or Utah with at most one day off', family: 'altitude', mechanism: 'plausible', why: 'Thin air with no time to adjust.', parents: ['altitude', 'away'], test: (o) => o.ctx.altitudeVisit && (o.ctx.restDays ?? 9) <= 1 },
  { id: 'altitude-home', phrase: 'of Denver and Utah, at home', family: 'altitude', mechanism: 'plausible', why: 'The acclimatised side of the altitude effect.', parents: ['home'], test: (o) => o.ctx.home && HIGH_ARENAS.has(o.team) },
  { id: 'early-tip', phrase: 'in a game tipping before 3 p.m. local time', family: 'venue', mechanism: 'plausible', why: 'Afternoon games break routines; shooting is often said to suffer.', test: (o) => o.ctx.localTipHour !== null && o.ctx.localTipHour < 15 },
  { id: 'opp-soft', short: 'facing a team that has been giving up overs', phrase: 'facing one of the six teams whose opponents have beaten these lines most often this season', family: 'opponent', mechanism: 'plausible', why: 'A defence that keeps giving up more than the market expects, if the market is slow to adjust.', test: (o) => o.oppRank !== null && o.oppRank <= 6 },
  { id: 'opp-tough', short: 'facing a team that has been holding lines under', phrase: 'facing one of the six teams whose opponents have beaten these lines least often this season', family: 'opponent', mechanism: 'plausible', why: 'A defence that keeps holding players under, if the market is slow to adjust.', test: (o) => o.oppRank !== null && o.oppRank >= 25 },
  { id: 'hot', short: 'after beating the line in 4 or 5 of the last 5', phrase: 'who beat their line in four or five of their last five games', family: 'form', mechanism: 'plausible', why: 'Either the line lags a real change in role, or bettors chase the streak and it overshoots.', test: (o) => o.form !== null && o.form >= 4 },
  { id: 'cold', short: 'after beating the line in 0 or 1 of the last 5', phrase: 'who beat their line in none or one of their last five games', family: 'form', mechanism: 'plausible', why: 'Either the line lags a real change in role, or bettors give up on the player and it overshoots.', test: (o) => o.form !== null && o.form <= 1 },
  ...WEEKDAYS.map(
    (name, weekday): Condition => ({ id: `dow-${weekday}`, phrase: `playing on a ${name}`, family: 'control', mechanism: 'none', why: 'No reason a weekday should matter. Included on purpose: if one of these "wins", it shows what coincidence looks like.', test: (o) => o.ctx.weekday === weekday }),
  ),
  { id: 'slate-big', phrase: 'on a night with eleven or more games', family: 'control', mechanism: 'none', why: 'No clear reason; a control.', test: (o) => o.ctx.slate >= 11 },
  { id: 'slate-small', phrase: 'on a night with three or fewer games', family: 'control', mechanism: 'none', why: 'No clear reason; a control.', test: (o) => o.ctx.slate <= 3 },
];

export const shortPhrase = (id: string) => {
  const condition = CONDITIONS.find((item) => item.id === id);
  return condition?.short ?? condition?.phrase ?? id;
};
export const conditionById = (id: string) => CONDITIONS.find((condition) => condition.id === id) ?? null;
export const findingKey = (conditionId: string, scope: Scope) => `${conditionId}>${scope}`;
export const matches = (obs: Observation, conditionId: string, scope: Scope) => (scope === 'all' || obs.stat === scope) && Boolean(conditionById(conditionId)?.test(obs));

// ── Money ────────────────────────────────────────────────────────────────────────────────────────────

const FEE_LOT = 100; // fees are rounded up per order; a 100-contract order is the yardstick
export const feePer = (price: number) => kalshiFee(price, FEE_LOT) / FEE_LOT;
export const sidePrice = (obs: Pick<Observation, 'bid' | 'ask'>, side: Side) => (side === 'over' ? obs.ask : 1 - obs.bid);

// Profit per contract from taking `side` at the quoted price and holding to settlement, after the fee.
export function netPer(obs: Observation, side: Side): number {
  const price = sidePrice(obs, side);
  const won = side === 'over' ? obs.yes === 1 : obs.yes === 0;
  return (won ? 1 : 0) - price - feePer(price);
}

// ── Findings ─────────────────────────────────────────────────────────────────────────────────────────

export interface Tally {
  n: number; // lines
  games: number; // team-games (lines in one team's game share the situation, so these are the independent units)
  hitRate: number; // how often `side` won
  implied: number; // what the mid price said it would
  edge: number; // hitRate - implied, in probability points
  cost: number; // half-spread plus fee, per contract
  net: number; // average profit per contract after paying the quoted price and the fee
  z: number;
}

export interface PropFinding {
  key: string;
  conditionId: string;
  phrase: string;
  family: Condition['family'];
  scope: Scope;
  side: Side;
  sentence: string;
  discovery: Tally;
  rest: { n: number; edge: number }; // the same side on every other line in scope
  months: Array<{ month: string; n: number; edge: number; agrees: boolean }>;
  p: number;
  q: number;
  noiseShare: number;
  simpler: string | null;
  mechanism: { tag: 'plausible' | 'none'; note: string };
  holdout: (Tally & { p: number; alpha: number; looks: number }) | null;
  checks: Check[];
  verdict: Verdict;
  failed: number;
  promotable: boolean;
}

interface Cluster {
  resid: number; // sum of (yes - mid) over the cluster's lines
  n: number;
}

function tally(observations: Observation[], side: Side): Tally {
  const sign = side === 'over' ? 1 : -1;
  const clusters = new Map<string, Cluster>();
  let hits = 0;
  let implied = 0;
  let cost = 0;
  let net = 0;
  for (const obs of observations) {
    const key = contextKey(obs.gameKey, obs.team);
    const cluster = clusters.get(key) ?? { resid: 0, n: 0 };
    cluster.resid += (obs.yes ?? 0) - obs.mid;
    cluster.n += 1;
    clusters.set(key, cluster);
    hits += side === 'over' ? (obs.yes ?? 0) : 1 - (obs.yes ?? 0);
    implied += side === 'over' ? obs.mid : 1 - obs.mid;
    const price = sidePrice(obs, side);
    cost += price - (side === 'over' ? obs.mid : 1 - obs.mid) + feePer(price);
    net += netPer(obs, side);
  }
  const n = observations.length;
  let sum = 0;
  let squares = 0;
  for (const cluster of clusters.values()) {
    sum += cluster.resid;
    squares += cluster.resid ** 2;
  }
  return {
    n,
    games: clusters.size,
    hitRate: n ? hits / n : 0,
    implied: n ? implied / n : 0,
    edge: n ? (sign * sum) / n : 0,
    cost: n ? cost / n : 0,
    net: n ? net / n : 0,
    z: squares > 0 ? (sign * sum) / Math.sqrt(squares) : 0,
  };
}

export interface Calibration {
  scope: Scope;
  n: number;
  overRate: number;
  implied: number;
  overNet: number;
  underNet: number;
}

export interface AnalysisResult {
  at: number;
  criteria: Criteria;
  coverage: { from: string | null; to: string | null; lines: number; discoveryLines: number; holdoutLines: number; games: number; players: number; perStat: Record<Stat, number> };
  holdoutStart: string;
  calibration: Calibration[];
  tests: number;
  noise: { shuffles: number; bar: number; strongestReal: number };
  findings: PropFinding[];
  counts: { valid: number; candidate: number; invalid: number; controlsPassingNoise: number };
  holdoutLooks: number;
}

const check = (id: CriterionId, label: string, status: Check['status'], required: boolean, detail: string): Check => ({ id, label, status, required, detail });
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const cents = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)}¢`;

const LABELS: Record<CriterionId, string> = {
  sample: 'Enough examples',
  multiple: 'Survives the multiple-testing penalty',
  noise: 'Beats shuffled noise',
  simpler: 'Not explained by a simpler pattern',
  stability: 'Consistent month to month',
  costs: 'Still pays after the spread and fee',
  timing: 'Knowable before tip-off',
  mechanism: 'Plausible reason',
  holdout: 'Holds on the season held back',
};

export function analyze(observations: Observation[], criteria: Criteria, now = Date.now(), seed = 7): AnalysisResult {
  const settled = observations.filter((obs) => obs.yes !== null);
  const discovery = settled.filter((obs) => obs.season !== HOLDOUT_SEASON);
  const holdout = settled.filter((obs) => obs.season === HOLDOUT_SEASON);
  const inScope = (list: Observation[], scope: Scope) => (scope === 'all' ? list : list.filter((obs) => obs.stat === scope));

  // Every test in the family, with its direction chosen by the discovery data.
  const raw = [] as Array<{ condition: Condition; scope: Scope; hit: Observation[]; miss: Observation[]; side: Side; stats: Tally }>;
  for (const scope of SCOPES) {
    const pool = inScope(discovery, scope);
    for (const condition of CONDITIONS) {
      const hit: Observation[] = [];
      const miss: Observation[] = [];
      for (const obs of pool) (condition.test(obs) ? hit : miss).push(obs);
      if (hit.length === 0) continue;
      const over = tally(hit, 'over');
      const side: Side = over.z >= 0 ? 'over' : 'under';
      raw.push({ condition, scope, hit, miss, side, stats: side === 'over' ? over : tally(hit, 'under') });
    }
  }
  const pValues = raw.map((test) => 2 * normalTail(Math.abs(test.stats.z)));
  const qValues = falseDiscoveryAdjust(pValues);

  // Shuffled noise: flip the sign of each team-game's surprise at random, which destroys any real link
  // between situation and outcome but keeps how lines in one game move together and how the tests
  // overlap. The strongest "finding" in each shuffled run is what chance alone produces.
  const clusterIds = new Map<string, number>();
  for (const obs of discovery) {
    const key = contextKey(obs.gameKey, obs.team);
    if (!clusterIds.has(key)) clusterIds.set(key, clusterIds.size);
  }
  const packed = raw.map((test) => {
    const sums = new Map<number, number>();
    for (const obs of test.hit) {
      const id = clusterIds.get(contextKey(obs.gameKey, obs.team))!;
      sums.set(id, (sums.get(id) ?? 0) + (obs.yes ?? 0) - obs.mid);
    }
    const ids = Int32Array.from(sums.keys());
    const values = Float64Array.from(sums.values());
    let squares = 0;
    for (const value of values) squares += value * value;
    return { ids, values, scale: Math.sqrt(squares), enough: test.stats.games >= criteria.minSample };
  });
  const random = mulberry32(seed);
  const maxima: number[] = [];
  const signs = new Float64Array(clusterIds.size);
  for (let run = 0; run < criteria.shuffles; run += 1) {
    for (let index = 0; index < signs.length; index += 1) signs[index] = random() < 0.5 ? -1 : 1;
    let max = 0;
    for (const test of packed) {
      if (!test.enough || test.scale === 0) continue;
      let sum = 0;
      for (let index = 0; index < test.ids.length; index += 1) sum += signs[test.ids[index]] * test.values[index];
      max = Math.max(max, Math.abs(sum) / test.scale);
    }
    maxima.push(max);
  }
  maxima.sort((a, b) => a - b);
  const bar = maxima.length ? maxima[Math.min(maxima.length - 1, Math.floor(criteria.noisePercentile * maxima.length))] : Infinity;

  const byKey = new Map(raw.map((test, index) => [findingKey(test.condition.id, test.scope), { test, index }]));
  const required = criteria.required;

  const drafts = raw.map((test, index) => {
    const { condition, scope, side, stats } = test;
    const absZ = Math.abs(stats.z);
    const noiseShare = maxima.length ? maxima.filter((value) => value < absZ).length / maxima.length : 0;
    const restStats = tally(test.miss, side);

    const monthMap = new Map<string, Observation[]>();
    for (const obs of test.hit) monthMap.set(obs.day.slice(0, 7), [...(monthMap.get(obs.day.slice(0, 7)) ?? []), obs]);
    const months = [...monthMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, list]) => {
        const stat = tally(list, side);
        return { month, n: list.length, edge: stat.edge, agrees: stat.edge > 0 };
      });
    const counted = months.filter((month) => month.n >= 15);
    const agreeing = counted.filter((month) => month.agrees).length;

    // A simpler explanation: the same bet with no condition at all, or a broader condition this one narrows.
    let simpler: string | null = null;
    const diffSe = Math.sqrt((stats.edge / (stats.z || Infinity)) ** 2 + (restStats.z ? (restStats.edge / restStats.z) ** 2 : 0));
    const diffZ = diffSe > 0 ? (stats.edge - restStats.edge) / diffSe : 0;
    if (diffZ < 1.64) simpler = `taking the ${side} on every ${scope === 'all' ? '' : `${STAT_LABELS[scope]} `}line, with no condition, does about as well (${pct(restStats.edge)} against ${pct(stats.edge)} here)`;
    for (const parentId of condition.parents ?? []) {
      const parent = byKey.get(findingKey(parentId, scope));
      if (parent && parent.test.side === side && Math.abs(parent.test.stats.z) >= absZ) simpler = `the broader condition "${parent.test.condition.phrase}" is at least as strong`;
    }

    const checks: Check[] = [
      check('sample', LABELS.sample, stats.games >= criteria.minSample ? 'pass' : 'fail', required.sample, `${stats.n} lines across ${stats.games} team-games; the bar is ${criteria.minSample} team-games.`),
      check('multiple', LABELS.multiple, qValues[index] <= criteria.maxFalseDiscovery ? 'pass' : 'fail', required.multiple, `${raw.length} situations were tested at once. After adjusting for that, the chance this is a false alarm is ${pct(qValues[index])}; the bar is ${pct(criteria.maxFalseDiscovery)}.`),
      check('noise', LABELS.noise, absZ > bar ? 'pass' : 'fail', required.noise, `Stronger than the best "finding" in ${pct(noiseShare)} of ${criteria.shuffles} shuffled runs; the bar is ${pct(criteria.noisePercentile)}.`),
      check('simpler', LABELS.simpler, simpler ? 'fail' : 'pass', required.simpler, simpler ? `Fails: ${simpler}.` : `The ${side} does better here than on all other lines (${pct(stats.edge)} against ${pct(restStats.edge)}), and no broader condition explains it.`),
      check(
        'stability',
        LABELS.stability,
        counted.length >= 3 && agreeing / counted.length >= criteria.minYearsConsistent ? 'pass' : 'fail',
        required.stability,
        counted.length >= 3 ? `Pointed the same way in ${agreeing} of ${counted.length} months; the bar is ${pct(criteria.minYearsConsistent)}. One season is all the history Kalshi has, so months stand in for years.` : 'Fewer than three months with 15 or more lines.',
      ),
      check('costs', LABELS.costs, stats.net > 0 ? 'pass' : 'fail', required.costs, `Paying the quoted price and Kalshi's fee: ${cents(stats.net)} a contract on average (edge ${pct(stats.edge)}, cost ${(stats.cost * 100).toFixed(1)}¢).`),
      check('timing', LABELS.timing, 'pass', required.timing, 'Built only from the schedule and from results of earlier games, and priced from the quote five minutes before the scheduled tip.'),
      check('mechanism', LABELS.mechanism, condition.mechanism === 'plausible' ? 'pass' : 'fail', required.mechanism, condition.why),
    ];
    return { test, index, checks, months, noiseShare, restStats, simpler };
  });

  // The held-back season is looked at only for patterns that passed everything else, and every look
  // tightens the bar for all of them.
  const preFailed = (checks: Check[]) => checks.filter((item) => item.required && item.status === 'fail').length;
  const looks = drafts.filter((draft) => preFailed(draft.checks) === 0).length;
  const alpha = looks > 0 ? criteria.holdoutAlpha / looks : criteria.holdoutAlpha;

  const findings: PropFinding[] = drafts.map((draft) => {
    const { condition, scope, side, stats } = draft.test;
    const checks = [...draft.checks];
    let held: PropFinding['holdout'] = null;
    if (preFailed(checks) === 0) {
      const sample = inScope(holdout, scope).filter((obs) => condition.test(obs));
      const result = tally(sample, side);
      const p = normalTail(result.z);
      held = { ...result, p, alpha, looks };
      const enough = result.games >= criteria.minHoldoutSample;
      const passed = enough && p < alpha && result.net > 0;
      checks.push(
        check(
          'holdout',
          LABELS.holdout,
          passed ? 'pass' : 'fail',
          required.holdout,
          enough
            ? `${HOLDOUT_SEASON} so far: ${result.n} lines across ${result.games} team-games, edge ${pct(result.edge)}, ${cents(result.net)} a contract after costs. Chance of a result this good by luck ${pct(p)}; the bar is ${pct(alpha)} (${pct(criteria.holdoutAlpha)} shared across ${looks} look${looks === 1 ? '' : 's'}).`
            : `Only ${result.games} team-games in ${HOLDOUT_SEASON} so far; the bar is ${criteria.minHoldoutSample}.`,
        ),
      );
    } else checks.push(check('holdout', LABELS.holdout, 'na', required.holdout, `Not looked at: the ${HOLDOUT_SEASON} season is opened only for patterns that pass every other required check.`));

    checks.sort((a, b) => CRITERION_ORDER.indexOf(a.id) - CRITERION_ORDER.indexOf(b.id));
    const failed = preFailed(checks);
    const verdict: Verdict = failed === 0 ? 'valid' : 'invalid';
    const scopeText = scope === 'all' ? 'lines' : `${STAT_LABELS[scope]} lines`;
    return {
      key: findingKey(condition.id, scope),
      conditionId: condition.id,
      phrase: condition.phrase,
      family: condition.family,
      scope,
      side,
      sentence: `Players ${condition.phrase}: the ${side} on their ${scopeText} won ${pct(stats.hitRate)} of the time when the price said ${pct(stats.implied)}.`,
      discovery: stats,
      rest: { n: draft.restStats.n, edge: draft.restStats.edge },
      months: draft.months,
      p: pValues[draft.index],
      q: qValues[draft.index],
      noiseShare: draft.noiseShare,
      simpler: draft.simpler,
      mechanism: { tag: condition.mechanism, note: condition.why },
      holdout: held,
      checks,
      verdict,
      failed,
      promotable: verdict === 'valid',
    };
  });
  findings.sort((a, b) => a.failed - b.failed || Math.abs(b.discovery.z) - Math.abs(a.discovery.z));

  const calibration = SCOPES.map((scope): Calibration => {
    const pool = inScope(settled, scope);
    const over = tally(pool, 'over');
    return { scope, n: pool.length, overRate: over.hitRate, implied: over.implied, overNet: over.net, underNet: tally(pool, 'under').net };
  });
  const days = settled.map((obs) => obs.day).sort();
  const perStat = { pts: 0, reb: 0, ast: 0 } as Record<Stat, number>;
  for (const obs of settled) perStat[obs.stat] += 1;

  return {
    at: now,
    criteria,
    coverage: {
      from: days[0] ?? null,
      to: days[days.length - 1] ?? null,
      lines: settled.length,
      discoveryLines: discovery.length,
      holdoutLines: holdout.length,
      games: new Set(settled.map((obs) => obs.gameKey)).size,
      players: new Set(settled.map((obs) => obs.playerId)).size,
      perStat,
    },
    holdoutStart: SEASONS.find((season) => season.id === HOLDOUT_SEASON)!.from,
    calibration,
    tests: raw.length,
    noise: { shuffles: criteria.shuffles, bar, strongestReal: Math.max(0, ...raw.map((test) => (test.stats.games >= criteria.minSample ? Math.abs(test.stats.z) : 0))) },
    findings,
    counts: {
      valid: findings.filter((finding) => finding.verdict === 'valid').length,
      candidate: findings.filter((finding) => finding.failed === 1).length,
      invalid: findings.filter((finding) => finding.verdict === 'invalid').length,
      controlsPassingNoise: findings.filter((finding) => finding.family === 'control' && finding.checks.find((item) => item.id === 'noise')?.status === 'pass').length,
    },
    holdoutLooks: looks,
  };
}

// ── Price ladder calibration: across every quoted strike, not just the line ──────────────────────────

export interface LadderBucket {
  from: number;
  to: number;
  n: number;
  implied: number;
  actual: number;
}

export function ladderCalibration(quotes: QuoteRow[]): LadderBucket[] {
  const buckets = Array.from({ length: 10 }, (_, index) => ({ from: index / 10, to: (index + 1) / 10, n: 0, implied: 0, actual: 0 }));
  for (const quote of quotes) {
    if (!quote.result || !(quote.bid > 0) || !(quote.ask < 1) || quote.ask - quote.bid > 0.15) continue;
    const mid = (quote.bid + quote.ask) / 2;
    const bucket = buckets[Math.min(9, Math.floor(mid * 10))];
    bucket.n += 1;
    bucket.implied += mid;
    bucket.actual += quote.result === 'yes' ? 1 : 0;
  }
  return buckets.filter((bucket) => bucket.n > 0).map((bucket) => ({ ...bucket, implied: bucket.implied / bucket.n, actual: bucket.actual / bucket.n }));
}
