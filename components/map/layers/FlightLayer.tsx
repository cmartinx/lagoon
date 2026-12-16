import type { LayerConfig } from '@/components/map/layers/types';

export const flightLayerConfig: LayerConfig = {
  id: 'flight-layer',
  match: 'flights',
  type: 'symbol',
  layout: {
    'text-field': '▲',
    'text-size': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      13,
      10,
    ],
    'text-rotate': ['coalesce', ['get', 'heading'], ['get', 'track'], 0],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: {
    'text-color': '#e4e4e7',
    'text-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.86,
    ],
    'text-halo-color': 'rgba(10, 10, 10, 0.9)',
    'text-halo-width': 0.7,
  },
};

export function FlightLayer() {
  return null;
}
