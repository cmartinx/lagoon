import type { CommodityId } from '@/lib/data/trade-routes';

// Instruments shown in the impact view. Symbols are Yahoo Finance tickers unless `source` says otherwise.
export type InstrumentGroup = 'risk' | 'fx' | 'energy' | 'materials' | 'agriculture' | 'equities' | 'crypto';

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  unit: string;
  group: InstrumentGroup;
  commodity?: CommodityId;
  // Where quotes and history come from. Coinbase symbols are exchange product ids.
  source?: 'yahoo' | 'coinbase';
  // Trades every day of the week. Research keeps such series off the shared trading calendar.
  continuous?: boolean;
  // CFTC contract market code of the matching futures contract, for Commitments of Traders positioning.
  cot?: string;
}

export const INSTRUMENTS: Instrument[] = [
  { id: 'spx', symbol: '^GSPC', name: 'S&P 500', unit: 'index', group: 'risk', cot: '13874A' },
  { id: 'vix', symbol: '^VIX', name: 'VIX volatility', unit: 'index', group: 'risk', cot: '1170E1' },
  { id: 'dxy', symbol: 'DX-Y.NYB', name: 'US dollar index', unit: 'index', group: 'risk', cot: '098662' },
  { id: 'gold', symbol: 'GC=F', name: 'Gold', unit: 'per ounce', group: 'risk', cot: '088691' },
  { id: 'gbpusd', symbol: 'GBPUSD=X', name: 'Pound / US dollar', unit: 'USD per GBP', group: 'fx', cot: '096742' },
  { id: 'eurusd', symbol: 'EURUSD=X', name: 'Euro / US dollar', unit: 'USD per EUR', group: 'fx', cot: '099741' },
  { id: 'usdjpy', symbol: 'JPY=X', name: 'US dollar / yen', unit: 'JPY per USD', group: 'fx' },
  { id: 'brent', symbol: 'BZ=F', name: 'Brent crude', unit: 'per barrel', group: 'energy', commodity: 'crude' },
  { id: 'wti', symbol: 'CL=F', name: 'WTI crude', unit: 'per barrel', group: 'energy', cot: '067651' },
  { id: 'ttf', symbol: 'TTF=F', name: 'Dutch TTF gas', unit: 'per MWh', group: 'energy', commodity: 'lng' },
  { id: 'henry-hub', symbol: 'NG=F', name: 'US natural gas', unit: 'per MMBtu', group: 'energy', cot: '023651' },
  { id: 'coal', symbol: 'MTF=F', name: 'Rotterdam coal (API2)', unit: 'per tonne', group: 'energy', commodity: 'coal' },
  { id: 'iron-ore', symbol: 'TIO=F', name: 'Iron ore 62% Fe', unit: 'per tonne', group: 'materials', commodity: 'iron-ore' },
  { id: 'copper', symbol: 'HG=F', name: 'COMEX copper', unit: 'per pound', group: 'materials', commodity: 'copper', cot: '085692' },
  { id: 'wheat', symbol: 'ZW=F', name: 'Chicago wheat', unit: 'per bushel', group: 'agriculture', commodity: 'grain', cot: '001602' },
  { id: 'corn', symbol: 'ZC=F', name: 'Chicago corn', unit: 'per bushel', group: 'agriculture', cot: '002602' },
  { id: 'soybeans', symbol: 'ZS=F', name: 'Chicago soybeans', unit: 'per bushel', group: 'agriculture', cot: '005602' },
  { id: 'energy-equities', symbol: 'XLE', name: 'US energy equities (XLE)', unit: 'ETF', group: 'equities' },
  { id: 'defense-equities', symbol: 'ITA', name: 'US aerospace & defense (ITA)', unit: 'ETF', group: 'equities' },
  { id: 'bitcoin', symbol: 'BTC-USD', name: 'Bitcoin', unit: 'per coin', group: 'crypto', source: 'coinbase', continuous: true, cot: '133741' },
  { id: 'ether', symbol: 'ETH-USD', name: 'Ether', unit: 'per coin', group: 'crypto', source: 'coinbase', continuous: true },
];

export const INSTRUMENT_BY_ID = Object.fromEntries(INSTRUMENTS.map((item) => [item.id, item])) as Record<string, Instrument>;

export const GROUP_LABELS: Record<InstrumentGroup, string> = {
  risk: 'Risk gauges',
  fx: 'Currencies',
  energy: 'Energy',
  materials: 'Materials',
  agriculture: 'Agriculture',
  equities: 'Equities',
  crypto: 'Crypto (trades through weekends)',
};

// Which instruments are worth having on screen for a given kind of situation. This is an editorial
// shortlist of what people watch, not a claim that the event is moving the price.
const ALWAYS_FOR_CONFLICT = ['gold', 'vix', 'defense-equities'];

const BY_COMMODITY: Record<CommodityId, string[]> = {
  crude: ['brent', 'wti', 'energy-equities'],
  lng: ['ttf', 'henry-hub'],
  'iron-ore': ['iron-ore'],
  coal: ['coal'],
  grain: ['wheat', 'corn', 'soybeans'],
  copper: ['copper'],
};

export function instrumentsForCommodities(commodities: CommodityId[], conflict: boolean): string[] {
  const ids = new Set<string>();
  for (const commodity of commodities) {
    for (const id of BY_COMMODITY[commodity] ?? []) ids.add(id);
  }
  if (conflict) {
    for (const id of ALWAYS_FOR_CONFLICT) ids.add(id);
  }
  return [...ids];
}

const CONFLICT_LAYERS = new Set(['conflicts', 'gdelt-conflict', 'gdelt-unrest']);
const DISASTER_LAYERS = new Set(['earthquakes', 'volcanoes', 'fires', 'gdacs-disasters', 'gdelt-disaster', 'weather-alerts']);

export function isConflictLayer(layer?: string): boolean {
  return Boolean(layer && CONFLICT_LAYERS.has(layer));
}

export function isDisasterLayer(layer?: string): boolean {
  return Boolean(layer && DISASTER_LAYERS.has(layer));
}
