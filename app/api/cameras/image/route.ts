import { NextRequest } from 'next/server';

export const runtime = 'nodejs';

const ALLOWED_HOSTS = [
  'cwwp2.dot.ca.gov',
  'images.wsdot.wa.gov',
  'its.txdot.gov',
  'fl511.com',
  '511ny.org',
  '511pa.com',
  'publicapi.ohgo.com',
  '511virginia.org',
  'cotrip.org',
  '511mn.org',
  '511ga.org',
  'data.wsdot.wa.gov',
  'az511.com',
  '511wi.gov',
  'tfl.gov.uk',
  'api.tfl.gov.uk',
  'images.data.gov.sg',
  'ws.mapserver.transports.gouv.qc.ca',
  '511on.ca',
  '511.alberta.ca',
  'travelmidwest.com',
  'www.travelmidwest.com',
  'mdotjboss.state.mi.us',
  'udottraffic.utah.gov',
  'wsdot.wa.gov',
  'wsdot.com',
];

// TfL JamCams are served from a shared S3 endpoint. Allow only that bucket path, not every bucket in the region.
const ALLOWED_PATH_PREFIXES: Record<string, string> = {
  's3-eu-west-1.amazonaws.com': '/jamcams.tfl.gov.uk/',
};

const MAX_REDIRECTS = 3;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function isAllowed(url: URL): boolean {
  if (!['http:', 'https:'].includes(url.protocol)) return false;
  const prefix = ALLOWED_PATH_PREFIXES[url.hostname];
  if (prefix) return url.pathname.startsWith(prefix);
  return ALLOWED_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

// Follow redirects by hand so an allowed host cannot bounce the proxy to an internal or unlisted address.
async function fetchAllowed(start: URL): Promise<Response | null> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current.toString(), {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'User-Agent': 'Lagoon/1.0 (Camera Proxy)',
      },
    });
    if (response.status < 300 || response.status >= 400) return response;

    const location = response.headers.get('location');
    if (!location) return response;
    const next = new URL(location, current);
    if (!isAllowed(next)) return null;
    current = next;
  }
  return null;
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get('url');
  if (!rawUrl) {
    return Response.json({ error: 'Missing url' }, { status: 400 });
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return Response.json({ error: 'Invalid url' }, { status: 400 });
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    return Response.json({ error: 'Unsupported protocol' }, { status: 400 });
  }

  if (!isAllowed(url)) {
    return Response.json({ error: 'Domain not whitelisted' }, { status: 403 });
  }

  try {
    const upstream = await fetchAllowed(url);
    if (!upstream) {
      return Response.json({ error: 'Redirect target not whitelisted' }, { status: 502 });
    }
    if (!upstream.ok) {
      console.error('[LAGOON] cameras-image: fetch failed —', `Upstream ${upstream.status} ${upstream.statusText}`);
      return Response.json({ error: 'Failed to fetch image' }, { status: 502 });
    }

    const upstreamContentType = upstream.headers.get('content-type') ?? '';
    if (!upstreamContentType.toLowerCase().startsWith('image/')) {
      console.error('[LAGOON] cameras-image: fetch failed —', `Unexpected content-type '${upstreamContentType}'`);
      return Response.json({ error: 'Unexpected upstream content type' }, { status: 502 });
    }

    const buffer = await upstream.arrayBuffer();
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      return Response.json({ error: 'Image too large' }, { status: 502 });
    }

    return new Response(buffer, {
      headers: {
        'Content-Type': upstreamContentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown fetch error';
    console.error('[LAGOON] cameras-image: fetch failed —', message);
    return Response.json({ error: 'Image proxy failed' }, { status: 502 });
  }
}
