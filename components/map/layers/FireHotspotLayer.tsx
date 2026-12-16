import type { LayerConfig } from '@/components/map/layers/types';

export const fireHotspotLayerConfig: LayerConfig = {
  id: 'fire-layer',
  match: 'fires',
  type: 'circle',
  paint: {
    'circle-color': [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'frp'], 0],
      0,
      '#f59e0b',
      25,
      '#f97316',
      75,
      '#ef4444',
    ],
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      ['*', ['interpolate', ['linear'], ['zoom'], 2, 4, 8, 5, 12, 6], 1.5],
      ['interpolate', ['linear'], ['zoom'], 2, 4, 8, 5, 12, 6],
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.95,
      0.72,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.35,
      0.08,
    ],
    'circle-stroke-width': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1.2,
      1,
    ],
    'circle-stroke-color': 'rgba(10, 10, 10, 0.45)',
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function FireHotspotLayer() {
  return null;
}
