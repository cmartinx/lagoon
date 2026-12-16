import type { Alert, DataSourceResult } from '@/lib/data-sources/types';
import { nowIso } from '@/lib/utils';

export function makePointFeature(
  id: string,
  lng: number,
  lat: number,
  properties: Record<string, unknown>,
): GeoJSON.Feature {
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Point',
      coordinates: [lng, lat],
    },
    properties,
  };
}

export function makePolygonFeature(
  id: string,
  coordinates: number[][][],
  properties: Record<string, unknown>,
): GeoJSON.Feature {
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates,
    },
    properties,
  };
}

export function emptyResult(source: string): DataSourceResult {
  return {
    source,
    timestamp: nowIso(),
    data: [],
    geoFeatures: {
      type: 'FeatureCollection',
      features: [],
    },
    alerts: [],
    metrics: [],
  };
}

export function disabledResult(source: string, message: string): DataSourceResult {
  return {
    ...emptyResult(source),
    alerts: [
      {
        id: `${source}-disabled`,
        source,
        severity: 'low',
        title: `${source} disabled`,
        description: message,
        timestamp: nowIso(),
      },
    ],
  };
}

export function makeAlert(params: {
  id: string;
  severity: Alert['severity'];
  title: string;
  description: string;
  source: string;
  timestamp?: string;
  location?: { lat: number; lng: number };
  metadata?: Record<string, unknown>;
}): Alert {
  return {
    timestamp: params.timestamp ?? nowIso(),
    ...params,
  };
}

export function ensureFeatureCollection(features: GeoJSON.Feature[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features,
  };
}
