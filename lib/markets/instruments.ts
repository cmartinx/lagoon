import type { CommodityId } from '@/lib/data/trade-routes';

// Instruments shown in the impact view. Symbols are Yahoo Finance tickers.
export type InstrumentGroup = 'risk' | 'energy' | 'materials' | 'agriculture' | 'equities';

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  unit: string;
  group: InstrumentGroup;
  commodity?: CommodityId;
}

export const INSTRUMENTS: Instrument[] = [
  { id: 'spx', symbol: '^GSPC', name: 'S&P 500', unit: 'index', group: 'risk' },
  { id: 'vix', symbol: '^VIX', name: 'VIX volatility', unit: 'index', group: 'risk' },
  { id: 'dxy', symbol: 'DX-Y.NYB', name: 'US dollar index', unit: 'index', group: 'risk' },
  { id: 'gold', symbol: 'GC=F', name: 'Gold', unit: 'per ounce', group: 'risk' },
  { id: 'brent', symbol: 'BZ=F', name: 'Brent crude', unit: 'per barrel', group: 'energy', commodity: 'crude' },
  { id: 'wti', symbol: 'CL=F', name: 'WTI crude', unit: 'per barrel', group: 'energy' },
  { id: 'ttf', symbol: 'TTF=F', name: 'Dutch TTF gas', unit: 'per MWh', group: 'energy', commodity: 'lng' },
  { id: 'henry-hub', symbol: 'NG=F', name: 'US natural gas', unit: 'per MMBtu', group: 'energy' },
  { id: 'coal', symbol: 'MTF=F', name: 'Rotterdam coal (API2)', unit: 'per tonne', group: 'energy', commodity: 'coal' },
  { id: 'iron-ore', symbol: 'TIO=F', name: 'Iron ore 62% Fe', unit: 'per tonne', group: 'materials', commodity: 'iron-ore' },
  { id: 'copper', symbol: 'HG=F', name: 'COMEX copper', unit: 'per pound', group: 'materials', commodity: 'copper' },
  { id: 'wheat', symbol: 'ZW=F', name: 'Chicago wheat', unit: 'per bushel', group: 'agriculture', commodity: 'grain' },
  { id: 'corn', symbol: 'ZC=F', name: 'Chicago corn', unit: 'per bushel', group: 'agriculture' },
  { id: 'soybeans', symbol: 'ZS=F', name: 'Chicago soybeans', unit: 'per bushel', group: 'agriculture' },
  { id: 'energy-equities', symbol: 'XLE', name: 'US energy equities (XLE)', unit: 'ETF', group: 'equities' },
  { id: 'defense-equities', symbol: 'ITA', name: 'US aerospace & defense (ITA)', unit: 'ETF', group: 'equities' },
];

export const INSTRUMENT_BY_ID = Object.fromEntries(INSTRUMENTS.map((item) => [item.id, item])) as Record<string, Instrument>;

export const GROUP_LABELS: Record<InstrumentGroup, string> = {
  risk: 'Risk gauges',
  energy: 'Energy',
  materials: 'Materials',
  agriculture: 'Agriculture',
  equities: 'Equities',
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
