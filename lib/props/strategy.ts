// "What this is useful for": a trade sketch for a props pattern that passed every required check.
// Mechanical, from past data; a research suggestion, not advice. Lagoon never places real trades.

import { HOLDOUT_SEASON, STAT_LABELS, type PropFinding } from '@/lib/props/analysis';

export interface PropCard {
  status: 'verified';
  headline: string;
  instrument: { name: string; note: string };
  entry: string;
  exit: string;
  // Per contract, in dollars (0.01 = one cent), except the rates.
  expected: { hitRate: number; implied: number; edge: number; cost: number; net: number; holdoutNet: number | null; planningNet: number };
  frequency: { linesPerWeek: number; nightsPerWeek: number };
  reliability: number;
  sizing: { kellyShare: number; perLine: number; perGame: number; paperStake: number; text: string };
  risks: string[];
  invalidation: string[];
  paperReady: boolean;
  disclaimer: string;
}

const SERIES: Record<string, string> = { pts: 'KXNBAPTS', reb: 'KXNBAREB', ast: 'KXNBAAST', all: 'KXNBAPTS, KXNBAREB and KXNBAAST' };
const dollars = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`;
const cents = (value: number) => `${(value * 100).toFixed(1)}¢`;

const PER_LINE_CAP = 0.0025; // of capital
const PER_GAME_CAP = 0.01;
export const PAPER_STAKE = 100;

export function buildPropCard(finding: PropFinding, capital = 100_000): PropCard | null {
  if (finding.verdict !== 'valid' || !finding.holdout) return null;
  const { discovery, holdout, side } = finding;
  const counted = finding.months.filter((month) => month.n >= 15);
  const reliability = counted.length ? counted.filter((month) => month.agrees).length / counted.length : 0.5;
  // Plan on half of the weaker of the two seasons: the edge was found by searching, so it is overstated.
  const planningNet = Math.max(0, Math.min(discovery.net, holdout.net) / 2);
  const price = side === 'over' ? discovery.implied + discovery.cost : discovery.implied + discovery.cost;
  const kelly = price < 1 ? planningNet / (1 - price) : 0;
  const kellyShare = (kelly / 4) * reliability;
  const perLine = Math.min(kellyShare, PER_LINE_CAP) * capital;
  const perGame = PER_GAME_CAP * capital;
  const firstMonth = finding.months[0]?.month;
  const lastMonth = finding.months[finding.months.length - 1]?.month;
  const weeks = firstMonth && lastMonth ? Math.max(4, ((Date.parse(`${lastMonth}-28`) - Date.parse(`${firstMonth}-01`)) / 86_400_000 / 7)) : 20;
  const scope = finding.scope === 'all' ? 'points, rebounds and assists' : STAT_LABELS[finding.scope];

  return {
    status: 'verified',
    headline: `Take the ${side} on the ${scope} line of players ${finding.phrase}.`,
    instrument: {
      name: `Kalshi ${SERIES[finding.scope]} contracts: buy ${side === 'over' ? 'YES' : 'NO'} on the strike priced closest to 50¢`,
      note: 'A sportsbook prop on the same line is the same bet with a different margin; nothing here was tested against sportsbook prices.',
    },
    entry: `About five minutes before the scheduled tip, once lineups are out, buy ${side === 'over' ? 'YES' : 'NO'} at the offered price, on lines where the mid price is between 30¢ and 70¢ and the bid-ask gap is 10¢ or less. Skip the line if the player is ruled out or the price has moved outside that band.`,
    exit: 'Hold to settlement the same night. There is no early exit in the test, and selling back pays the spread and the fee a second time.',
    expected: { hitRate: discovery.hitRate, implied: discovery.implied, edge: discovery.edge, cost: discovery.cost, net: discovery.net, holdoutNet: holdout.net, planningNet },
    frequency: { linesPerWeek: discovery.n / weeks, nightsPerWeek: Math.min(7, discovery.games / weeks) },
    reliability,
    sizing: {
      kellyShare,
      perLine,
      perGame,
      paperStake: PAPER_STAKE,
      text: `Plan on ${cents(planningNet)} a contract: half of the weaker of the two seasons (${cents(discovery.net)} when found, ${cents(holdout.net)} in ${HOLDOUT_SEASON}). A quarter of the Kelly size, scaled by a reliability of ${(reliability * 100).toFixed(0)}% (months pointing the same way), is ${(kellyShare * 100).toFixed(2)}% of capital a line; the cap is ${(PER_LINE_CAP * 100).toFixed(2)}%, so ${dollars(perLine)} a line on ${dollars(capital)}. Lines in the same game win and lose together, so no more than ${dollars(perGame)} (${(PER_GAME_CAP * 100).toFixed(0)}%) on one team's game. The paper book uses a fixed ${dollars(PAPER_STAKE)} a line.`,
    },
    risks: [
      'It was found by searching 100+ situations, so the measured edge is overstated even after every check. Expect less going forward, possibly nothing.',
      `Each bet is close to a coin flip that pays about ${cents(discovery.net)} on average. Long losing runs are normal: over 100 lines, luck alone moves the result by roughly ±${dollars(PAPER_STAKE * 10)} at ${dollars(PAPER_STAKE)} a line.`,
      'The test price is one quote five minutes before tip. How many contracts were on offer at that price is not in the archive, so size beyond a few hundred contracts is untested.',
      'Kalshi knows who played and how the prop settled, not minutes or injuries. A late scratch settles the contract at a "fair price" rather than as a loss; those were left out of the test.',
      'One and a bit seasons is all the history there is. A rule change, a new market maker or wider attention can remove it.',
      ...(finding.mechanism.tag === 'none' ? ['There is no known reason for it. Patterns with no cause tend to stop without warning.'] : []),
    ],
    invalidation: [
      'Retire it if the paper book is flat or down after 150 settled lines.',
      `Retire it if the ${side} wins no more often than the price implies over the next 300 lines.`,
      'Retire it if a later run with new games no longer passes the checks.',
      'Do not adjust the condition, the price band or the side to rescue it. A changed rule is a new finding and has to pass the held-back season on its own.',
    ],
    paperReady: true,
    disclaimer: 'A research suggestion drawn mechanically from past data, not advice. Lagoon never places real trades; promoting this only starts pretend trades in the paper book.',
  };
}
