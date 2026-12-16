import type { LayerConfig } from '@/components/map/layers/types';

export const maritimeLayerConfig: LayerConfig = {
  id: 'maritime-layer',
  match: 'maritime',
  type: 'symbol',
  layout: {
    'text-field': '▲',
    'text-size': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      12,
      9,
    ],
    'text-rotate': ['coalesce', ['get', 'heading'], 0],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: {
    'text-color': ['coalesce', ['get', 'color'], '#a1a1aa'],
    'text-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.82,
    ],
    'text-halo-color': 'rgba(10, 10, 10, 0.9)',
    'text-halo-width': 0.7,
  },
};

export function MaritimeLayer() {
  return null;
}
