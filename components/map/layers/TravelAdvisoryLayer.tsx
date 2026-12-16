import type { LayerConfig } from '@/components/map/layers/types';

export const travelAdvisoryLayerConfig: LayerConfig = {
  id: 'travel-advisory-layer',
  match: 'gdacs-disasters',
  type: 'circle',
  paint: {
    'circle-color': [
      'case',
      ['==', ['downcase', ['coalesce', ['get', 'alertlevel'], '']], 'red'],
      '#ef4444',
      ['==', ['downcase', ['coalesce', ['get', 'alertlevel'], '']], 'orange'],
      '#f59e0b',
      '#22c55e',
    ],
    'circle-radius': 6,
    'circle-opacity': 0.7,
  },
};

export function TravelAdvisoryLayer() {
  return null;
}
