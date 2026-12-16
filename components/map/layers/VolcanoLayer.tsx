import type { LayerConfig } from '@/components/map/layers/types';

export const volcanoLayerConfig: LayerConfig = {
  id: 'volcano-layer',
  match: 'volcanoes',
  type: 'symbol',
  layout: {
    'text-field': '◆',
    'text-size': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      13,
      10,
    ],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: {
    'text-color': '#ef4444',
    'text-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.9,
    ],
    'text-halo-color': 'rgba(10, 10, 10, 0.9)',
    'text-halo-width': 0.8,
  },
};

export function VolcanoLayer() {
  return null;
}
