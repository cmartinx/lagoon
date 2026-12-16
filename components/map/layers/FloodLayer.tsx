import type { LayerConfig } from '@/components/map/layers/types';

export const floodLayerConfig: LayerConfig = {
  id: 'flood-layer',
  match: 'flood',
  type: 'circle',
  paint: {
    'circle-color': ['coalesce', ['get', 'color'], '#22c55e'],
    'circle-radius': [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'gageFt'], 0],
      0,
      3,
      30,
      10,
    ],
    'circle-opacity': 0.8,
    'circle-stroke-color': '#121212',
    'circle-stroke-width': 1,
  },
};

export function FloodLayer() {
  return null;
}
