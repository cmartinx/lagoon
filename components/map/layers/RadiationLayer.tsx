import type { LayerConfig } from '@/components/map/layers/types';

export const radiationLayerConfig: LayerConfig = {
  id: 'radiation-layer',
  match: 'radiation',
  type: 'circle',
  paint: {
    'circle-color': [
      'case',
      ['<', ['coalesce', ['get', 'usvh'], 0], 0.2],
      '#22c55e',
      ['<', ['coalesce', ['get', 'usvh'], 0], 0.5],
      '#facc15',
      ['<', ['coalesce', ['get', 'usvh'], 0], 2],
      '#f97316',
      '#ef4444',
    ],
    'circle-radius': [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'usvh'], 0],
      0,
      3,
      3,
      10,
    ],
    'circle-opacity': 0.86,
    'circle-stroke-color': '#262626',
    'circle-stroke-width': 1,
  },
};

export function RadiationLayer() {
  return null;
}
