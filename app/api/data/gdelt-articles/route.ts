import { NextResponse } from 'next/server';

import { fetchGdeltArticles } from '@/lib/data/gdelt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const articles = await fetchGdeltArticles();

  return NextResponse.json(
    {
      timestamp: new Date().toISOString(),
      articles,
      count: articles.length,
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    },
  );
}
