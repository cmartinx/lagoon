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
  // What the arbitrage tracker needs on top of the price: size at the quote, the venue's own fee terms
  // and the text that says how the question resolves.
  yesBidSize?: number | null; // contracts wanted at the best YES bid (the size a NO buyer can take)
  yesAskSize?: number | null; // contracts offered at the best YES ask
  feeRate?: number | null; // Polymarket: the market's own taker rate. Null = the venue did not say.
  feeExponent?: number | null;
  seriesTicker?: string; // Kalshi: the series, which is what its fee multiplier hangs off
  rules?: string;
  resolutionSource?: string;
}

export function mid(market: PredictionMarket): number | null {
  if (market.yesBid !== null && market.yesAsk !== null && market.yesAsk >= market.yesBid) return (market.yesBid + market.yesAsk) / 2;
  return market.last;
}
