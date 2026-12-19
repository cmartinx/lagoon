// "What is this useful for?" Turns a verified finding into a plain trade sketch: what to express it with,
// when to get in and out, what it has paid against what it costs, how big to make it, and what would
// kill it. Pure functions over a Finding, usable on the server or in the page.
//
// These are research suggestions drawn mechanically from past data. They are not advice, the instruments
// named are examples to check for yourself, and Lagoon never places a real trade.

import type { Criteria, Finding } from '@/lib/research/discovery';

export interface Expression {
  name: string;
  kind: 'futures' | 'ETF' | 'spot' | 'options' | 'prediction contract';
  note?: string;
}

// Common ways to hold each thing Lagoon tracks. Tickers are the usual US or ICE listings; contract sizes,
// margins and liquidity are not checked here.
const EXPRESSIONS: Record<string, Expression[]> = {
  spx: [{ name: 'E-mini S&P 500 (ES) or Micro (MES)', kind: 'futures' }, { name: 'SPY', kind: 'ETF' }],
  vix: [{ name: 'VIX futures (VX)', kind: 'futures', note: 'The index itself cannot be held, and futures move less than the index and decay.' }, { name: 'VIX options', kind: 'options' }],
  dxy: [{ name: 'Dollar index futures (DX)', kind: 'futures' }, { name: 'UUP', kind: 'ETF' }],
  gbpusd: [{ name: 'GBP/USD', kind: 'spot' }, { name: 'British pound futures (6B)', kind: 'futures' }, { name: 'FXB', kind: 'ETF' }],
  eurusd: [{ name: 'EUR/USD', kind: 'spot' }, { name: 'Euro FX futures (6E)', kind: 'futures' }, { name: 'FXE', kind: 'ETF' }],
  usdjpy: [{ name: 'USD/JPY', kind: 'spot' }, { name: 'Japanese yen futures (6J)', kind: 'futures', note: 'Quoted the other way round: long USD/JPY is short 6J.' }],
  gold: [{ name: 'Gold futures (GC) or Micro (MGC)', kind: 'futures' }, { name: 'GLD', kind: 'ETF' }],
  brent: [{ name: 'Brent futures (BZ)', kind: 'futures' }, { name: 'BNO', kind: 'ETF' }],
  wti: [{ name: 'WTI futures (CL) or Micro (MCL)', kind: 'futures' }, { name: 'USO', kind: 'ETF' }],
  ttf: [{ name: 'ICE Dutch TTF gas futures', kind: 'futures', note: 'No simple ETF; large contract.' }],
  'henry-hub': [{ name: 'Henry Hub futures (NG)', kind: 'futures' }, { name: 'UNG', kind: 'ETF', note: 'Loses to roll costs over time; fine for a few days.' }],
  coal: [{ name: 'ICE Rotterdam coal futures', kind: 'futures', note: 'Thinly traded.' }],
  'iron-ore': [{ name: 'SGX / CME iron ore futures (TIO)', kind: 'futures', note: 'Thinly traded outside Asian hours.' }],
  copper: [{ name: 'Copper futures (HG)', kind: 'futures' }, { name: 'CPER', kind: 'ETF' }],
  wheat: [{ name: 'Chicago wheat futures (ZW)', kind: 'futures' }, { name: 'WEAT', kind: 'ETF' }],
  corn: [{ name: 'Corn futures (ZC)', kind: 'futures' }, { name: 'CORN', kind: 'ETF' }],
  soybeans: [{ name: 'Soybean futures (ZS)', kind: 'futures' }, { name: 'SOYB', kind: 'ETF' }],
  'energy-equities': [{ name: 'XLE', kind: 'ETF' }],
  'defense-equities': [{ name: 'ITA', kind: 'ETF' }],
  bitcoin: [{ name: 'Bitcoin', kind: 'spot' }, { name: 'A spot bitcoin ETF', kind: 'ETF' }, { name: 'CME Micro Bitcoin (MBT)', kind: 'futures' }],
  ether: [{ name: 'Ether', kind: 'spot' }, { name: 'A spot ether ETF', kind: 'ETF' }],
};

export interface Strategy {
  // The pattern decides the trade: a finding about direction is a directional trade; a finding that the
  // market moves more than usual, either way, is a volatility trade.
  kind: 'directional' | 'volatility' | 'none';
  reliability: number; // 0 to 1: how consistently the pattern has shown up; scales the size
  stop: string;
  status: 'verified' | 'awaiting holdout';
  headline: string;
  expressions: Expression[];
  entry: string;
  exit: string;
  // Per trade, as fractions (0.01 = 1%).
  expected: { gross: number; cost: number; net: number; hitRate: number; usualHitRate: number; typicalSwing: number; worst: number; holdoutNet: number | null };
  frequency: { perYear: number; netPerYearOnNotional: number };
  sizing: { riskBudget: number; notional: number; shareOfCapital: number; kellyCap: number; paperNotional: number; text: string };
  risks: string[];
  invalidation: string[];
  paperReady: boolean;
  disclaimer: string;
}

const pct = (value: number, digits = 2) => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(digits)}%`;
const dollars = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`;

// Sizing rule, stated once so it can be argued with: risk a fixed half-percent of capital on a move twice
// the usual swing against you, and never more than a quarter of what the Kelly formula would suggest,
// because the edge was estimated from the same data that selected it and is certainly overstated.
const RISK_SHARE = 0.005;
const MAX_SHARE = 0.1;

export function buildStrategy(finding: Finding, criteria: Criteria, capital = 100_000, paperNotional = 5_000): Strategy | null {
  if (finding.verdict === 'invalid' || finding.outcomeKind !== 'price') return null;
  // Reliability: the share of years the pattern pointed the same way, halved until the holdout has confirmed it.
  const agreeing = finding.years.length > 0 ? finding.years.filter((year) => year.agrees).length / finding.years.length : 0.5;
  const reliability = Math.max(0.1, Math.min(1, agreeing * (finding.verdict === 'valid' ? 1 : 0.5)));
  if (finding.measure === 'range') return volatilityStrategy(finding, capital, reliability);

  const sign = finding.direction === 'long' ? 1 : -1;
  const gross = sign * finding.mean;
  const cost = criteria.costBps / 10_000;
  const net = gross - cost;
  const swing = finding.spread;
  const weather = finding.atoms.some((atom) => atom.kind === 'weather');
  const verb = finding.direction === 'long' ? 'Buy' : 'Sell short';
  const sessions = finding.horizonDays === 1 ? 'one session' : `${finding.horizonDays} sessions`;
  const stopLevel = Math.max(3 * swing, Math.abs(Math.min(0, finding.worst)) * 1.1);

  const entry = weather
    ? `${verb} at the first market close after the weather for the day is final (local midnight in the city, plus two hours). In practice that is the close of the next trading day.`
    : `${verb} at the close of the trading day before the date. The calendar is known in advance, so the order can be set up ahead.`;
  const exit = `Close the position at the close ${sessions} later, whatever has happened. No profit target: the test measured exactly this holding period.`;
  const stop = `A stop was not part of the test, so one placed inside the normal swing would make this a different, untested trade. As a disaster stop only, ${pct(stopLevel).replace('+', '')} against the entry sits beyond three usual swings and beyond the worst matching day on record.`;

  const riskBudget = capital * RISK_SHARE * reliability;
  const byRisk = swing > 0 ? riskBudget / (2 * swing) : 0;
  const kelly = swing > 0 ? Math.max(0, net / (swing * swing)) : 0;
  const kellyCap = (kelly / 4) * capital;
  // Whatever the arithmetic says, no single idea gets more than a tenth of the account.
  const ceiling = capital * MAX_SHARE;
  const notional = Math.max(0, Math.min(byRisk, kellyCap, ceiling));
  const limiting =
    notional === ceiling
      ? `the ceiling of ${(MAX_SHARE * 100).toFixed(0)}% of capital for any one idea`
      : kellyCap < byRisk
        ? 'the quarter-Kelly cap, because the edge is small next to the swing'
        : 'the risk budget';

  const risks = [
    'It was found by searching, so the measured edge is overstated even after every check. Expect less going forward, possibly nothing.',
    `The usual swing over the holding period is ${pct(swing).replace('+', '±')}, ${swing > 0 && net > 0 ? `about ${Math.round(swing / net)} times the average edge` : 'far larger than the edge'}. Most of any single trade is noise.`,
    `The worst matching day in the discovery period lost ${(Math.abs(Math.min(0, finding.worst)) * 100).toFixed(2)}%.`,
  ];
  if (finding.mechanism.tag === 'none') risks.push('There is no known reason for it. Patterns with no cause tend to stop without warning.');
  if (weather) risks.push('History uses archived weather; live trading uses whatever the source reports that day, which can differ by a degree or two around the threshold.');
  if (finding.horizonDays > 1) risks.push('Signals on neighbouring days give overlapping positions, so exposure can stack up to several times the single-trade size.');
  if (!weather) risks.push('Calendar effects are widely known and tend to shrink once published. A market holiday before the date shifts the entry by a day.');
  const first = EXPRESSIONS[finding.outcomeId]?.[0];
  if (first?.note) risks.push(`${first.name}: ${first.note}`);

  const invalidation = [
    `Retire it if the average after costs is zero or worse across the first 20 paper trades (about ${finding.perYear > 0 ? `${(20 / finding.perYear).toFixed(1)} years` : 'a long time'} at ${finding.perYear.toFixed(0)} a year).`,
    `Retire it if the share of winning trades falls to the everyday rate of ${(finding.restHitRate * 100).toFixed(0)}% or below over 30 trades.`,
    'Retire it if a later scan no longer passes the checks with the new data included.',
    'Do not adjust the threshold, the holding period or the direction to rescue it. A changed rule is a new finding and has to earn its own holdout look.',
  ];

  return {
    kind: 'directional',
    reliability,
    stop,
    status: finding.verdict === 'valid' ? 'verified' : 'awaiting holdout',
    headline: `${verb} ${finding.outcomeLabel} for ${sessions} ${finding.conditionText.replace(/^On /, 'on ')}.`,
    expressions: EXPRESSIONS[finding.outcomeId] ?? [],
    entry,
    exit,
    expected: {
      gross,
      cost,
      net,
      hitRate: finding.hitRate,
      usualHitRate: finding.restHitRate,
      typicalSwing: swing,
      worst: finding.worst,
      holdoutNet: finding.holdout && finding.holdout.n > 0 ? sign * finding.holdout.mean - cost : null,
    },
    frequency: { perYear: finding.perYear, netPerYearOnNotional: finding.perYear * net },
    sizing: {
      riskBudget,
      notional,
      shareOfCapital: capital > 0 ? notional / capital : 0,
      kellyCap,
      paperNotional,
      text: `Reliability ${(reliability * 100).toFixed(0)}% (same direction in ${finding.years.filter((year) => year.agrees).length} of ${finding.years.length} years${finding.verdict === 'valid' ? '' : ', halved until the holdout confirms it'}) scales the base risk of ${(RISK_SHARE * 100).toFixed(1)}% of capital. Risking ${dollars(riskBudget)} of ${dollars(capital)} on a move of twice the usual swing gives ${dollars(byRisk)}; a quarter of the Kelly size is ${dollars(kellyCap)}. The size used is ${dollars(notional)}, set by ${limiting}. At ${finding.perYear.toFixed(0)} trades a year that is roughly ${dollars(notional * finding.perYear * net)} a year if the edge held in full. The paper ledger uses its own fixed ${dollars(paperNotional)} per trade.`,
    },
    risks,
    invalidation,
    paperReady: finding.verdict === 'valid' && finding.promotable,
    disclaimer: 'A research suggestion drawn mechanically from past data, not advice. Lagoon never places real trades.',
  };
}

// "Moves more than usual" is not a direction, so there is nothing to buy or sell outright. The natural
// expression is options: own both a call and a put over the window and be paid if the move is large
// either way. Whether that pays depends on what the options cost, which Lagoon does not have, so this
// card is a sketch to check against real option prices and can never go to the paper ledger as it is.
function volatilityStrategy(finding: Finding, capital: number, reliability: number): Strategy {
  const more = finding.direction === 'long';
  const weather = finding.atoms.some((atom) => atom.kind === 'weather');
  const sessions = finding.horizonDays === 1 ? 'one session' : `${finding.horizonDays} sessions`;
  const base = finding.outcomeLabel.replace(/, size of move$/, '');
  const expressions: Expression[] = (EXPRESSIONS[finding.instrumentId ?? ''] ?? [])
    .filter((item) => item.kind === 'futures' || item.kind === 'ETF')
    .map((item) => ({ name: `Options on ${item.name}`, kind: 'options' as const }));
  const riskBudget = capital * RISK_SHARE * reliability;
  return {
    kind: more ? 'volatility' : 'none',
    reliability,
    stop: more ? 'The premium paid is the most that can be lost, so no stop is needed.' : 'Not applicable.',
    status: finding.verdict === 'valid' ? 'verified' : 'awaiting holdout',
    headline: more
      ? `${base} moves more than usual ${finding.conditionText.replace(/^On /, 'on ')}: a case for owning options over ${sessions}, not for picking a direction.`
      : `${base} moves less than usual ${finding.conditionText.replace(/^On /, 'on ')}. Useful for timing other trades into a quiet window; selling options to collect on it carries open-ended losses and is not suggested.`,
    expressions: more ? expressions : [],
    entry: more
      ? `${weather ? 'At the first close after the weather for the day is final' : 'At the close before the date'}, buy a call and a put at the current price (a straddle) with the nearest expiry after the window ends.`
      : 'No entry: use it as context for other positions.',
    exit: more ? `Sell both at the close ${sessions} later.` : 'None.',
    expected: {
      gross: finding.mean,
      cost: 0,
      net: finding.mean - finding.restMean,
      hitRate: finding.hitRate,
      usualHitRate: finding.restHitRate,
      typicalSwing: finding.spread,
      worst: finding.worst,
      holdoutNet: finding.holdout && finding.holdout.n > 0 ? finding.holdout.mean - finding.holdout.restMean : null,
    },
    frequency: { perYear: finding.perYear, netPerYearOnNotional: 0 },
    sizing: {
      riskBudget,
      notional: more ? riskBudget : 0,
      shareOfCapital: more && capital > 0 ? riskBudget / capital : 0,
      kellyCap: 0,
      paperNotional: 0,
      text: more
        ? `Spend at most ${dollars(riskBudget)} in premium per signal: the base ${(RISK_SHARE * 100).toFixed(1)}% of ${dollars(capital)} scaled by a reliability of ${(reliability * 100).toFixed(0)}%. Premium is the whole risk.`
        : 'Nothing to size.',
    },
    risks: [
      `Moves on these days averaged ${finding.mean.toFixed(2)} times the market's recent norm, against ${finding.restMean.toFixed(2)} times on other days. Options already charge for the ordinary move and for known busy days, so the trade only pays if the market has not priced the difference. Lagoon has no option prices and has not checked this.`,
      'It was found by searching, so the measured gap is overstated even after every check.',
      'Options lose value every day they are held and cost more to trade than the underlying.',
      ...(finding.mechanism.tag === 'none' ? ['There is no known reason for it.'] : []),
    ],
    invalidation: [
      'Drop it if the options are already priced for a move this size (compare the straddle price with the average move above).',
      'Retire it if moves on the next 20 matching days average no more than ordinary days.',
      'Retire it if a later scan no longer passes the checks with the new data included.',
    ],
    paperReady: false,
    disclaimer: 'A research suggestion drawn mechanically from past data, not advice. Lagoon never places real trades, and its paper ledger cannot hold options.',
  };
}
