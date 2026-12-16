import type { LayerToggleKey } from '@/components/map/layers/types';

export interface LayerPreferences {
  activeLayers: LayerToggleKey[];
  activeCategories: string[];
  canaryExpanded: boolean;
  lastZoom: number;
  lastCenter: [number, number];
  lastVisit: number;
}

const STORAGE_KEY = 'lagoon-layer-prefs';

export function savePreferences(prefs: LayerPreferences) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures (private mode, blocked storage, quota exceeded).
  }
}

export function loadPreferences(): LayerPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return null;
    return JSON.parse(stored) as LayerPreferences;
  } catch {
    return null;
  }
}

export function shouldSkipGlobeIntro(lastVisit?: number | null) {
  if (!lastVisit) return false;
  return Date.now() - lastVisit < 24 * 60 * 60_000;
}
