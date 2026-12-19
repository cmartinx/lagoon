// Checks for the player-props research. Every number in here is MADE UP: a pretend league schedule
// and pretend prices, with one effect planted on purpose so the test can see whether the verification
// layer finds it and rejects everything else. Run with: npm run test:props

process.env.LAGOON_DB_PATH = ':memory:';

import { analyze, buildContexts, buildObservations, contextKey, feePer, netPer, pickLines, seasonOf, type GameRow, type Observation, type QuoteRow, type Stat } from '@/lib/props/analysis';
import { parsePropMarket } from '@/lib/props/history';
import { buildPropCard } from '@/lib/props/strategy';
import { milesBetween, parseGameKey, TEAMS } from '@/lib/props/teams';
import { DEFAULT_CRITERIA } from '@/lib/research/discovery';
import { mulberry32 } from '@/lib/research/event-study';

let failures = 0;
function ok(condition: unknown, label: string) {
  if (condition) console.log(`  ok   ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL ${label}`);
  }
}

const MONTH_CODES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const keyFor = (day: string, away: string, home: string) => `${day.slice(2, 4)}${MONTH_CODES[Number(day.slice(5, 7)) - 1]}${day.slice(8, 10)}${away}${home}`;

// A pretend schedule: every other day each team plays, with a second game the next night about a
// third of the time so there are plenty of back-to-backs.
function madeUpSeason(from: string, days: number, random: () => number): GameRow[] {
  const codes = Object.keys(TEAMS);
  const games: GameRow[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const day = new Date(Date.parse(`${from}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    const order = [...codes].sort(() => random() - 0.5);
    const playing = offset % 2 === 0 ? 30 : 10;
    for (let index = 0; index + 1 < playing; index += 2) {
      const [away, home] = [order[index], order[index + 1]];
      games.push({ gameKey: keyFor(day, away, home), day, away, home, tip: Date.parse(`${day}T00:00:00Z`) + 24 * 3_600_000 });
    }
  }
  return games;
}

function madeUpQuotes(games: GameRow[], random: () => number, planted: (obsLike: { stat: Stat; restDays: number | null }) => number): QuoteRow[] {
  const contexts = buildContexts(games);
  const quotes: QuoteRow[] = [];
  for (const game of games) {
    for (const team of [game.away, game.home]) {
      const ctx = contexts.get(contextKey(game.gameKey, team))!;
      for (let player = 0; player < 6; player += 1) {
        for (const stat of ['pts', 'reb', 'ast'] as Stat[]) {
          const mid = 0.4 + random() * 0.2;
          const chance = mid + planted({ stat, restDays: ctx.restDays });
          quotes.push({ ticker: `T-${game.gameKey}-${team}${player}-${stat}`, stat, gameKey: game.gameKey, team, playerId: `${team}${player}`, player: `${team} player ${player}`, strike: 9.5, bid: mid - 0.02, ask: mid + 0.02, result: random() < chance ? 'yes' : 'no' });
        }
      }
    }
  }
  return quotes;
}

console.log('Teams and tickers');
ok(parseGameKey('26DEC18OKCCHA')?.home === 'CHA' && parseGameKey('26DEC18OKCCHA')?.day === '2026-12-18', 'a game key reads as visitor then host, with its date');
ok(parseGameKey('26XXX18OKCCHA') === null, 'a bad month is rejected');
ok(Math.abs(milesBetween(TEAMS.BOS, TEAMS.LAL) - 2600) < 80, 'Boston to Los Angeles is about 2,600 miles');
ok(Object.keys(TEAMS).length === 30, 'thirty teams');
const parsed = parsePropMarket({ ticker: 'KXNBAPTS-26DEC18OKCCHA-CHABMILLER24-15', event_ticker: 'KXNBAPTS-26DEC18OKCCHA', yes_sub_title: 'Brandon Miller: 15+', floor_strike: 14.5, open_time: '2026-12-18T03:26:00Z', expected_expiration_time: '2026-12-19T03:00:00Z', result: 'no', expiration_value: '7' }, 'pts');
ok(parsed?.player === 'Brandon Miller' && parsed.team === 'CHA' && parsed.strike === 14.5 && parsed.value === 7, 'a Kalshi prop market parses to player, team, strike and settled value');
ok(parsed?.tip === Date.parse('2026-12-19T00:00:00Z'), 'without a game record, tip-off falls back to three hours before the expected expiry');
ok(parsePropMarket({ ticker: 'KXNBAPTS-26OCT12LIOPOR-LIOXYZ1-10', event_ticker: '', yes_sub_title: 'Someone: 10+', floor_strike: 9.5, open_time: '2026-10-12T03:26:00Z' }, 'pts') === null, 'a game against a non-NBA side is skipped');

console.log('Situations');
const tiny: GameRow[] = [
  { gameKey: keyFor('2025-12-01', 'BOS', 'NYK'), day: '2025-12-01', away: 'BOS', home: 'NYK', tip: Date.parse('2025-12-02T00:30:00Z') },
  { gameKey: keyFor('2025-12-02', 'BOS', 'DEN'), day: '2025-12-02', away: 'BOS', home: 'DEN', tip: Date.parse('2025-12-03T02:00:00Z') },
  { gameKey: keyFor('2025-12-05', 'LAL', 'BOS'), day: '2025-12-05', away: 'LAL', home: 'BOS', tip: Date.parse('2025-12-06T00:30:00Z') },
];
const tinyCtx = buildContexts(tiny);
const denver = tinyCtx.get(contextKey(tiny[1].gameKey, 'BOS'))!;
ok(denver.restDays === 0 && denver.altitudeVisit && denver.roadStreak === 2, 'Boston in Denver the night after New York: back-to-back, at altitude, second road game');
ok(denver.miles !== null && denver.miles > 1500 && denver.zonesEast === -2, 'that trip is 1,600+ miles and two time zones west');
ok(tinyCtx.get(contextKey(tiny[1].gameKey, 'DEN'))!.restDays === null, 'a first game has no rest figure, not a made-up one');
const back = tinyCtx.get(contextKey(tiny[2].gameKey, 'BOS'))!;
ok(back.restDays === 2 && back.home && back.zonesEast === 2 && !back.firstHomeAfterTrip, 'home two days later: two days off, two zones east, not yet a three-game trip');
ok(Math.abs(denver.localTipHour! - 19) < 0.01, 'a 02:00 UTC tip in Denver in December is 7 p.m. local');
ok(seasonOf('2026-04-20') === null && seasonOf('2026-10-10') === null && seasonOf('2026-12-18') === '2026-27', 'play-offs and pre-season are outside the seasons analysed');

console.log('The line and the money');
const ladder: QuoteRow[] = [
  { ticker: 'a', stat: 'pts', gameKey: tiny[0].gameKey, team: 'BOS', playerId: 'p', player: 'P', strike: 14.5, bid: 0.8, ask: 0.83, result: 'yes' },
  { ticker: 'b', stat: 'pts', gameKey: tiny[0].gameKey, team: 'BOS', playerId: 'p', player: 'P', strike: 19.5, bid: 0.53, ask: 0.57, result: 'yes' },
  { ticker: 'c', stat: 'pts', gameKey: tiny[0].gameKey, team: 'BOS', playerId: 'p', player: 'P', strike: 24.5, bid: 0.3, ask: 0.6, result: 'no' },
];
ok(pickLines(ladder).length === 1 && pickLines(ladder)[0].ticker === 'b', 'the line is the tradable strike nearest 50¢; a 30¢-wide quote is not tradable');
ok(Math.abs(feePer(0.5) - 0.0175) < 1e-9, "Kalshi's fee at 50¢ is 1.75¢ a contract");
const sample = buildObservations(ladder, tinyCtx)[0];
ok(Math.abs(netPer(sample, 'over') - (1 - 0.57 - feePer(0.57))) < 1e-9 && Math.abs(netPer(sample, 'under') - (0 - 0.47 - feePer(0.47))) < 1e-9, 'profit is the payout less the offered price and the fee, on either side');

console.log('Made-up league with one planted effect: points lines on back-to-backs come in under by 9 points');
const random = mulberry32(11);
const games = [...madeUpSeason('2025-10-21', 170, random), ...madeUpSeason('2026-10-20', 60, random)];
const plantedQuotes = madeUpQuotes(games, random, ({ stat, restDays }) => (stat === 'pts' && restDays === 0 ? -0.09 : 0));
const contexts = buildContexts(games);
const observations = buildObservations(plantedQuotes, contexts);
const result = analyze(observations, DEFAULT_CRITERIA, 0);
const planted = result.findings.find((finding) => finding.key === 'b2b>pts');
ok(planted?.verdict === 'valid' && planted.side === 'under', 'the planted pattern passes every required check, as an under');
ok((planted?.holdout?.n ?? 0) > 0 && (planted?.holdout?.net ?? 0) > 0, 'and it was confirmed on the season held back');
const valid = result.findings.filter((finding) => finding.verdict === 'valid');
ok(valid.every((finding) => finding.conditionId.startsWith('b2b') || ['3in4', 'rest-deficit', 'opp-b2b'].includes(finding.conditionId)), `nothing is called valid except conditions that overlap back-to-backs in this pretend schedule, where both sides of an off-night game are on one (valid: ${valid.map((finding) => finding.key).join(', ')})`);
ok(result.findings.filter((finding) => finding.family === 'control' && finding.verdict === 'valid').length === 0, 'no weekday or slate-size control is called valid');
ok(result.findings.find((finding) => finding.key === 'b2b-away>pts')?.checks.find((item) => item.id === 'simpler')?.status === 'fail', 'the narrower "back-to-back on the road" is rejected as explained by the simpler pattern');
ok(result.findings.filter((finding) => finding.failed > 0).every((finding) => finding.holdout === null), 'the held-back season is not opened for anything that failed an earlier check');
const card = planted ? buildPropCard(planted) : null;
ok(card?.paperReady && card.expected.planningNet <= Math.min(planted!.discovery.net, planted!.holdout!.net) / 2 + 1e-12 && card.sizing.perLine <= 250, 'its strategy card plans on half the weaker season and caps a line at 0.25% of capital');
ok(buildPropCard(result.findings.find((finding) => finding.verdict !== 'valid')!) === null, 'a pattern that failed gets no strategy card');

console.log('Made-up league with nothing planted');
const fairRandom = mulberry32(5);
const fairGames = [...madeUpSeason('2025-10-21', 170, fairRandom), ...madeUpSeason('2026-10-20', 60, fairRandom)];
const fair = analyze(buildObservations(madeUpQuotes(fairGames, fairRandom, () => 0), buildContexts(fairGames)), DEFAULT_CRITERIA, 0);
ok(fair.counts.valid === 0, `fair prices produce no valid pattern out of ${fair.tests} tested`);
ok(fair.calibration[0].overNet < 0 && fair.calibration[0].underNet < 0, 'and betting every line blindly loses the spread and the fee on both sides');

console.log('No peeking');
const cut = '2026-01-15';
const before = (list: Observation[]) => JSON.stringify(list.filter((obs) => obs.day < cut).map((obs) => [obs.ticker, obs.form, obs.oppRank]));
const flipped = plantedQuotes.map((quote) => ((contexts.get(contextKey(quote.gameKey, quote.team))?.day ?? '') >= cut ? { ...quote, result: quote.result === 'yes' ? ('no' as const) : ('yes' as const) } : quote));
ok(before(observations) === before(buildObservations(flipped, contexts)), "changing later results does not change an earlier line's form or opponent rank");
ok(observations.some((obs) => obs.form !== null) && observations.some((obs) => obs.oppRank !== null), 'form and opponent rank are filled once there is enough past');

console.log(failures === 0 ? '\nAll props checks passed.' : `\n${failures} props check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
