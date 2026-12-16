import { NextRequest } from 'next/server';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const src = request.nextUrl.searchParams.get('src');
  if (!src) {
    return Response.json({ error: 'Missing src' }, { status: 400 });
  }

  const next = new URL(`/api/cameras/image?url=${encodeURIComponent(src)}`, request.nextUrl.origin);
  return Response.redirect(next.toString(), 307);
}
