import type { LayerConfig } from '@/components/map/layers/types';

export const outbreakLayerConfig: LayerConfig = {
  id: 'outbreak-layer',
  match: 'outbreaks',
  type: 'circle',
  paint: {
    'circle-color': '#a855f7',
    'circle-radius': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      7.5,
      5,
    ],
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.78,
    ],
    'circle-blur': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      0.3,
      0.05,
    ],
    'circle-stroke-width': 1,
    'circle-stroke-color': '#0a0a0a',
    'circle-pitch-alignment': 'map',
    'circle-translate-anchor': 'map',
    'circle-radius-transition': { duration: 200, delay: 0 },
    'circle-blur-transition': { duration: 200, delay: 0 },
  },
};

export function OutbreakLayer() {
  return null;
}
