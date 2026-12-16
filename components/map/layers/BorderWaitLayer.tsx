import type { LayerConfig } from '@/components/map/layers/types';

export const borderWaitLayerConfig: LayerConfig = {
  id: 'border-wait-layer',
  match: 'border-wait',
  type: 'circle',
  paint: {
    'circle-color': ['coalesce', ['get', 'color'], '#22c55e'],
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      7.5,
      5,
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.82,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.28,
      0.04,
    ],
    'circle-stroke-width': 1,
    'circle-stroke-color': '#0a0a0a',
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function BorderWaitLayer() {
  return null;
}
