import type { BookLevel } from '@/lib/prediction/kalshi';

// What each venue charges a buyer who takes a resting order, per its published schedule.
//
// Kalshi (fee schedule effective July 7, 2026): round up to the cent of 0.07 x M x contracts x P x (1 - P),
// where M is the series' multiplier (1 for most, read from the series). Nothing is charged at settlement.
//
// Polymarket: contracts x rate x (P x (1 - P)) ^ exponent, takers only, with the rate and exponent carried
// on each market (0.05 for sports, finance and elections, 0.01 for most others, none on geopolitics as
// read on Dec 18, 2026). Nothing is charged at settlement.
//
// Left out because they depend on the trader, not the trade: moving dollars to and from USDC, card
// deposit fees, and gas.

export const KALSHI_TAKER_RATE = 0.07;
// Used only when Polymarket did not say what a market charges. The highest rate on its schedule, so an
// unknown fee can make a spread look worse but never better.
export const POLYMARKET_FALLBACK_RATE = 0.05;

export interface FeeTerms {
  kalshiMultiplier: number;
  polymarketRate: number;
  polymarketExponent: number;
  polymarketAssumed: boolean; // true when the fallback rate was used
}

export function feeTerms(input: { kalshiMultiplier?: number | null; polymarketRate?: number | null; polymarketExponent?: number | null }): FeeTerms {
  const known = typeof input.polymarketRate === 'number' && Number.isFinite(input.polymarketRate);
  return {
    kalshiMultiplier: typeof input.kalshiMultiplier === 'number' && Number.isFinite(input.kalshiMultiplier) ? input.kalshiMultiplier : 1,
    polymarketRate: known ? (input.polymarketRate as number) : POLYMARKET_FALLBACK_RATE,
    polymarketExponent: typeof input.polymarketExponent === 'number' && input.polymarketExponent > 0 ? input.polymarketExponent : 1,
    polymarketAssumed: !known,
  };
}

// Before rounding, per contract.
export function kalshiFeePer(price: number, multiplier = 1): number {
  return KALSHI_TAKER_RATE * multiplier * price * (1 - price);
}

export function kalshiFee(price: number, contracts: number, multiplier = 1): number {
  const raw = kalshiFeePer(price, multiplier) * contracts;
  return raw <= 0 ? 0 : Math.ceil(raw * 100 - 1e-9) / 100;
}

export function polymarketFeePer(price: number, rate: number, exponent = 1): number {
  return rate * Math.pow(price * (1 - price), exponent);
}

export interface LockQuote {
  yesPrice: number; // best price for the YES leg
  noPrice: number; // best price for the NO leg
  gross: number; // 1 - yesPrice - noPrice, per pair, at the best prices
  feeYes: number; // per pair at the best prices
  feeNo: number;
  net: number; // gross - fees, per pair, at the best prices
  depth: number; // pairs that can be bought while each further pair still nets more than zero
  cost: number; // dollars needed to buy that depth, fees included
  profit: number; // dollars locked in across that depth, after fees
}

// Buy YES on one venue and NO on the other. One of the two pays 1.00, so anything under 1.00 for the
// pair, fees included, is locked in if both venues resolve the question the same way.
export function priceLock(
  yesVenue: 'polymarket' | 'kalshi',
  yesLevels: BookLevel[],
  noLevels: BookLevel[],
  fees: FeeTerms,
): LockQuote | null {
  if (yesLevels.length === 0 || noLevels.length === 0) return null;
  const feeFor = (venue: 'polymarket' | 'kalshi', price: number) =>
    venue === 'kalshi' ? kalshiFeePer(price, fees.kalshiMultiplier) : polymarketFeePer(price, fees.polymarketRate, fees.polymarketExponent);
  const noVenue = yesVenue === 'kalshi' ? 'polymarket' : 'kalshi';

  const yesPrice = yesLevels[0].price;
  const noPrice = noLevels[0].price;
  const feeYes = feeFor(yesVenue, yesPrice);
  const feeNo = feeFor(noVenue, noPrice);

  // Walk both books together, cheapest first, for as long as one more pair still makes money.
  let depth = 0;
  let cost = 0;
  let profit = 0;
  let kalshiRaw = 0;
  let i = 0;
  let j = 0;
  let leftYes = yesLevels[0].size;
  let leftNo = noLevels[0].size;
  while (i < yesLevels.length && j < noLevels.length) {
    const py = yesLevels[i].price;
    const pn = noLevels[j].price;
    const fy = feeFor(yesVenue, py);
    const fn = feeFor(noVenue, pn);
    const margin = 1 - py - pn - fy - fn;
    if (margin <= 0) break;
    const take = Math.min(leftYes, leftNo);
    depth += take;
    cost += take * (py + pn + fy + fn);
    profit += take * margin;
    kalshiRaw += take * (yesVenue === 'kalshi' ? fy : fn);
    leftYes -= take;
    leftNo -= take;
    if (leftYes <= 1e-9) {
      i += 1;
      leftYes = yesLevels[i]?.size ?? 0;
    }
    if (leftNo <= 1e-9) {
      j += 1;
      leftNo = noLevels[j]?.size ?? 0;
    }
  }
  // Kalshi rounds its fee up to the cent on the order.
  const rounding = kalshiRaw > 0 ? Math.ceil(kalshiRaw * 100 - 1e-9) / 100 - kalshiRaw : 0;

  return {
    yesPrice,
    noPrice,
    gross: 1 - yesPrice - noPrice,
    feeYes,
    feeNo,
    net: 1 - yesPrice - noPrice - feeYes - feeNo,
    depth,
    cost: cost + rounding,
    profit: profit - rounding,
  };
}
