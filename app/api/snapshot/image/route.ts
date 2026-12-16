import { NextRequest } from 'next/server';

import { getSnapshotImageBuffer } from '@/lib/share/snapshot-store';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id')?.trim();
  if (!id) {
    return Response.json({ error: 'id is required' }, { status: 400 });
  }

  const buffer = await getSnapshotImageBuffer(id);
  if (!buffer) {
    return Response.redirect(new URL('/opengraph-image', request.url));
  }

  return new Response(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
