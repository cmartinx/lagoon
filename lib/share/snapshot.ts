'use client';

import html2canvas from 'html2canvas';

import type { Alert } from '@/lib/data-sources/types';
import type { SnapshotState } from '@/lib/share/snapshot-store';

interface SnapshotCaptureInput {
  mapCenter: [number, number];
  mapZoom: number;
  activeLayers: string[];
  canaryStatus: string;
  canaryScore: number;
  alerts: Alert[];
  viewportId?: string;
}

function topEvents(alerts: Alert[]): SnapshotState['topEvents'] {
  return alerts.slice(0, 3).map((alert) => ({
    type: alert.severity.toUpperCase(),
    title: alert.title,
  }));
}

function generateDescription(canaryStatus: string, canaryScore: number, alerts: Alert[]): string {
  const highlights = alerts.slice(0, 2).map((alert) => alert.title);
  const prefix = `LAGOON snapshot — Canary ${canaryStatus.toUpperCase()} (${canaryScore}/27)`;
  if (!highlights.length) return `${prefix} — no active critical alerts.`;
  return `${prefix} — ${highlights.join(' • ')}`;
}

async function captureViewport(viewportId: string): Promise<string> {
  const root = document.getElementById(viewportId);
  if (!root) {
    throw new Error(`Cannot capture snapshot; '${viewportId}' was not found`);
  }

  const canvas = await html2canvas(root, {
    width: 1200,
    height: 630,
    scale: 2,
    backgroundColor: '#0a0a0a',
    useCORS: true,
    logging: false,
  });

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.font = '14px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(52, 211, 153, 0.6)';
    ctx.fillText(`LAGOON — ${new Date().toISOString()}`, 16, canvas.height - 20);
  }

  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}

export async function captureAndCreateSnapshot(input: SnapshotCaptureInput): Promise<{ id: string; url: string }> {
  const viewportId = input.viewportId ?? 'lagoon-root';
  const screenshot = await captureViewport(viewportId);

  const state: SnapshotState = {
    center: input.mapCenter,
    zoom: input.mapZoom,
    activeLayers: input.activeLayers,
    canaryStatus: input.canaryStatus,
    canaryScore: input.canaryScore,
    timestamp: new Date().toISOString(),
    topEvents: topEvents(input.alerts),
    description: generateDescription(input.canaryStatus, input.canaryScore, input.alerts),
  };

  const response = await fetch('/api/snapshot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ state, screenshot }),
  });

  if (!response.ok) {
    throw new Error(`Snapshot creation failed (${response.status})`);
  }

  return (await response.json()) as { id: string; url: string };
}
