import { INSTRUMENTS } from '@/lib/markets/instruments';

// Public market data beyond prices: rates, credit, liquidity, positioning and inventories.
//
// One rule governs how these are stored: a value is filed under the day it was publicly known by the
// US close, not the day it describes. A positioning report measured on Tuesday and published on Friday
// is filed under Friday. Research can then treat "today's value" as something a person could have had.
// Release lags below are the normal schedule; holiday weeks slip by a day or two and are not corrected.

export type StreamSource = 'fred' | 'cftc' | 'treasury' | 'eia';
export type StreamKind = 'price' | 'rate' | 'report';
export type StreamGroup = 'rates' | 'credit' | 'liquidity' | 'positioning' | 'inventories';
export type StreamUnit = 'pct' | 'index' | 'usd-bn' | 'thousands' | 'pct-oi' | 'mbbl' | 'bcf';

export interface Stream {
  id: string; // name in the series store
  source: StreamSource;
  code: string; // the source's own identifier
  label: string;
  kind: StreamKind;
  group: StreamGroup;
  unit: StreamUnit;
  cadence: 'daily' | 'weekly';
  releaseLagDays: number;
  releaseLagBusiness?: boolean; // count the lag in weekdays rather than calendar days
  panel?: boolean; // shown on the dashboard's Impact panel
  derived?: boolean; // computed from other series here; kept out of pair scans that would rediscover the arithmetic
  instrumentId?: string;
  caveat?: string;
}

export const STREAM_GROUP_LABELS: Record<StreamGroup, string> = {
  rates: 'Rates',
  credit: 'Credit',
  liquidity: 'Liquidity and conditions',
  positioning: 'Futures positioning',
  inventories: 'Energy inventories',
};

export const SOURCE_LABELS: Record<StreamSource, string> = {
  fred: 'FRED (St. Louis Fed)',
  cftc: 'CFTC Commitments of Traders',
  treasury: 'US Treasury Fiscal Data',
  eia: 'US Energy Information Administration',
};

const ICE_NOTE = 'FRED carries only the last three years of ICE BofA indices.';

const FRED: Array<Omit<Stream, 'id' | 'source' | 'releaseLagDays' | 'cadence'> & Partial<Pick<Stream, 'releaseLagDays' | 'cadence'>>> = [
  { code: 'DGS3MO', label: '3-month Treasury yield', kind: 'rate', group: 'rates', unit: 'pct' },
  { code: 'DGS2', label: '2-year Treasury yield', kind: 'rate', group: 'rates', unit: 'pct', panel: true },
  { code: 'DGS10', label: '10-year Treasury yield', kind: 'rate', group: 'rates', unit: 'pct', panel: true },
  { code: 'DGS30', label: '30-year Treasury yield', kind: 'rate', group: 'rates', unit: 'pct' },
  { code: 'T10Y2Y', label: 'Yield curve (10y − 2y)', kind: 'rate', group: 'rates', unit: 'pct', panel: true, derived: true },
  { code: 'DFII10', label: '10-year real yield (TIPS)', kind: 'rate', group: 'rates', unit: 'pct' },
  { code: 'T10YIE', label: '10-year breakeven', kind: 'rate', group: 'rates', unit: 'pct', panel: true },
  { code: 'SOFR', label: 'SOFR overnight rate', kind: 'report', group: 'rates', unit: 'pct', releaseLagDays: 1, releaseLagBusiness: true },
  { code: 'BAMLH0A0HYM2', label: 'High-yield spread', kind: 'rate', group: 'credit', unit: 'pct', panel: true, caveat: ICE_NOTE },
  { code: 'BAMLC0A0CM', label: 'Inv.-grade spread', kind: 'rate', group: 'credit', unit: 'pct', panel: true, caveat: ICE_NOTE },
  { code: 'DTWEXBGS', label: 'Broad trade-weighted dollar', kind: 'price', group: 'liquidity', unit: 'index', caveat: 'Published by the Fed about a week in arrears; filed here under the day it describes.' },
  {
    code: 'NFCI',
    label: 'Financial conditions (NFCI)',
    kind: 'report',
    group: 'liquidity',
    unit: 'index',
    cadence: 'weekly',
    releaseLagDays: 5,
    panel: true,
    caveat: 'Re-estimated every week, so past values here are today\'s revised figures, not what was published at the time.',
  },
  {
    code: 'WALCL',
    label: 'Federal Reserve balance sheet',
    kind: 'report',
    group: 'liquidity',
    unit: 'usd-bn',
    cadence: 'weekly',
    releaseLagDays: 2,
  },
  {
    code: 'ICSA',
    label: 'US initial jobless claims',
    kind: 'report',
    group: 'liquidity',
    unit: 'thousands',
    cadence: 'weekly',
    releaseLagDays: 5,
    caveat: 'Revised the following week; history here is the revised figure.',
  },
  { code: 'MORTGAGE30US', label: '30-year mortgage rate', kind: 'report', group: 'rates', unit: 'pct', cadence: 'weekly', releaseLagDays: 0 },
];

// Futures with no matching instrument on the tape that are still worth holding positioning for.
const EXTRA_COT: Array<{ code: string; label: string }> = [{ code: '043602', label: '10-year Treasury note' }];

const EIA: Array<{ code: string; route: string; label: string; unit: StreamUnit; releaseLagDays: number }> = [
  { code: 'WCESTUS1', route: 'petroleum/stoc/wstk', label: 'US crude stocks (ex. reserve)', unit: 'mbbl', releaseLagDays: 5 },
  { code: 'WGTSTUS1', route: 'petroleum/stoc/wstk', label: 'US gasoline stocks', unit: 'mbbl', releaseLagDays: 5 },
  { code: 'WDISTUS1', route: 'petroleum/stoc/wstk', label: 'US distillate stocks', unit: 'mbbl', releaseLagDays: 5 },
  { code: 'NW2_EPG0_SWO_R48_BCF', route: 'natural-gas/stor/wkly', label: 'US natural gas in storage', unit: 'bcf', releaseLagDays: 6 },
];

export const EIA_ROUTES = Object.fromEntries(EIA.map((item) => [item.code, item.route])) as Record<string, string>;

export const STREAMS: Stream[] = [
  ...FRED.map((item) => ({ releaseLagDays: 0, cadence: 'daily' as const, ...item, id: `fred:${item.code}`, source: 'fred' as const })),
  {
    id: 'treasury:tga',
    source: 'treasury',
    code: 'operating_cash_balance',
    label: 'Treasury cash (TGA)',
    kind: 'report',
    group: 'liquidity',
    unit: 'usd-bn',
    cadence: 'daily',
    // The Daily Treasury Statement appears at about the US close on the next business day.
    releaseLagDays: 1,
    releaseLagBusiness: true,
    panel: true,
  },
  ...INSTRUMENTS.filter((instrument) => instrument.cot).map((instrument) => ({
    id: `cot:${instrument.cot}`,
    source: 'cftc' as const,
    code: instrument.cot as string,
    label: `Speculative positioning: ${instrument.name}`,
    kind: 'report' as const,
    group: 'positioning' as const,
    unit: 'pct-oi' as const,
    cadence: 'weekly' as const,
    releaseLagDays: 3,
    instrumentId: instrument.id,
  })),
  ...EXTRA_COT.map((item) => ({
    id: `cot:${item.code}`,
    source: 'cftc' as const,
    code: item.code,
    label: `Speculative positioning: ${item.label}`,
    kind: 'report' as const,
    group: 'positioning' as const,
    unit: 'pct-oi' as const,
    cadence: 'weekly' as const,
    releaseLagDays: 3,
  })),
  ...EIA.map((item) => ({
    id: `eia:${item.code}`,
    source: 'eia' as const,
    code: item.code,
    label: item.label,
    kind: 'report' as const,
    group: 'inventories' as const,
    unit: item.unit,
    cadence: 'weekly' as const,
    releaseLagDays: item.releaseLagDays,
  })),
];

export const STREAM_BY_ID = Object.fromEntries(STREAMS.map((item) => [item.id, item])) as Record<string, Stream>;

export function streamsFrom(source: StreamSource): Stream[] {
  return STREAMS.filter((item) => item.source === source);
}

function addDays(day: string, count: number, weekdaysOnly: boolean): string {
  const date = new Date(`${day}T00:00:00Z`);
  let left = count;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const weekday = date.getUTCDay();
    if (!weekdaysOnly || (weekday !== 0 && weekday !== 6)) left -= 1;
  }
  return date.toISOString().slice(0, 10);
}

// The day a value describing `day` could first be acted on.
export function knownOn(stream: Stream, day: string): string {
  return stream.releaseLagDays > 0 ? addDays(day, stream.releaseLagDays, Boolean(stream.releaseLagBusiness)) : day;
}

// Moves a source's observations onto the days they became known. Rows keep the observation's own
// date alongside, so a display can say what period a number describes.
export function toKnownDays(stream: Stream, points: Array<{ day: string; value: number }>): Array<{ day: string; value: number; observed: string }> {
  return points.map((point) => ({ day: knownOn(stream, point.day), value: point.value, observed: point.day }));
}
