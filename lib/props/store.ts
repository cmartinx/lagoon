// Player props: the database side. Loads what the downloader stored, runs the analysis, compares what
// survived with tonight's Kalshi prices, and keeps a paper book. Nothing here can place an order.

import {
  analyze,
  buildContexts,
  buildObservations,
  feePer,
  findingKey,
  ladderCalibration,
  LINE_RULES,
  matches,
  sidePrice,
  type AnalysisResult,
  type GameRow,
  type LadderBucket,
  type PropFinding,
  type QuoteRow,
  type Scope,
  type Side,
  type Stat,
} from '@/lib/props/analysis';
import { propsDb } from '@/lib/props/db';
import { fetchOpenGames, fetchOpenProps, fetchSettled } from '@/lib/props/history';
import { buildPropCard, PAPER_STAKE, type PropCard } from '@/lib/props/strategy';
import { TEAMS } from '@/lib/props/teams';
import { kalshiFee } from '@/lib/prediction/fees';
import { getCriteria } from '@/lib/research/discovery-store';
import { getResearchMeta, setResearchMeta } from '@/lib/research/weather';

function loadGames(): GameRow[] {
  return propsDb().prepare('SELECT game_key AS gameKey, day, away, home, tip FROM props_games').all() as GameRow[];
}

function loadQuotes(): QuoteRow[] {
  return propsDb()
    .prepare(
      `SELECT ticker, stat, game_key AS gameKey, team, player_id AS playerId, player, strike, pre_bid AS bid, pre_ask AS ask, result
       FROM props_markets WHERE candle_state = 1 AND result IN ('yes', 'no')`,
    )
    .all() as QuoteRow[];
}

export interface DataFacts {
  markets: number;
  settled: number;
  quoted: number;
  waiting: number; // settled pregame markets whose price has not been downloaded yet
  noQuote: number;
  skipped: number; // archived strikes never read because they could not be the line
  hourlyOnly: number;
  voided: number;
  games: number;
  firstDay: string | null;
  lastDay: string | null;
  // Checks on two things this work relies on.
  gamesTimed: number; // games whose start time was read from Kalshi's game record
  hostConfirmed: number; // games whose record names the second team in the ticker as host
  hostContradicted: number;
  hitAfterTipShare: number | null; // share of props that paid out which did so after the scheduled tip (must be all of them)
}

function dataFacts(): DataFacts {
  const db = propsDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS markets, SUM(result IN ('yes','no')) AS settled, SUM(candle_state = 1) AS quoted,
              SUM(candle_state = 0 AND result IN ('yes','no') AND tip IS NOT NULL AND open_time < tip - 600000) AS waiting,
              SUM(candle_state = 2) AS noQuote, SUM(candle_state = 3) AS skipped, SUM(pre_grain = 60) AS hourlyOnly, SUM(result NOT IN ('yes','no')) AS voided
       FROM props_markets`,
    )
    .get() as Record<string, number | null>;
  const games = db.prepare("SELECT COUNT(*) AS games, MIN(day) AS firstDay, MAX(day) AS lastDay FROM props_games WHERE game_key IN (SELECT DISTINCT game_key FROM props_markets)").get() as { games: number; firstDay: string | null; lastDay: string | null };
  const hosts = db.prepare("SELECT SUM(tip_source = 'milestone') AS timed, SUM(home_checked = 1) AS confirmed, SUM(home_checked = 0) AS contradicted FROM props_games WHERE game_key IN (SELECT DISTINCT game_key FROM props_markets)").get() as { timed: number | null; confirmed: number | null; contradicted: number | null };
  const hits = db.prepare("SELECT SUM(close_time > tip) AS after, COUNT(*) AS n FROM props_markets WHERE result = 'yes' AND close_time IS NOT NULL AND tip IS NOT NULL AND open_time < tip - 600000").get() as { after: number | null; n: number };
  return {
    markets: row.markets ?? 0,
    settled: row.settled ?? 0,
    quoted: row.quoted ?? 0,
    waiting: row.waiting ?? 0,
    noQuote: row.noQuote ?? 0,
    skipped: row.skipped ?? 0,
    hourlyOnly: row.hourlyOnly ?? 0,
    voided: row.voided ?? 0,
    ...games,
    gamesTimed: hosts.timed ?? 0,
    hostConfirmed: hosts.confirmed ?? 0,
    hostContradicted: hosts.contradicted ?? 0,
    hitAfterTipShare: hits.n ? (hits.after ?? 0) / hits.n : null,
  };
}

// ── Analysis ─────────────────────────────────────────────────────────────────────────────────────────

interface SavedRun {
  result: AnalysisResult;
  ladder: LadderBucket[];
}

export function runAnalysis(now = Date.now()): SavedRun | string {
  const quotes = loadQuotes();
  if (quotes.length < 500) return 'Not enough prop history yet. Run "npm run props -- backfill" first.';
  const observations = buildObservations(quotes, buildContexts(loadGames()));
  const saved: SavedRun = { result: analyze(observations, getCriteria(), now), ladder: ladderCalibration(quotes) };
  propsDb().prepare('INSERT INTO props_runs (at, result) VALUES (?, ?)').run(now, JSON.stringify(saved));
  return saved;
}

function lastRun(): SavedRun | null {
  const row = propsDb().prepare('SELECT result FROM props_runs ORDER BY id DESC LIMIT 1').get() as { result: string } | undefined;
  return row ? (JSON.parse(row.result) as SavedRun) : null;
}

// ── Tonight ──────────────────────────────────────────────────────────────────────────────────────────

export interface LiveLine {
  ticker: string;
  gameKey: string;
  matchup: string;
  tip: number | null;
  player: string;
  team: string;
  stat: Stat;
  strike: number;
  bid: number;
  ask: number;
  bidSize: number;
  askSize: number;
  patterns: Array<{ key: string; side: Side; verified: boolean; price: number; size: number; estimate: number }>; // estimate: expected profit per contract if the past edge held in full
}

export interface LiveView {
  at: number;
  games: number;
  propsQuoted: number;
  lines: number;
  watched: Array<{ key: string; verified: boolean }>;
  matches: LiveLine[];
}

const WATCH_UNVERIFIED = 4;

// What the live comparison looks for: every verified pattern, and (clearly marked) the few that came
// closest, so the page shows where a near-miss would apply tonight without calling it an edge.
function watchList(result: AnalysisResult): Array<{ finding: PropFinding; verified: boolean }> {
  const verified = result.findings.filter((finding) => finding.verdict === 'valid').map((finding) => ({ finding, verified: true }));
  const near = result.findings.filter((finding) => finding.verdict !== 'valid' && finding.family !== 'control' && finding.checks.find((item) => item.id === 'sample')?.status === 'pass').slice(0, WATCH_UNVERIFIED);
  return [...verified, ...near.map((finding) => ({ finding, verified: false }))];
}

export async function refreshLive(now = Date.now()): Promise<LiveView | string> {
  const run = lastRun();
  if (!run) return 'Run the analysis first.';
  const [open, upcoming] = await Promise.all([fetchOpenProps(), fetchOpenGames()]);
  // A prop's own expiry is not a reliable clock: the start time comes from its game.
  const starts = new Map(upcoming.map((game) => [game.gameKey, game.tip]));
  const pregame = open.map((prop) => ({ ...prop, tip: starts.get(prop.gameKey) ?? null })).filter((prop) => prop.tip !== null && prop.tip > now);
  const known = new Map(loadGames().map((game) => [game.gameKey, game]));
  for (const game of upcoming) if (!known.has(game.gameKey)) known.set(game.gameKey, game);
  const live = new Map(pregame.map((prop) => [prop.ticker, prop]));
  const quotes: QuoteRow[] = [...loadQuotes().filter((quote) => !live.has(quote.ticker)), ...pregame.map((prop) => ({ ticker: prop.ticker, stat: prop.stat, gameKey: prop.gameKey, team: prop.team, playerId: prop.playerId, player: prop.player, strike: prop.strike, bid: prop.bid, ask: prop.ask }))];
  const lines = buildObservations(quotes, buildContexts([...known.values()])).filter((obs) => obs.yes === null && live.has(obs.ticker));
  const watched = watchList(run.result);

  const matchesOut: LiveLine[] = [];
  for (const obs of lines) {
    const prop = live.get(obs.ticker)!;
    const patterns = watched
      .filter(({ finding }) => matches(obs, finding.conditionId, finding.scope))
      .map(({ finding, verified }) => {
        const price = sidePrice(obs, finding.side);
        const fair = (finding.side === 'over' ? obs.mid : 1 - obs.mid) + finding.discovery.edge;
        return { key: finding.key, side: finding.side, verified, price, size: finding.side === 'over' ? prop.askSize : prop.bidSize, estimate: fair - price - feePer(price) };
      });
    // One chip per situation: where a pattern is watched for a single stat and for all three, keep the single stat.
    const narrow = new Set(patterns.filter((pattern) => !pattern.key.endsWith('>all')).map((pattern) => pattern.key.split('>')[0]));
    for (let index = patterns.length - 1; index >= 0; index -= 1) if (patterns[index].key.endsWith('>all') && narrow.has(patterns[index].key.split('>')[0])) patterns.splice(index, 1);
    if (patterns.length === 0) continue;
    matchesOut.push({
      ticker: obs.ticker,
      gameKey: obs.gameKey,
      matchup: `${TEAMS[obs.ctx.home ? obs.ctx.opp : obs.team]?.name ?? ''} at ${TEAMS[obs.ctx.home ? obs.team : obs.ctx.opp]?.name ?? ''}`,
      tip: prop.tip,
      player: obs.player,
      team: obs.team,
      stat: obs.stat,
      strike: obs.strike,
      bid: obs.bid,
      ask: obs.ask,
      bidSize: prop.bidSize,
      askSize: prop.askSize,
      patterns,
    });
  }
  matchesOut.sort((a, b) => (a.tip ?? 0) - (b.tip ?? 0) || a.gameKey.localeCompare(b.gameKey) || a.player.localeCompare(b.player));
  const view: LiveView = {
    at: now,
    games: new Set(pregame.map((prop) => prop.gameKey)).size,
    propsQuoted: pregame.length,
    lines: lines.length,
    watched: watched.map(({ finding, verified }) => ({ key: finding.key, verified })),
    matches: matchesOut,
  };
  setResearchMeta('props:live', view, now);
  return view;
}

// ── Paper book ───────────────────────────────────────────────────────────────────────────────────────

export interface PaperRule {
  key: string;
  label: string;
  side: Side;
  enrolledAt: number;
  stake: number;
  active: boolean;
}

export interface PaperTrade {
  id: number;
  ruleKey: string;
  ticker: string;
  label: string;
  side: Side;
  at: number;
  tip: number | null;
  price: number;
  contracts: number;
  fee: number;
  result: string | null;
  pnl: number | null;
}

export function enrolPattern(key: string, now = Date.now()): PaperRule | string {
  const finding = lastRun()?.result.findings.find((item) => item.key === key);
  if (!finding) return 'No such pattern in the latest run.';
  if (!finding.promotable) return 'Only a pattern that passes every required check can go to the paper book.';
  propsDb()
    .prepare('INSERT INTO props_paper_rules (key, label, side, enrolled_at, stake, active, snapshot) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT (key) DO UPDATE SET active = 1')
    .run(key, finding.sentence, finding.side, now, PAPER_STAKE, JSON.stringify({ conditionId: finding.conditionId, scope: finding.scope, side: finding.side }));
  return paperRules().find((rule) => rule.key === key)!;
}

export function retirePattern(key: string): PaperRule | string {
  const changed = propsDb().prepare('UPDATE props_paper_rules SET active = 0 WHERE key = ?').run(key).changes;
  return changed ? paperRules().find((rule) => rule.key === key)! : 'That pattern is not in the paper book.';
}

function paperRules(): PaperRule[] {
  return (propsDb().prepare('SELECT key, label, side, enrolled_at AS enrolledAt, stake, active FROM props_paper_rules ORDER BY enrolled_at').all() as Array<Omit<PaperRule, 'active'> & { active: number }>).map((rule) => ({ ...rule, active: rule.active === 1 }));
}

function paperTrades(): PaperTrade[] {
  return propsDb().prepare('SELECT id, rule_key AS ruleKey, ticker, label, side, at, tip, price, contracts, fee, result, pnl FROM props_paper_trades ORDER BY id DESC').all() as PaperTrade[];
}

const ENTRY_WINDOW_MS = 90 * 60_000; // a pretend buy is only made close to tip, like the test price

// One pass: settle what has finished, then make pretend buys for enrolled patterns on lines tipping
// soon. The frozen rule in the snapshot decides, not whatever the latest run says about the pattern.
export async function paperPass(now = Date.now()): Promise<{ settled: number; opened: number; note?: string }> {
  const db = propsDb();
  const open = db.prepare('SELECT id, ticker, side, price, contracts, fee FROM props_paper_trades WHERE result IS NULL').all() as Array<{ id: number; ticker: string; side: Side; price: number; contracts: number; fee: number }>;
  let settled = 0;
  if (open.length) {
    const results = await fetchSettled(open.map((trade) => trade.ticker));
    const close = db.prepare('UPDATE props_paper_trades SET result = ?, settled_at = ?, pnl = ? WHERE id = ?');
    for (const trade of open) {
      const result = results.get(trade.ticker);
      if (!result) continue;
      // A prop voided because the player sat out is settled by Kalshi at a "fair price" that the public
      // market data does not give; the book records it as stake returned, fee lost.
      const won = result === 'yes' ? trade.side === 'over' : result === 'no' ? trade.side === 'under' : null;
      const pnl = won === null ? -trade.fee : (won ? 1 - trade.price : -trade.price) * trade.contracts - trade.fee;
      close.run(won === null ? 'void' : result, now, pnl, trade.id);
      settled += 1;
    }
  }

  const rules = (db.prepare('SELECT key, stake, snapshot FROM props_paper_rules WHERE active = 1').all() as Array<{ key: string; stake: number; snapshot: string }>).map((rule) => ({ ...rule, frozen: JSON.parse(rule.snapshot) as { conditionId: string; scope: Scope; side: Side } }));
  if (rules.length === 0) return { settled, opened: 0, note: 'No pattern is enrolled, so nothing was bought.' };
  const live = await refreshLive(now);
  if (typeof live === 'string') return { settled, opened: 0, note: live };
  const insert = db.prepare('INSERT OR IGNORE INTO props_paper_trades (rule_key, ticker, label, side, at, tip, price, contracts, fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  let opened = 0;
  for (const line of live.matches) {
    if (line.tip === null || line.tip - now > ENTRY_WINDOW_MS || line.tip <= now) continue;
    for (const rule of rules) {
      const match = line.patterns.find((pattern) => pattern.key === findingKey(rule.frozen.conditionId, rule.frozen.scope));
      if (!match || match.size <= 0) continue;
      const price = rule.frozen.side === 'over' ? line.ask : 1 - line.bid;
      const contracts = Math.min(Math.floor(rule.stake / price), Math.floor(match.size));
      if (contracts < 1) continue;
      opened += insert.run(rule.key, line.ticker, `${line.player} ${rule.frozen.side} ${line.strike} ${line.stat}`, rule.frozen.side, now, line.tip, price, contracts, kalshiFee(price, contracts)).changes;
    }
  }
  return { settled, opened };
}

// ── What the page and the report read ────────────────────────────────────────────────────────────────

export interface PropsState {
  data: DataFacts;
  run: AnalysisResult | null;
  ladder: LadderBucket[];
  cards: Record<string, PropCard>;
  live: LiveView | null;
  paper: { rules: PaperRule[]; trades: PaperTrade[]; settled: number; open: number; pnl: number; staked: number };
  lineRules: typeof LINE_RULES;
}

export function propsState(): PropsState {
  const run = lastRun();
  const cards: Record<string, PropCard> = {};
  for (const finding of run?.result.findings ?? []) {
    const card = buildPropCard(finding);
    if (card) cards[finding.key] = card;
  }
  const trades = paperTrades();
  const done = trades.filter((trade) => trade.pnl !== null);
  return {
    data: dataFacts(),
    run: run?.result ?? null,
    ladder: run?.ladder ?? [],
    cards,
    live: getResearchMeta<LiveView>('props:live')?.value ?? null,
    paper: {
      rules: paperRules(),
      trades: trades.slice(0, 200),
      settled: done.length,
      open: trades.length - done.length,
      pnl: done.reduce((sum, trade) => sum + (trade.pnl ?? 0), 0),
      staked: done.reduce((sum, trade) => sum + trade.price * trade.contracts, 0),
    },
    lineRules: LINE_RULES,
  };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const cents = (value: number) => `${value >= 0 ? '+' : '-'}${Math.abs(value * 100).toFixed(1)}¢`;

export function reportText(state: PropsState): string {
  const { data, run } = state;
  const lines = [
    '# Lagoon player props: NBA over/unders on Kalshi',
    '',
    'Read-only research. Prices and results are Kalshi public market data; nothing here is an order.',
    '',
    `- History: ${data.markets.toLocaleString('en-US')} prop markets across ${data.games} games, ${data.firstDay ?? 'n/a'} to ${data.lastDay ?? 'n/a'}. ${data.quoted.toLocaleString('en-US')} have a pregame price (${data.hourlyOnly} from hourly candles only, ${data.noQuote} had no quote, ${data.skipped} far-from-50¢ strikes in last season's archive were not read, ${data.waiting} not downloaded yet). ${data.voided} voided props left out.`,
    `- Checks: start time read from Kalshi's game record for ${data.gamesTimed} of ${data.games} games; the record names the second team in the ticker as host in ${data.hostConfirmed} and the first in ${data.hostContradicted}. ${data.hitAfterTipShare === null ? 'n/a' : (data.hitAfterTipShare * 100).toFixed(2) + '%'} of props that paid out did so after the scheduled tip.`,
  ];
  if (!run) return [...lines, '', 'No analysis has been run yet.'].join('\n');
  lines.push(
    `- Lines analysed: ${run.coverage.lines.toLocaleString('en-US')} (one per player, game and stat: the strike priced closest to 50¢). ${run.coverage.discoveryLines.toLocaleString('en-US')} in the season searched, ${run.coverage.holdoutLines.toLocaleString('en-US')} in the season held back (from ${run.holdoutStart}).`,
    `- Situations tested: ${run.tests}. Passed every required check: ${run.counts.valid}. Failed exactly one: ${run.counts.candidate}. Held-back season opened for ${run.holdoutLooks}.`,
    `- Shuffled-noise bar: ${run.noise.bar.toFixed(2)}; strongest real pattern: ${run.noise.strongestReal.toFixed(2)}. No-reason controls that beat the noise bar: ${run.counts.controlsPassingNoise}.`,
    '',
    '## Is the line fair overall?',
    '',
    ...run.calibration.map((row) => `- ${row.scope}: over won ${pct(row.overRate)} at an average price of ${pct(row.implied)} (${row.n.toLocaleString('en-US')} lines). Buying every over: ${cents(row.overNet)} a contract; every under: ${cents(row.underNet)}.`),
    '',
    '## Strongest patterns',
    '',
    ...run.findings.slice(0, 12).map((finding) => {
      const failed = finding.checks.filter((item) => item.required && item.status === 'fail').map((item) => item.label);
      return `- [${finding.verdict === 'valid' ? 'VERIFIED' : `fails ${finding.failed}`}] ${finding.sentence} ${finding.discovery.n} lines, ${cents(finding.discovery.net)} a contract after costs.${failed.length ? ` Fails: ${failed.join('; ')}.` : ''}${finding.holdout ? ` Held-back season: ${finding.holdout.n} lines, ${cents(finding.holdout.net)}.` : ''}`;
    }),
  );
  if (state.live) {
    lines.push('', `## Tonight (as of ${new Date(state.live.at).toISOString().slice(0, 16)}Z)`, '', `- ${state.live.games} games with props listed, ${state.live.lines} lines; ${state.live.matches.length} lines sit in a watched situation (${state.live.matches.filter((line) => line.patterns.some((pattern) => pattern.verified)).length} in a verified one).`);
  }
  lines.push('', '## Paper book', '', `- ${state.paper.rules.filter((rule) => rule.active).length} patterns enrolled, ${state.paper.open} open pretend positions, ${state.paper.settled} settled, P&L $${state.paper.pnl.toFixed(2)}.`);
  return lines.join('\n');
}
