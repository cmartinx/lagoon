import type { LayerConfig } from '@/components/map/layers/types';

export const internetOutageLayerConfig: LayerConfig = {
  id: 'internet-outage-layer',
  match: 'internet-outages',
  type: 'circle',
  paint: {
    'circle-color': '#ef4444',
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      10,
      7,
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.72,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.3,
      0.1,
    ],
    'circle-stroke-width': 1,
    'circle-stroke-color': '#0a0a0a',
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function InternetOutageLayer() {
  return null;
}
