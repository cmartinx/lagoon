import type { LayerConfig } from '@/components/map/layers/types';

export const scannerLayerConfig: LayerConfig = {
  id: 'scanner-layer',
  match: 'scanners',
  type: 'circle',
  paint: {
    'circle-color': [
      'case',
      ['==', ['coalesce', ['get', 'status'], 'offline'], 'online'],
      '#22c55e',
      '#6b7280',
    ],
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      [
        '*',
        [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'listeners'], 0],
          0,
          3,
          250,
          8,
          1000,
          12,
        ],
        1.5,
      ],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'listeners'], 0],
        0,
        3,
        250,
        8,
        1000,
        12,
      ],
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.85,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.3,
      0.05,
    ],
    'circle-stroke-color': '#052e16',
    'circle-stroke-width': 1,
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function ScannerLayer() {
  return null;
}
