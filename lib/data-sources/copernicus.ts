import type { DataSource, DataSourceResult } from '@/lib/data-sources/types';
import { nowIso } from '@/lib/utils';

export const copernicusSource: DataSource = {
  id: 'satellite',
  name: 'Copernicus Sentinel',
  category: 'infrastructure',
  pollInterval: 60 * 60_000,
  status: 'stale',
  lastFetch: null,
  async fetch(): Promise<DataSourceResult> {
    const instanceId = process.env.COPERNICUS_INSTANCE_ID;

    const tileTemplate = instanceId
      ? `https://sh.dataspace.copernicus.eu/ogc/wmts/${instanceId}?SERVICE=WMTS&REQUEST=GetTile&LAYER=TRUE-COLOR&TILEMATRIXSET=PopularWebMercator256&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg&TIME=2025-01-01/2026-12-31&MAXCC=20`
      : 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/{date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg';

    return {
      source: 'Satellite Imagery',
      timestamp: nowIso(),
      data: {
        provider: instanceId ? 'Copernicus Data Space' : 'NASA GIBS fallback',
        tileTemplate,
        imageryDate: new Date().toISOString().slice(0, 10),
      },
      alerts: [],
      metrics: [
        {
          id: 'satellite-ready',
          label: 'Layer Ready',
          value: 1,
        },
      ],
    };
  },
};
