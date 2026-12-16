export type SourceCategory =
  | 'conflict'
  | 'natural'
  | 'economic'
  | 'cyber'
  | 'transport'
  | 'news'
  | 'infrastructure'
  | 'space'
  | 'health';

export type SourceStatus = 'fresh' | 'stale' | 'error' | 'disabled';

export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface Alert {
  id: string;
  severity: AlertSeverity;
  title: string;
  description: string;
  source: string;
  timestamp: string;
  location?: {
    lat: number;
    lng: number;
  };
  metadata?: Record<string, unknown>;
}

export interface Metric {
  id: string;
  label: string;
  value: number | string;
  unit?: string;
  change?: number;
  timestamp?: string;
}

export interface DataSourceResult<T = unknown> {
  data: T;
  timestamp: string;
  source: string;
  geoFeatures?: GeoJSON.FeatureCollection;
  alerts?: Alert[];
  metrics?: Metric[];
}

export interface DataSource {
  id: string;
  name: string;
  category: SourceCategory;
  pollInterval: number;
  status: SourceStatus;
  lastFetch: string | null;
  fetch: () => Promise<DataSourceResult>;
}

export interface SourceHealth {
  id: string;
  name: string;
  category: SourceCategory;
  status: SourceStatus;
  pollInterval: number;
  lastFetch: string | null;
  lastError?: string;
  nextPollAt?: string;
}

export interface CachedSourceState {
  result: DataSourceResult | null;
  expiresAt: number;
  fetchedAt: number;
  status: SourceStatus;
  error?: string;
}
