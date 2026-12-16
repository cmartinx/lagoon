import type { LayerConfig } from '@/components/map/layers/types';

export const weatherAlertLayerConfig: LayerConfig = {
  id: 'weather-alert-layer',
  match: 'weather-alerts',
  type: 'fill',
  paint: {
    'fill-color': '#8b5cf6',
    'fill-opacity': 0.2,
    'fill-outline-color': '#a78bfa',
  },
};

export function WeatherAlertLayer() {
  return null;
}
