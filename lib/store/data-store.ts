import { create } from 'zustand';

import type { Alert, DataSourceResult, SourceHealth } from '@/lib/data-sources/types';

export interface CanarySignalState {
  id: string;
  name: string;
  status: 'nominal' | 'elevated' | 'critical';
  detail: string;
  value: number;
}

export interface CanaryCompositeState {
  score: number;
  status: 'green' | 'yellow' | 'orange' | 'red';
  summary: string;
}

export interface RadarState {
  host: string;
  frames: Array<{ time: number; path: string }>;
  generated?: number;
}

export interface SourceRuntimeState {
  status: 'healthy' | 'degraded' | 'down';
  lastUpdated: number;
  error?: string;
}

interface DataStoreState {
  alerts: Alert[];
  alertsLastUpdated: number;
  setAlerts: (alerts: Alert[]) => void;

  canaryComposite: CanaryCompositeState;
  canarySignals: CanarySignalState[];
  canaryHistory: Array<{ timestamp: string; score: number; status: 'green' | 'yellow' | 'orange' | 'red' }>;
  canaryLastUpdated: number;
  setCanary: (payload: {
    composite: CanaryCompositeState;
    signals: CanarySignalState[];
    history?: Array<{ timestamp: string; score: number; status: 'green' | 'yellow' | 'orange' | 'red' }>;
  }) => void;

  mapGeo: GeoJSON.FeatureCollection;
  setMapGeo: (geo: GeoJSON.FeatureCollection) => void;

  aqiGeo: GeoJSON.FeatureCollection;
  setAqiGeo: (geo: GeoJSON.FeatureCollection) => void;

  radiationGeo: GeoJSON.FeatureCollection;
  setRadiationGeo: (geo: GeoJSON.FeatureCollection) => void;

  scannerGeo: GeoJSON.FeatureCollection;
  setScannerGeo: (geo: GeoJSON.FeatureCollection) => void;

  floodGeo: GeoJSON.FeatureCollection;
  setFloodGeo: (geo: GeoJSON.FeatureCollection) => void;

  powerGeo: GeoJSON.FeatureCollection;
  setPowerGeo: (geo: GeoJSON.FeatureCollection) => void;

  dotCameraGeo: GeoJSON.FeatureCollection;
  setDotCameraGeo: (geo: GeoJSON.FeatureCollection) => void;

  radar: RadarState;
  setRadar: (radar: RadarState) => void;

  sourceHealth: Record<string, SourceRuntimeState>;
  updateSourceHealth: (id: string, health: SourceRuntimeState) => void;

  statusSources: SourceHealth[];
  setStatusSources: (sources: SourceHealth[]) => void;

  sourceData: Record<string, DataSourceResult | null>;
  setSourceData: (sourceId: string, result: DataSourceResult | null) => void;

  aiBrief: { timestamp: string; brief: string; cached: boolean } | null;
  setAiBrief: (brief: { timestamp: string; brief: string; cached: boolean } | null) => void;
}

function emptyFeatureCollection(): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: [],
  };
}

const defaultCanaryComposite: CanaryCompositeState = {
  score: 0,
  status: 'green',
  summary: 'All quiet across canary indicators. Baseline conditions hold.',
};

export const useDataStore = create<DataStoreState>((set) => ({
  alerts: [],
  alertsLastUpdated: 0,
  setAlerts: (alerts) =>
    set({
      alerts,
      alertsLastUpdated: Date.now(),
    }),

  canaryComposite: defaultCanaryComposite,
  canarySignals: [],
  canaryHistory: [],
  canaryLastUpdated: 0,
  setCanary: (payload) =>
    set({
      canaryComposite: payload.composite,
      canarySignals: payload.signals,
      canaryHistory: payload.history ?? [],
      canaryLastUpdated: Date.now(),
    }),

  mapGeo: emptyFeatureCollection(),
  setMapGeo: (mapGeo) => set({ mapGeo }),

  aqiGeo: emptyFeatureCollection(),
  setAqiGeo: (aqiGeo) => set({ aqiGeo }),

  radiationGeo: emptyFeatureCollection(),
  setRadiationGeo: (radiationGeo) => set({ radiationGeo }),

  scannerGeo: emptyFeatureCollection(),
  setScannerGeo: (scannerGeo) => set({ scannerGeo }),

  floodGeo: emptyFeatureCollection(),
  setFloodGeo: (floodGeo) => set({ floodGeo }),

  powerGeo: emptyFeatureCollection(),
  setPowerGeo: (powerGeo) => set({ powerGeo }),

  dotCameraGeo: emptyFeatureCollection(),
  setDotCameraGeo: (dotCameraGeo) => set({ dotCameraGeo }),

  radar: {
    host: 'https://tilecache.rainviewer.com',
    frames: [],
  },
  setRadar: (radar) => set({ radar }),

  sourceHealth: {},
  updateSourceHealth: (id, health) =>
    set((state) => ({
      sourceHealth: {
        ...state.sourceHealth,
        [id]: health,
      },
    })),

  statusSources: [],
  setStatusSources: (statusSources) => set({ statusSources }),

  sourceData: {},
  setSourceData: (sourceId, result) =>
    set((state) => ({
      sourceData: {
        ...state.sourceData,
        [sourceId]: result,
      },
    })),

  aiBrief: null,
  setAiBrief: (aiBrief) => set({ aiBrief }),
}));
