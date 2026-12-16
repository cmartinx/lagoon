'use client';

import { useEffect, useRef, useState } from 'react';

import { useAlerts } from '@/hooks/useAlerts';
import { cn } from '@/lib/utils';

interface FeedItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  createdAt: number;
}

interface KillFeedProps {
  hasAudio?: boolean;
}

function normalizeSeverity(severity: string): FeedItem['severity'] {
  if (severity === 'critical') return 'critical';
  if (severity === 'high' || severity === 'medium') return 'warning';
  return 'info';
}

function formatMessage(alert: {
  title: string;
  description: string;
  timestamp: string;
}): string {
  const ageMinutes = Math.max(0, Math.floor((Date.now() - Date.parse(alert.timestamp)) / 60_000));
  return `${alert.title} — ${alert.description} — ${ageMinutes}m ago`;
}

export function KillFeed({ hasAudio = false }: KillFeedProps) {
  const { alerts } = useAlerts(10_000);
  const [items, setItems] = useState<FeedItem[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const dismissalTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const incoming = alerts.slice(0, 6).filter((alert) => !seenRef.current.has(alert.id));
    if (!incoming.length) return;

    incoming.forEach((alert) => seenRef.current.add(alert.id));

    setItems((current) => {
      const nextIncoming = incoming.map((alert) => ({
        id: alert.id,
        severity: normalizeSeverity(alert.severity),
        message: formatMessage(alert),
        createdAt: Date.now(),
      }));
      const next = [...nextIncoming, ...current].slice(0, 3);

      for (const item of nextIncoming) {
        if (dismissalTimersRef.current.has(item.id)) continue;
        const timerId = window.setTimeout(() => {
          setItems((latest) => latest.filter((entry) => entry.id !== item.id));
          dismissalTimersRef.current.delete(item.id);
        }, 10_000);
        dismissalTimersRef.current.set(item.id, timerId);
      }

      for (const existing of [...dismissalTimersRef.current.keys()]) {
        if (next.some((item) => item.id === existing)) continue;
        const timerId = dismissalTimersRef.current.get(existing);
        if (timerId) window.clearTimeout(timerId);
        dismissalTimersRef.current.delete(existing);
      }

      return next;
    });
  }, [alerts]);

  useEffect(() => {
    return () => {
      for (const timerId of dismissalTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      dismissalTimersRef.current.clear();
    };
  }, []);

  return (
    <div className={cn('kill-feed', !hasAudio && 'no-audio')}>
      {items.map((item) => (
        <div key={item.id} className={`kill-feed-item ${item.severity}`}>
          <span className="kill-feed-dot">●</span> {item.message}
        </div>
      ))}
    </div>
  );
}
