import type { LayerConfig } from '@/components/map/layers/types';

function circleConfig(id: string, match: LayerConfig['match'], color: string, radius: number): LayerConfig {
  return {
    id,
    match,
    type: 'circle',
    paint: {
      'circle-color': color,
      'circle-radius': [
        'case',
        ['boolean', ['feature-state', 'hover'], false],
        radius * 1.5,
        radius,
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
        0.08,
      ],
      'circle-stroke-width': 0.8,
      'circle-stroke-color': '#0a0a0a',
      'circle-radius-transition': { duration: 200, delay: 0 },
      'circle-blur-transition': { duration: 200, delay: 0 },
    },
  };
}

export const gdeltConflictLayerConfig = circleConfig('gdelt-conflict-layer', 'gdelt-conflict', '#ef4444', 5);
export const gdeltUnrestLayerConfig = circleConfig('gdelt-unrest-layer', 'gdelt-unrest', '#f59e0b', 5);
export const gdeltDisasterLayerConfig = circleConfig('gdelt-disaster-layer', 'gdelt-disaster', '#f97316', 5);
export const gdeltBreakingLayerConfig = circleConfig('gdelt-breaking-layer', 'gdelt-breaking', '#34d399', 4);

export function GdeltFeedLayers() {
  return null;
}
