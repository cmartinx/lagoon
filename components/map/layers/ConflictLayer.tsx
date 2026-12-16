import type { LayerConfig } from '@/components/map/layers/types';

export const conflictLayerConfig: LayerConfig = {
  id: 'conflict-layer',
  match: 'conflicts',
  type: 'circle',
  paint: {
    'circle-color': ['coalesce', ['get', 'color'], '#dc2626'],
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      [
        '*',
        [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'fatalities'], 0],
          0,
          4,
          5,
          6,
          20,
          10,
          100,
          15,
        ],
        1.5,
      ],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'fatalities'], 0],
        0,
        4,
        5,
        6,
        20,
        10,
        100,
        15,
      ],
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
      0.35,
      0.08,
    ],
    'circle-stroke-color': '#0a0a0a',
    'circle-stroke-width': 0.8,
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function ConflictLayer() {
  return null;
}
