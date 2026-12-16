import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import {
  disabledResult,
  emptyResult,
  ensureFeatureCollection,
  makeAlert,
  makePointFeature,
} from '@/lib/data-sources/helpers';
import { fetchText, nowIso, parseCsv, toNumber } from '@/lib/utils';

export const nasaFirmsSource: DataSource = {
  id: 'nasa-firms',
  name: 'NASA FIRMS',
  category: 'natural',
  pollInterval: 30 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const key = process.env.FIRMS_MAP_KEY;
    if (!key) {
      return disabledResult('NASA FIRMS', 'Set FIRMS_MAP_KEY to enable fire hotspot data.');
    }

    const csv = await fetchText(
      `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_SNPP_NRT/world/1`,
      undefined,
      20_000,
    );

    const rows = parseCsv(csv);
    if (!rows.length) {
      return emptyResult('NASA FIRMS');
    }

    const filtered = rows.filter((row) => {
      const rawConfidence = row.confidence?.toLowerCase() ?? '';
      if (rawConfidence === 'h') return true;
      return toNumber(row.confidence, 0) >= 80;
    });

    const features = filtered
      .slice(0, 3000)
      .map((row, idx) => {
        const lat = toNumber(row.latitude, Number.NaN);
        const lng = toNumber(row.longitude, Number.NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return null;
        }

        const frp = toNumber(row.frp, 0);
        return makePointFeature(`firms-${idx}`, lng, lat, {
          layerId: 'fires',
          sourceId: 'nasa-firms',
          brightness: toNumber(row.brightness, 0),
          frp,
          confidence: row.confidence,
          date: row.acq_date,
          time: row.acq_time,
          satellite: row.satellite,
          daynight: row.daynight,
          intensity: Math.min(1, frp / 100),
        });
      })
      .filter((feature): feature is GeoJSON.Feature => Boolean(feature));

    const highFrpCount = features.filter((feature) => toNumber(feature.properties?.frp, 0) >= 50).length;

    const alerts = highFrpCount
      ? [
          makeAlert({
            id: 'firms-high-frp',
            severity: highFrpCount > 100 ? 'high' : 'medium',
            title: 'High-intensity fire activity',
            description: `${highFrpCount} hotspots exceed FRP 50 in the last 24h.`,
            source: 'NASA FIRMS',
          }),
        ]
      : [];

    return {
      source: 'NASA FIRMS',
      timestamp: nowIso(),
      data: filtered,
      geoFeatures: ensureFeatureCollection(features),
      alerts,
      metrics: [
        {
          id: 'firms-count',
          label: 'Active Fires',
          value: features.length,
        },
        {
          id: 'firms-high-frp-count',
          label: 'High FRP',
          value: highFrpCount,
        },
      ],
    };
  },
};
