import type { LayerConfig } from '@/components/map/layers/types';

export const newsEventLayerConfig: LayerConfig = {
  id: 'news-event-layer',
  match: 'news-events',
  type: 'circle',
  paint: {
    'circle-color': '#34d399',
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      [
        '*',
        [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'value'], 0],
          0,
          2,
          10,
          4,
          30,
          7,
        ],
        1.5,
      ],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'value'], 0],
        0,
        2,
        10,
        4,
        30,
        7,
      ],
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.6,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.3,
      0.06,
    ],
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function NewsEventLayer() {
  return null;
}
