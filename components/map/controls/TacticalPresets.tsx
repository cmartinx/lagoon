'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { LayerToggleKey } from '@/components/map/layers/types';
import { cn } from '@/lib/utils';

interface TacticalPreset {
  id: string;
  name: string;
  createdAt: number;
  view: {
    lat: number;
    lng: number;
    zoom: number;
  };
  activeLayers: LayerToggleKey[];
}

interface TacticalPresetsProps {
  currentView: {
    lat: number;
    lng: number;
    zoom: number;
  };
  activeLayers: LayerToggleKey[];
  onApplyPreset: (preset: TacticalPreset) => void;
}

const PRESET_STORAGE_KEY = 'lagoon-tactical-presets-v1';

// Ready-made views: a place plus the layers that make sense there.
const BUILT_IN_VIEWS: TacticalPreset[] = [
  { id: 'builtin-global-trade', name: 'Global trade', createdAt: 0, view: { lat: 15, lng: 62, zoom: 1.9 }, activeLayers: ['trade-routes', 'conflicts'] },
  { id: 'builtin-red-sea', name: 'Red Sea shipping', createdAt: 0, view: { lat: 18.5, lng: 40, zoom: 4.3 }, activeLayers: ['trade-routes', 'conflicts', 'gdelt-conflict', 'maritime'] },
  { id: 'builtin-hormuz', name: 'Strait of Hormuz', createdAt: 0, view: { lat: 26.2, lng: 55.6, zoom: 5.6 }, activeLayers: ['trade-routes', 'conflicts', 'gdelt-conflict', 'maritime'] },
  { id: 'builtin-malacca', name: 'Malacca and Singapore', createdAt: 0, view: { lat: 3, lng: 101.4, zoom: 5.2 }, activeLayers: ['trade-routes', 'maritime', 'conflicts'] },
  { id: 'builtin-taiwan', name: 'Taiwan Strait', createdAt: 0, view: { lat: 24.2, lng: 120.2, zoom: 5.8 }, activeLayers: ['trade-routes', 'conflicts', 'gdelt-conflict', 'maritime', 'flights'] },
  { id: 'builtin-black-sea', name: 'Black Sea', createdAt: 0, view: { lat: 44, lng: 34, zoom: 4.8 }, activeLayers: ['trade-routes', 'conflicts', 'gdelt-conflict', 'maritime'] },
  { id: 'builtin-panama', name: 'Panama Canal', createdAt: 0, view: { lat: 9.1, lng: -79.7, zoom: 6.4 }, activeLayers: ['trade-routes', 'maritime'] },
];

const HOTKEY_LIMIT = 9;

function makePresetName() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `Preset ${hh}:${mm}`;
}

function readPresets(): TacticalPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESET_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TacticalPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && Array.isArray(item.activeLayers)).slice(0, 12);
  } catch {
    return [];
  }
}

function writePresets(presets: TacticalPreset[]) {
  window.localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(presets.slice(0, 12)));
}

export function TacticalPresets({ currentView, activeLayers, onApplyPreset }: TacticalPresetsProps) {
  const [open, setOpen] = useState(false);
  const [presets, setPresets] = useState<TacticalPreset[]>([]);
  const [naming, setNaming] = useState(false);
  const [draftName, setDraftName] = useState('');
  const applyRef = useRef(onApplyPreset);

  useEffect(() => {
    applyRef.current = onApplyPreset;
  }, [onApplyPreset]);

  useEffect(() => {
    setPresets(readPresets());
  }, []);

  const savedViews = useMemo(() => [...presets].sort((a, b) => b.createdAt - a.createdAt), [presets]);
  // Your own views come first so they take the low-numbered hotkeys.
  const allViews = useMemo(() => [...savedViews, ...BUILT_IN_VIEWS], [savedViews]);
  const allViewsRef = useRef(allViews);

  useEffect(() => {
    allViewsRef.current = allViews;
  }, [allViews]);

  // Alt/Option + 1-9 jumps straight to a view. event.code is used because Option changes the typed character on a Mac.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.altKey || event.metaKey || event.ctrlKey) return;
      const match = /^Digit([1-9])$/.exec(event.code);
      if (!match) return;
      const view = allViewsRef.current[Number(match[1]) - 1];
      if (!view) return;
      event.preventDefault();
      applyRef.current(view);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const saveCurrentView = () => {
    const name = draftName.trim() || makePresetName();
    setPresets((current) => {
      const next: TacticalPreset[] = [
        {
          id: `${Date.now()}-${Math.round(Math.random() * 10_000)}`,
          name: name.slice(0, 40),
          createdAt: Date.now(),
          view: currentView,
          activeLayers,
        },
        ...current,
      ].slice(0, 12);
      writePresets(next);
      return next;
    });
    setDraftName('');
    setNaming(false);
  };

  const removePreset = (id: string) => {
    setPresets((current) => {
      const next = current.filter((preset) => preset.id !== id);
      writePresets(next);
      return next;
    });
  };

  const renderView = (preset: TacticalPreset, index: number, removable: boolean) => (
    <div key={preset.id} className="tactical-presets-item">
      <button
        type="button"
        className="tactical-presets-apply"
        onClick={() => {
          onApplyPreset(preset);
          setOpen(false);
        }}
        title={`${preset.view.lat.toFixed(2)}, ${preset.view.lng.toFixed(2)} · Z${preset.view.zoom.toFixed(1)}`}
      >
        <span className="tactical-presets-name">{preset.name}</span>
        <span className="tactical-presets-meta">
          {preset.activeLayers.length} layers · Z{preset.view.zoom.toFixed(1)}
          {index < HOTKEY_LIMIT ? ` · ⌥${index + 1}` : ''}
        </span>
      </button>
      {removable ? (
        <button
          type="button"
          className="tactical-presets-delete"
          onClick={() => removePreset(preset.id)}
          aria-label={`Delete ${preset.name}`}
          title="Delete view"
        >
          ×
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="tactical-presets tactical-frame tactical-frame-sm">
      <button
        type="button"
        className={cn('tactical-presets-trigger', open && 'is-open')}
        onClick={() => setOpen((current) => !current)}
      >
        VIEWS
      </button>

      {open ? (
        <div className="tactical-presets-menu">
          {naming ? (
            <form
              className="tactical-presets-form"
              onSubmit={(event) => {
                event.preventDefault();
                saveCurrentView();
              }}
            >
              <input
                autoFocus
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === 'Escape') setNaming(false);
                }}
                placeholder="Name this view"
                maxLength={40}
                aria-label="View name"
              />
              <button type="submit">SAVE</button>
            </form>
          ) : (
            <button type="button" className="tactical-presets-save" onClick={() => setNaming(true)}>
              SAVE THIS VIEW
            </button>
          )}

          <div className="tactical-presets-list">
            {savedViews.length > 0 ? <div className="tactical-presets-heading">Yours</div> : null}
            {savedViews.map((preset, index) => renderView(preset, index, true))}
            <div className="tactical-presets-heading">Built in</div>
            {BUILT_IN_VIEWS.map((preset, index) => renderView(preset, savedViews.length + index, false))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
