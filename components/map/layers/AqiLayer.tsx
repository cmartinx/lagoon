import type { LayerConfig } from '@/components/map/layers/types';

export const aqiLayerConfig: LayerConfig = {
  id: 'aqi-layer',
  match: 'aqi',
  type: 'circle',
  paint: {
    'circle-color': [
      'case',
      ['<=', ['coalesce', ['get', 'aqi'], 0], 50],
      '#22c55e',
      ['<=', ['coalesce', ['get', 'aqi'], 0], 100],
      '#facc15',
      ['<=', ['coalesce', ['get', 'aqi'], 0], 150],
      '#f59e0b',
      ['<=', ['coalesce', ['get', 'aqi'], 0], 200],
      '#ef4444',
      ['<=', ['coalesce', ['get', 'aqi'], 0], 300],
      '#a855f7',
      '#7f1d1d',
    ],
    'circle-radius': [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'aqi'], 0],
      0,
      3,
      300,
      10,
    ],
    'circle-opacity': 0.82,
    'circle-stroke-color': '#111111',
    'circle-stroke-width': 1,
  },
};

export function AqiLayer() {
  return null;
}
