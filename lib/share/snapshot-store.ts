import { nanoid } from 'nanoid';

import { kv } from '@vercel/kv';

export interface SnapshotEvent {
  type: string;
  title: string;
}

export interface SnapshotState {
  center: [number, number];
  zoom: number;
  activeLayers: string[];
  canaryStatus: string;
  canaryScore: number;
  timestamp: string;
  topEvents: SnapshotEvent[];
  description: string;
}

interface SnapshotRecord {
  id: string;
  state: SnapshotState;
  imageBase64: string;
  createdAt: number;
  expiresAt: number;
}

const SNAPSHOT_TTL_SECONDS = 30 * 24 * 60 * 60;
const SNAPSHOT_TTL_MS = SNAPSHOT_TTL_SECONDS * 1000;

const localStore = new Map<string, SnapshotRecord>();
// Without KV, snapshots live in server memory; cap them so the process cannot grow without bound.
const LOCAL_STORE_MAX = 50;

function isLocalFallbackMode() {
  return !process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN;
}

function localCleanup() {
  const now = Date.now();
  for (const [id, value] of localStore.entries()) {
    if (value.expiresAt <= now) {
      localStore.delete(id);
    }
  }
}

async function setSnapshotKV(id: string, state: SnapshotState, imageBase64: string, createdAt: number, expiresAt: number) {
  await Promise.all([
    kv.set(`snapshot:${id}:state`, JSON.stringify(state), { ex: SNAPSHOT_TTL_SECONDS }),
    kv.set(`snapshot:${id}:image`, imageBase64, { ex: SNAPSHOT_TTL_SECONDS }),
    kv.set(`snapshot:${id}:meta`, JSON.stringify({ createdAt, expiresAt }), { ex: SNAPSHOT_TTL_SECONDS }),
  ]);
}

async function getSnapshotKV(id: string): Promise<SnapshotRecord | null> {
  const [stateRaw, imageRaw, metaRaw] = await Promise.all([
    kv.get<string>(`snapshot:${id}:state`),
    kv.get<string>(`snapshot:${id}:image`),
    kv.get<string>(`snapshot:${id}:meta`),
  ]);

  if (!stateRaw || !imageRaw || !metaRaw) return null;

  const state = JSON.parse(stateRaw) as SnapshotState;
  const meta = JSON.parse(metaRaw) as { createdAt?: number; expiresAt?: number };
  return {
    id,
    state,
    imageBase64: imageRaw,
    createdAt: meta.createdAt ?? Date.now(),
    expiresAt: meta.expiresAt ?? Date.now() + SNAPSHOT_TTL_MS,
  };
}

export async function saveSnapshot(state: SnapshotState, imageBase64: string): Promise<{ id: string; expiresAt: number }> {
  const id = nanoid(10);
  const createdAt = Date.now();
  const expiresAt = createdAt + SNAPSHOT_TTL_MS;

  if (isLocalFallbackMode()) {
    localCleanup();
    // Map keeps insertion order, so the first keys are the oldest snapshots.
    while (localStore.size >= LOCAL_STORE_MAX) {
      const oldest = localStore.keys().next().value;
      if (oldest === undefined) break;
      localStore.delete(oldest);
    }
    localStore.set(id, { id, state, imageBase64, createdAt, expiresAt });
    return { id, expiresAt };
  }

  await setSnapshotKV(id, state, imageBase64, createdAt, expiresAt);
  return { id, expiresAt };
}

export async function getSnapshot(id: string): Promise<SnapshotRecord | null> {
  if (isLocalFallbackMode()) {
    localCleanup();
    const local = localStore.get(id) ?? null;
    return local && local.expiresAt > Date.now() ? local : null;
  }

  const snapshot = await getSnapshotKV(id);
  if (!snapshot) return null;
  if (snapshot.expiresAt <= Date.now()) return null;
  return snapshot;
}

export async function getSnapshotImageBuffer(id: string): Promise<Buffer | null> {
  const snapshot = await getSnapshot(id);
  if (!snapshot) return null;

  try {
    return Buffer.from(snapshot.imageBase64, 'base64');
  } catch {
    return null;
  }
}
