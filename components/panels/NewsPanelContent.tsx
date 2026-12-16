'use client';

import { useMemo } from 'react';

import { useDataSource } from '@/hooks/useDataSource';

interface NewsPanelContentProps {
  onOpenIntel: (data: {
    id: string;
    title: string;
    source: string;
    timestamp: string;
    description: string;
    layer?: string;
    facts?: Array<{ label: string; value: string }>;
    link?: string;
  }) => void;
}

interface GdeltArticle {
  id?: string;
  title?: string;
  url?: string;
  source?: string;
  country?: string;
  imageUrl?: string;
  timestamp?: string;
  tone?: number;
}

interface RssItem {
  title: string;
  source: string;
  link?: string;
  pubDate?: string;
}

interface NewsRow {
  id: string;
  title: string;
  source: string;
  country?: string;
  imageUrl?: string;
  tone?: number | null;
  link?: string;
  timestamp: number;
}

export function NewsPanelContent({ onOpenIntel }: NewsPanelContentProps) {
  const gdelt = useDataSource<GdeltArticle[]>('gdelt', 3 * 60_000);
  const rss = useDataSource<RssItem[]>('rss-feeds', 3 * 60_000);

  const rows = useMemo<NewsRow[]>(() => {
    const left: NewsRow[] = (gdelt.data ?? []).map((item, index) => ({
      id: item.id ?? `gdelt-${index}-${item.title ?? 'untitled'}`,
      title: item.title ?? 'Untitled',
      source: item.source ?? 'GDELT',
      country: item.country ?? '',
      imageUrl: item.imageUrl,
      tone: typeof item.tone === 'number' ? item.tone : null,
      link: item.url,
      timestamp: Date.parse(item.timestamp ?? '') || Date.now(),
    }));

    const right: NewsRow[] = (rss.data ?? []).map((item, index) => ({
      id: `rss-${index}-${item.title}`,
      title: item.title,
      source: item.source,
      link: item.link,
      timestamp: Date.parse(item.pubDate ?? '') || Date.now(),
    }));

    return [...left, ...right].sort((a, b) => b.timestamp - a.timestamp).slice(0, 80);
  }, [gdelt.data, rss.data]);

  return (
    <div className="space-y-1 p-3">
      {rows.map((item) => (
        <button
          key={item.id}
          type="button"
          className="w-full border border-white/10 bg-black/20 px-2 py-2 text-left hover:border-emerald-500/30"
          onClick={() =>
            onOpenIntel({
              id: item.id,
              title: item.title,
              source: item.source,
              timestamp: new Date(item.timestamp).toISOString(),
              description: '',
              layer: 'news',
              link: item.link,
            })
          }
        >
          <div className="flex items-start gap-2">
            {item.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={item.imageUrl}
                alt=""
                className="h-9 w-14 flex-none border border-white/10 object-cover"
                loading="lazy"
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 text-[11px] text-emerald-200">{item.title}</div>
              <div className="data-font mt-1 flex items-center gap-2 text-[9px] tracking-[0.02em] text-emerald-500/50">
                {typeof item.tone === 'number' ? (
                  <span
                    className={
                      item.tone <= -2 ? 'text-red-400' : item.tone >= 2 ? 'text-green-400' : 'text-zinc-400'
                    }
                  >
                    ●
                  </span>
                ) : null}
                <span>{item.source}</span>
                {item.country ? <span>{item.country}</span> : null}
                <span>{formatRelative(item.timestamp)}</span>
              </div>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}

function formatRelative(timestamp: number) {
  const delta = Date.now() - timestamp;
  if (!Number.isFinite(delta) || delta < 60_000) return 'now';
  const minutes = Math.round(delta / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  return `${days}d`;
}
