'use client';

import { useEffect, useMemo, useState } from 'react';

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

  useEffect(() => {
    setPresets(readPresets());
  }, []);

  const saveCurrentPreset = () => {
    const suggested = makePresetName();
    const name = window.prompt('Preset name', suggested)?.trim();
    if (!name) return;

    setPresets((current) => {
      const next: TacticalPreset[] = [
        {
          id: `${Date.now()}-${Math.round(Math.random() * 10_000)}`,
          name,
          createdAt: Date.now(),
          view: currentView,
          activeLayers,
        },
        ...current,
      ].slice(0, 12);
      writePresets(next);
      return next;
    });
  };

  const removePreset = (id: string) => {
    setPresets((current) => {
      const next = current.filter((preset) => preset.id !== id);
      writePresets(next);
      return next;
    });
  };

  const sortedPresets = useMemo(
    () => [...presets].sort((a, b) => b.createdAt - a.createdAt),
    [presets],
  );

  return (
    <div className="tactical-presets tactical-frame tactical-frame-sm">
      <button
        type="button"
        className={cn('tactical-presets-trigger', open && 'is-open')}
        onClick={() => setOpen((current) => !current)}
      >
        PRESETS
      </button>

      {open ? (
        <div className="tactical-presets-menu">
          <button type="button" className="tactical-presets-save" onClick={saveCurrentPreset}>
            SAVE CURRENT
          </button>

          {sortedPresets.length === 0 ? (
            <div className="tactical-presets-empty">No saved presets</div>
          ) : (
            <div className="tactical-presets-list">
              {sortedPresets.map((preset) => (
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
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tactical-presets-delete"
                    onClick={() => removePreset(preset.id)}
                    aria-label={`Delete ${preset.name}`}
                    title="Delete preset"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
