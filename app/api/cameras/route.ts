import { NextRequest } from 'next/server';

import { cameraToSummaryItem, filterCameraCatalog, getCameraCatalog, parseCameraQuery } from '@/lib/cameras/catalog';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const summary = request.nextUrl.searchParams.get('summary') === 'true';
  const query = parseCameraQuery(request.nextUrl.searchParams);

  const catalog = await getCameraCatalog();
  const cameras = filterCameraCatalog(catalog, query);
  const items = cameras.map(cameraToSummaryItem);

  if (summary) {
    return Response.json(items, {
      headers: {
        'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=43200',
      },
    });
  }

  return Response.json(
    {
      timestamp: new Date().toISOString(),
      cameras: items,
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=43200',
      },
    },
  );
}
