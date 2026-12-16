import type { LayerConfig } from '@/components/map/layers/types';

export const basesLayerConfig: LayerConfig = {
  id: 'bases-layer',
  match: 'bases',
  type: 'circle',
  paint: {
    'circle-color': [
      'case',
      ['==', ['coalesce', ['get', 'branch'], ''], 'Navy'],
      '#3b82f6',
      ['==', ['coalesce', ['get', 'branch'], ''], 'Army'],
      '#22c55e',
      ['==', ['coalesce', ['get', 'branch'], ''], 'Air Force'],
      '#38bdf8',
      '#ef4444',
    ],
    'circle-radius': 6,
    'circle-opacity': 0.8,
  },
};

export const cablesLayerConfig: LayerConfig = {
  id: 'cables-layer',
  match: 'cables',
  type: 'line',
  paint: {
    'line-color': '#34d399',
    'line-width': 1.2,
    'line-opacity': 0.35,
  },
};

export const nuclearLayerConfig: LayerConfig = {
  id: 'nuclear-layer',
  match: 'nuclear',
  type: 'symbol',
  layout: {
    'text-field': '☢',
    'text-size': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      14,
      11,
    ],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: {
    'text-color': '#eab308',
    'text-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.92,
    ],
    'text-halo-color': 'rgba(10, 10, 10, 0.9)',
    'text-halo-width': 0.8,
  },
};

export const pipelinesLayerConfig: LayerConfig = {
  id: 'pipelines-layer',
  match: 'pipelines',
  type: 'line',
  paint: {
    'line-color': '#f97316',
    'line-width': 1,
    'line-opacity': 0.28,
  },
};

export function InfrastructureLayer() {
  return null;
}
