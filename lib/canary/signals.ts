import type { DataSourceResult } from '@/lib/data-sources/types';
import { toNumber } from '@/lib/utils';

export type CanarySignalStatus = 'nominal' | 'elevated' | 'critical';

export interface CanarySignal {
  id:
    | 'tarmac'
    | 'spectrum'
    | 'dark-ships'
    | 'hotline'
    | 'money-talks'
    | 'blackout'
    | 'tremor'
    | 'chatter'
    | 'scanner';
  name: string;
  status: CanarySignalStatus;
  score: 0 | 1 | 3;
  detail: string;
  value: number;
  thresholdYellow: number;
  thresholdRed: number;
}

export interface CanaryInput {
  [sourceId: string]: DataSourceResult | null;
}

function statusFromThreshold(value: number, yellow: number, red: number): CanarySignalStatus {
  if (value >= red) return 'critical';
  if (value >= yellow) return 'elevated';
  return 'nominal';
}

function scoreFromStatus(status: CanarySignalStatus): 0 | 1 | 3 {
  if (status === 'critical') return 3;
  if (status === 'elevated') return 1;
  return 0;
}

export function computeCanarySignals(input: CanaryInput): CanarySignal[] {
  const openskyFeatures = input.opensky?.geoFeatures?.features ?? [];
  const jammingFeatures = input.jamming?.geoFeatures?.features ?? [];
  const maritimeEntries = (input.maritime?.data as Array<Record<string, unknown>> | undefined) ?? [];
  const gdeltArticles = (input.gdelt?.data as Array<Record<string, unknown>> | undefined) ?? [];
  const markets = (input.polymarket?.data as Array<Record<string, unknown>> | undefined) ?? [];
  const outages = (input['internet-outages']?.data as Array<Record<string, unknown>> | undefined) ?? [];
  const quakeFeatures = input['usgs-earthquakes']?.geoFeatures?.features ?? [];
  const rssItems = (input['rss-feeds']?.data as Array<Record<string, unknown>> | undefined) ?? [];
  const scannerFeeds = (input.scanner?.data as Array<Record<string, unknown>> | undefined) ?? [];

  const tarmacValue = openskyFeatures.filter((feature) => feature.properties?.isMilitaryCandidate).length;
  const tarmacStatus = statusFromThreshold(tarmacValue, 8, 16);

  const spectrumValue = jammingFeatures.filter(
    (feature) => String(feature.properties?.classification ?? '').toLowerCase() === 'red',
  ).length;
  const spectrumStatus = statusFromThreshold(spectrumValue, 2, 5);

  const darkShipValue = maritimeEntries.filter((entry) => entry.aisOff === true).length;
  const darkShipStatus = statusFromThreshold(darkShipValue, 3, 10);

  const negativeToneCount = gdeltArticles.filter((article) => toNumber(article.tone, 0) <= -3).length;
  const hotlineStatus = statusFromThreshold(negativeToneCount, 15, 30);

  const highConvictionMarkets = markets.filter((market) => toNumber(market.yesProbability, 0) >= 0.7).length;
  const moneyStatus = statusFromThreshold(highConvictionMarkets, 1, 3);

  const blackoutValue = outages.length;
  const blackoutStatus = statusFromThreshold(blackoutValue, 1, 3);

  const tremorValue = quakeFeatures.filter((feature) => toNumber(feature.properties?.magnitude, 0) >= 4.5).length;
  const tremorStatus = statusFromThreshold(tremorValue, 1, 2);

  const chatterValue = rssItems.length;
  const chatterStatus = statusFromThreshold(chatterValue, 80, 150);

  const scannerValue = scannerFeeds.filter((feed) => toNumber(feed.anomalyScore, 1) >= 3).length;
  const scannerStatus = statusFromThreshold(scannerValue, 1, 3);

  const output: CanarySignal[] = [
    {
      id: 'tarmac',
      name: 'TARMAC',
      status: tarmacStatus,
      score: scoreFromStatus(tarmacStatus),
      detail: `${tarmacValue} military-pattern flights in monitored window`,
      value: tarmacValue,
      thresholdYellow: 8,
      thresholdRed: 16,
    },
    {
      id: 'spectrum',
      name: 'SPECTRUM',
      status: spectrumStatus,
      score: scoreFromStatus(spectrumStatus),
      detail: `${spectrumValue} high-interference hex cells`,
      value: spectrumValue,
      thresholdYellow: 2,
      thresholdRed: 5,
    },
    {
      id: 'dark-ships',
      name: 'DARK SHIPS',
      status: darkShipStatus,
      score: scoreFromStatus(darkShipStatus),
      detail: `${darkShipValue} AIS blackouts near monitored maritime zones`,
      value: darkShipValue,
      thresholdYellow: 3,
      thresholdRed: 10,
    },
    {
      id: 'hotline',
      name: 'HOTLINE',
      status: hotlineStatus,
      score: scoreFromStatus(hotlineStatus),
      detail: `${negativeToneCount} negative-tone conflict stories`,
      value: negativeToneCount,
      thresholdYellow: 15,
      thresholdRed: 30,
    },
    {
      id: 'money-talks',
      name: 'MONEY TALKS',
      status: moneyStatus,
      score: scoreFromStatus(moneyStatus),
      detail: `${highConvictionMarkets} markets above 70% conviction`,
      value: highConvictionMarkets,
      thresholdYellow: 1,
      thresholdRed: 3,
    },
    {
      id: 'blackout',
      name: 'BLACKOUT',
      status: blackoutStatus,
      score: scoreFromStatus(blackoutStatus),
      detail: `${blackoutValue} outage annotations in lookback window`,
      value: blackoutValue,
      thresholdYellow: 1,
      thresholdRed: 3,
    },
    {
      id: 'tremor',
      name: 'TREMOR',
      status: tremorStatus,
      score: scoreFromStatus(tremorStatus),
      detail: `${tremorValue} M4.5+ quake events in the latest cycle`,
      value: tremorValue,
      thresholdYellow: 1,
      thresholdRed: 2,
    },
    {
      id: 'chatter',
      name: 'CHATTER',
      status: chatterStatus,
      score: scoreFromStatus(chatterStatus),
      detail: `${chatterValue} ingested RSS headlines in active feed window`,
      value: chatterValue,
      thresholdYellow: 80,
      thresholdRed: 150,
    },
    {
      id: 'scanner',
      name: 'SCANNER',
      status: scannerStatus,
      score: scoreFromStatus(scannerStatus),
      detail: `${scannerValue} scanner feeds above anomaly threshold`,
      value: scannerValue,
      thresholdYellow: 1,
      thresholdRed: 3,
    },
  ];

  return output;
}
