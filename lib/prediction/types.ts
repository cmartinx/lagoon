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
  // Set when the market is "this side wins this game". The sports matcher pairs on these fields, not on wording.
  sport?: SportSide;
}

export interface SportSide {
  side: string; // the team or player YES pays on
  opponent: string;
  code?: string; // the venue's short code for the side (LAL), where it gives one
  startsAt: number | null; // scheduled start, as the venue gives it
  league?: string;
  women?: boolean; // a women's competition, where the venue says so
  draw: boolean; // the venue lists a separate draw outcome for this game
  twoWay: boolean; // Polymarket only: one market with two named outcomes, so a draw or no-result splits 50-50
}

export function mid(market: PredictionMarket): number | null {
  if (market.yesBid !== null && market.yesAsk !== null && market.yesAsk >= market.yesBid) return (market.yesBid + market.yesAsk) / 2;
  return market.last;
}
