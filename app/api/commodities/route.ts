import type { CommodityId } from '@/lib/data/trade-routes';
import { getQuotes } from '@/lib/markets/quotes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface CommodityQuote {
  commodity: CommodityId;
  symbol: string;
  name: string;
  unit: string;
  price: number;
  currency: string;
  changePct: number | null;
  series: number[];
}

// The one benchmark per trade-lane commodity, drawn from the shared quote set.
export async function GET() {
  const payload = await getQuotes();
  const quotes: CommodityQuote[] = payload.quotes
    .filter((quote) => quote.commodity)
    .map((quote) => ({
      commodity: quote.commodity as CommodityId,
      symbol: quote.symbol,
      name: quote.name,
      unit: quote.unit,
      price: quote.price,
      currency: quote.currency,
      changePct: quote.changePct,
      series: quote.series,
    }));

  return Response.json(
    { timestamp: payload.timestamp, source: payload.source, quotes, unavailable: payload.unavailable },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
