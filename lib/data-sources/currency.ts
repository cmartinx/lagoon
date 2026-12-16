import type { DataSource, DataSourceResult, Metric } from '@/lib/data-sources/types';
import { fetchJson, nowIso, toNumber } from '@/lib/utils';

interface CoinbaseSpot {
  data?: {
    amount?: string;
    base?: string;
    currency?: string;
  };
}

interface FxPayload {
  rates?: Record<string, number>;
}

export const currencySource: DataSource = {
  id: 'currency',
  name: 'Macro Indicators',
  category: 'economic',
  pollInterval: 5 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const [fx, btc, eth] = await Promise.all([
      fetchJson<FxPayload>('https://open.er-api.com/v6/latest/USD', undefined, 20_000),
      fetchJson<CoinbaseSpot>('https://api.coinbase.com/v2/prices/BTC-USD/spot', undefined, 20_000),
      fetchJson<CoinbaseSpot>('https://api.coinbase.com/v2/prices/ETH-USD/spot', undefined, 20_000),
    ]);

    const rates = fx.rates ?? {};

    const metrics: Metric[] = [
      {
        id: 'fx-eur',
        label: 'EURUSD',
        value: toNumber(rates.EUR, 0),
      },
      {
        id: 'fx-cny',
        label: 'USDCNY',
        value: toNumber(rates.CNY, 0),
      },
      {
        id: 'fx-rub',
        label: 'USDRUB',
        value: toNumber(rates.RUB, 0),
      },
      {
        id: 'crypto-btc',
        label: 'BTC',
        value: Math.round(toNumber(btc.data?.amount, 0)),
        unit: 'USD',
      },
      {
        id: 'crypto-eth',
        label: 'ETH',
        value: Math.round(toNumber(eth.data?.amount, 0)),
        unit: 'USD',
      },
    ];

    return {
      source: 'Macro Indicators',
      timestamp: nowIso(),
      data: {
        rates,
        btc: btc.data,
        eth: eth.data,
      },
      metrics,
      alerts: [],
    };
  },
};
