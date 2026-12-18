export type Venue = 'polymarket' | 'kalshi';

// One yes/no question on one venue, with prices as probabilities between 0 and 1.
export interface PredictionMarket {
  venue: Venue;
  id: string;
  title: string;
  category?: string;
  yesBid: number | null; // best price someone will pay for YES
  yesAsk: number | null; // best price at which YES can be bought
  last: number | null;
  volume24h: number;
  liquidity: number | null;
  closesAt: number | null;
  url?: string;
  historyKey?: string; // what the venue's price-history endpoint needs besides the id
}

export function mid(market: PredictionMarket): number | null {
  if (market.yesBid !== null && market.yesAsk !== null && market.yesAsk >= market.yesBid) return (market.yesBid + market.yesAsk) / 2;
  return market.last;
}
