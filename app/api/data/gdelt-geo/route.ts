import { NextResponse } from 'next/server';

import { fetchMergedGdeltGeoFeeds } from '@/lib/data/gdelt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const { geo, meta } = await fetchMergedGdeltGeoFeeds();

  return NextResponse.json(
    {
      ...geo,
      _meta: meta,
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
      },
    },
  );
}
