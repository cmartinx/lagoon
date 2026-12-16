import { NextRequest, NextResponse } from 'next/server';

import { cameraToSummaryItem, getCameraCatalog } from '@/lib/cameras/catalog';

export const runtime = 'nodejs';

function normalizeCameraId(id: string): string {
  return id.startsWith('cam-') ? id.slice(4) : id;
}

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Missing camera id' }, { status: 400 });
  }

  const normalizedId = normalizeCameraId(id);

  const catalog = await getCameraCatalog();
  const camera = catalog.find((item) => item.id === normalizedId);

  if (!camera) {
    return NextResponse.json({ error: 'Snapshot unavailable' }, { status: 404 });
  }

  const summary = cameraToSummaryItem(camera);
  const snapshotUrl = typeof summary.imageUrl === 'string' ? summary.imageUrl : '';

  if (!snapshotUrl) {
    return NextResponse.json({ error: 'Snapshot unavailable' }, { status: 404 });
  }

  try {
    const response = await fetch(snapshotUrl, {
      signal: AbortSignal.timeout(5000),
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'User-Agent': 'Lagoon/1.0 (Camera Frame Proxy)',
      },
    });
    if (!response.ok) {
      return NextResponse.json({ error: 'Failed to load camera frame' }, { status: 502 });
    }

    // Camera URLs come from third-party catalogs, so never relay anything that is not an image.
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return NextResponse.json({ error: 'Unexpected upstream content type' }, { status: 502 });
    }
    const data = await response.arrayBuffer();

    return new NextResponse(data, {
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Frame proxy failed' }, { status: 502 });
  }
}
