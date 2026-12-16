import type { LayerConfig } from '@/components/map/layers/types';

export const powerLayerConfig: LayerConfig = {
  id: 'power-layer',
  match: 'power',
  type: 'circle',
  paint: {
    'circle-color': ['coalesce', ['get', 'color'], '#22c55e'],
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      [
        '*',
        [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'outagePercent'], 0],
          0,
          3,
          25,
          12,
        ],
        1.5,
      ],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'outagePercent'], 0],
        0,
        3,
        25,
        12,
      ],
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.8,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.3,
      0.04,
    ],
    'circle-stroke-color': '#262626',
    'circle-stroke-width': 1,
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function PowerLayer() {
  return null;
}
