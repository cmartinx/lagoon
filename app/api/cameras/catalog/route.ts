import { NextRequest } from 'next/server';

import {
  cameraToSummaryItem,
  filterCameraCatalog,
  getCameraCatalogWithDiagnostics,
  parseCameraQuery,
  toCameraFeatureCollection,
} from '@/lib/cameras/catalog';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const summary = request.nextUrl.searchParams.get('summary') === 'true';
  const diagnosticsEnabled = request.nextUrl.searchParams.get('diagnostics') === 'true';
  const force = request.nextUrl.searchParams.get('force') === 'true';
  const query = parseCameraQuery(request.nextUrl.searchParams);

  const full = await getCameraCatalogWithDiagnostics(force);
  const catalog = full.cameras;
  const cameras = filterCameraCatalog(catalog, query);

  const meta = {
    sources: full.sourceCounts,
    total: full.cameras.length,
    filtered: cameras.length,
    errors: full.errors,
    fromCache: full.fromCache,
    fetchedAt: new Date(full.fetchedAt).toISOString(),
    cacheAgeMs: full.cacheAgeMs,
  };

  if (summary) {
    const featureCollection = toCameraFeatureCollection(cameras);
    if (!diagnosticsEnabled || !full) {
      return Response.json(
        {
          ...featureCollection,
          _meta: meta,
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=43200',
          },
        },
      );
    }

    return Response.json(
      {
        ...featureCollection,
        diagnostics: full.diagnostics,
        _meta: meta,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=43200',
        },
      },
    );
  }

  if (!diagnosticsEnabled || !full) {
    return Response.json(
      {
        timestamp: new Date().toISOString(),
        cameras: cameras.map(cameraToSummaryItem),
        _meta: meta,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=43200',
        },
      },
    );
  }

  return Response.json(
    {
      timestamp: new Date().toISOString(),
      cameras: cameras.map(cameraToSummaryItem),
      diagnostics: full.diagnostics,
      _meta: meta,
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=43200',
      },
    },
  );
}
