import { NextRequest } from 'next/server';

import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { getSnapshot, saveSnapshot, type SnapshotState } from '@/lib/share/snapshot-store';

export const runtime = 'nodejs';

interface SnapshotBody {
  state: SnapshotState;
  screenshot: string;
}

// A 2400x1260 PNG capture is normally 1-3 MB; base64 adds a third.
const MAX_SCREENSHOT_CHARS = 8 * 1024 * 1024;
const MAX_TEXT = 500;
const PNG_BASE64_PREFIX = 'iVBORw0KGgo';

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function finite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

// Rebuild the state from known fields so a malformed or oversized payload cannot be stored or crash the share page.
function sanitizeState(raw: unknown): SnapshotState | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;
  const center = Array.isArray(input.center) ? input.center : [];

  return {
    center: [finite(center[0]), finite(center[1])],
    zoom: finite(input.zoom),
    activeLayers: Array.isArray(input.activeLayers)
      ? input.activeLayers.slice(0, 100).map((layer) => text(layer, 80)).filter(Boolean)
      : [],
    canaryStatus: text(input.canaryStatus, 20) || 'unknown',
    canaryScore: finite(input.canaryScore),
    timestamp: text(input.timestamp, 40) || new Date().toISOString(),
    topEvents: Array.isArray(input.topEvents)
      ? input.topEvents.slice(0, 5).map((event) => {
          const item = (event ?? {}) as Record<string, unknown>;
          return { type: text(item.type, 40), title: text(item.title) };
        })
      : [],
    description: text(input.description),
  };
}

export async function POST(request: NextRequest) {
  let body: SnapshotBody;

  try {
    body = (await request.json()) as SnapshotBody;
  } catch {
    return Response.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  if (!body?.state || !body?.screenshot) {
    return Response.json({ error: 'state and screenshot are required' }, { status: 400 });
  }

  const state = sanitizeState(body.state);
  if (!state) {
    return Response.json({ error: 'Invalid state' }, { status: 400 });
  }

  if (typeof body.screenshot !== 'string' || !body.screenshot.startsWith(PNG_BASE64_PREFIX)) {
    return Response.json({ error: 'screenshot must be a base64 PNG' }, { status: 400 });
  }
  if (body.screenshot.length > MAX_SCREENSHOT_CHARS) {
    return Response.json({ error: 'screenshot is too large' }, { status: 413 });
  }

  const { id, expiresAt } = await saveSnapshot(state, body.screenshot);
  const origin = request.nextUrl.origin;

  return Response.json(
    {
      id,
      url: `${origin}/s/${id}`,
      expiresAt: new Date(expiresAt).toISOString(),
    },
  );
}

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id')?.trim();
  if (!id) {
    return Response.json({ error: 'id is required' }, { status: 400 });
  }

  const snapshot = await getSnapshot(id);
  if (!snapshot) {
    return Response.json({ error: 'Snapshot not found' }, { status: 404 });
  }

  return Response.json(snapshot.state, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('snapshot-state', 'public, s-maxage=60, stale-while-revalidate=120'),
    },
  });
}
