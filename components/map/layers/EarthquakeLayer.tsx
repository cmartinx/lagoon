import type { LayerConfig } from '@/components/map/layers/types';

export const earthquakeLayerConfig: LayerConfig = {
  id: 'earthquake-layer',
  match: 'earthquakes',
  type: 'circle',
  paint: {
    'circle-color': ['coalesce', ['get', 'severityColor'], '#f59e0b'],
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      [
        '*',
        [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'magnitude'], 0],
          1,
          4,
          3,
          7,
          5,
          11,
          7,
          15,
        ],
        1.5,
      ],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'magnitude'], 0],
        1,
        4,
        3,
        7,
        5,
        11,
        7,
        15,
      ],
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.86,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.35,
      0.1,
    ],
    'circle-stroke-color': '#111111',
    'circle-stroke-width': 1,
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function EarthquakeLayer() {
  return null;
}
