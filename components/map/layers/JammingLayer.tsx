import type { LayerConfig } from '@/components/map/layers/types';

export const jammingLayerConfig: LayerConfig = {
  id: 'jamming-layer',
  match: 'jamming',
  type: 'circle',
  paint: {
    'circle-color': ['coalesce', ['get', 'color'], '#22c55e'],
    'circle-radius': ['interpolate', ['linear'], ['coalesce', ['get', 'badRatio'], 0], 0, 3, 0.1, 8, 0.25, 12],
    'circle-opacity': 0.45,
  },
};

export function JammingLayer() {
  return null;
}
