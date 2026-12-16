'use client';

import { useMemo } from 'react';

import { useAlerts } from '@/hooks/useAlerts';
import { useDataSource } from '@/hooks/useDataSource';
import { cn } from '@/lib/utils';

interface AlertTickerProps {
  hidden?: boolean;
  paused?: boolean;
}

type TickerSeverity = 'critical' | 'warning' | 'advisory';

interface TickerItem {
  id: string;
  severity: TickerSeverity;
  text: string;
}

interface GdeltArticle {
  id?: string;
  title?: string;
  source?: string;
  tone?: number;
}

function toTickerSeverity(severity: string): TickerSeverity {
  if (severity === 'critical') return 'critical';
  if (severity === 'high') return 'warning';
  return 'advisory';
}

function formatAlert(alert: { id: string; severity: string; title: string; source: string }): TickerItem {
  return {
    id: alert.id,
    severity: toTickerSeverity(alert.severity),
    text: `${alert.title} (${alert.source})`,
  };
}

export function AlertTicker({ hidden = false, paused = false }: AlertTickerProps) {
  const { alerts } = useAlerts(12_000);
  const gdelt = useDataSource<GdeltArticle[]>('gdelt', 5 * 60_000);

  const items = useMemo<TickerItem[]>(() => {
    const alertItems = alerts.slice(0, 12).map(formatAlert);
    const articleItems = (gdelt.data ?? []).slice(0, 8).map((article, index) => {
      const tone = typeof article.tone === 'number' ? article.tone : 0;
      const severity: TickerSeverity = tone <= -2 ? 'critical' : tone >= 2 ? 'advisory' : 'warning';
      return {
        id: article.id ?? `gdelt-${index}`,
        severity,
        text: `📰 ${article.title ?? 'Breaking update'} (${article.source ?? 'GDELT'})`,
      };
    });

    const merged = [...alertItems, ...articleItems];
    if (!merged.length) {
      return [{ id: 'nominal', severity: 'advisory', text: 'No critical alerts in current cycle' }];
    }

    return merged;
  }, [alerts, gdelt.data]);

  if (hidden) return null;

  return (
    <footer className="news-ticker tactical-frame tactical-frame-sm">
      <span className="ticker-label">INTEL FEED</span>
      <div className="ticker-content">
        <div className={cn('ticker-scroll intel-ticker', paused && 'paused')}>
          {items.map((item, index) => (
            <span key={`${item.id}-${index}`} className="ticker-item">
              <span className={cn('ticker-dot', `ticker-dot-${item.severity}`)} aria-hidden>
                ●
              </span>
              <span className="ticker-item-text">{item.text}</span>
              <span className="ticker-separator">•</span>
            </span>
          ))}
          {items.map((item, index) => (
            <span key={`${item.id}-${index}-dupe`} className="ticker-item" aria-hidden>
              <span className={cn('ticker-dot', `ticker-dot-${item.severity}`)} aria-hidden>
                ●
              </span>
              <span className="ticker-item-text">{item.text}</span>
              <span className="ticker-separator">•</span>
            </span>
          ))}
        </div>
      </div>
    </footer>
  );
}
