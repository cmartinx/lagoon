'use client';

import { useEffect, useState } from 'react';

import { useSearch } from '@/hooks/useSearch';

interface SearchPanelContentProps {
  onFlyTo?: (view: { lat: number; lng: number; zoom: number }) => void;
  onClose?: () => void;
}

interface RegionPreset {
  label: string;
  center: [number, number];
  zoom: number;
}

const REGION_PRESETS: RegionPreset[] = [
  { label: 'Global', center: [10, 22], zoom: 1.55 },
  { label: 'Middle East', center: [45, 31], zoom: 3.6 },
  { label: 'Ukraine / Black Sea', center: [31.5, 46.2], zoom: 4.4 },
  { label: 'South China Sea', center: [113.8, 13.4], zoom: 4.1 },
  { label: 'Taiwan Strait', center: [120.2, 24.2], zoom: 6.1 },
  { label: 'Korean Peninsula', center: [127.8, 38.2], zoom: 5.4 },
  { label: 'Baltic States', center: [24.7, 57.3], zoom: 5.5 },
  { label: 'Horn of Africa', center: [45.4, 10.4], zoom: 4.7 },
  { label: 'Arctic', center: [25, 74], zoom: 2.8 },
  { label: 'Venezuela', center: [-66.8, 7.2], zoom: 5.1 },
];

const RECENT_SEARCHES_KEY = 'lagoon-recent-searches';

export function SearchPanelContent({ onFlyTo, onClose }: SearchPanelContentProps) {
  const [query, setQuery] = useState('');
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const { results, loading, search } = useSearch();

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
      const parsed = raw ? (JSON.parse(raw) as string[]) : [];
      setRecentSearches(parsed.slice(0, 8));
    } catch {
      setRecentSearches([]);
    }
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => {
      void search(query);
    }, 200);

    return () => clearTimeout(timeout);
  }, [query, search]);

  return (
    <div className="p-3">
      <input
        autoFocus
        value={query}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          if (!next.trim()) return;

          setRecentSearches((current) => {
            const merged = [next.trim(), ...current.filter((item) => item !== next.trim())].slice(0, 8);
            window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(merged));
            return merged;
          });
        }}
        placeholder="Search entities, markets, events, advisories"
        className="data-font mb-3 w-full border border-white/15 bg-black/25 px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-emerald-500/40"
      />

      {!query.trim() ? (
        <div className="mb-3 space-y-3">
          <div>
            <div className="data-font mb-2 text-[10px] uppercase tracking-[0.2em] text-emerald-700">REGION PRESETS</div>
            <div className="flex flex-wrap gap-1.5">
              {REGION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    onFlyTo?.({ lat: preset.center[1], lng: preset.center[0], zoom: preset.zoom });
                    onClose?.();
                  }}
                  className="data-font rounded-sm border border-emerald-900/30 px-2.5 py-1 text-[11px] text-emerald-400 transition-colors duration-150 hover:border-emerald-700/40 hover:bg-emerald-900/20"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          {recentSearches.length ? (
            <div>
              <div className="data-font mb-2 text-[10px] uppercase tracking-[0.2em] text-emerald-700">RECENT</div>
              <div className="flex flex-wrap gap-1.5">
                {recentSearches.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setQuery(item)}
                    className="data-font rounded-sm border border-white/15 px-2.5 py-1 text-[11px] text-text-secondary transition-colors duration-150 hover:border-emerald-500/30 hover:text-emerald-300"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="max-h-[calc(100vh-180px)] overflow-y-auto">
        {loading ? <div className="text-xs text-text-secondary">Searching...</div> : null}
        {!loading && !results.length ? (
          <div className="text-xs text-text-secondary">No results in current cache window.</div>
        ) : null}

        <div className="space-y-1">
          {results.map((item) => (
            <a
              key={item.id}
              href={item.link}
              target={item.link ? '_blank' : undefined}
              rel={item.link ? 'noreferrer' : undefined}
              className="block border border-white/10 bg-black/20 px-2 py-1.5 text-xs hover:border-emerald-500/40"
            >
              <div className="line-clamp-2 text-text-primary">{item.title}</div>
              <div className="data-font text-[10px] uppercase tracking-wider text-text-muted">
                {item.sourceName}
                {item.subtitle ? ` | ${item.subtitle}` : ''}
              </div>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
