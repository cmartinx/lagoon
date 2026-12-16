import type { LayerConfig } from '@/components/map/layers/types';

export const auroraLayerConfig: LayerConfig = {
  id: 'aurora-layer',
  match: 'aurora',
  type: 'heatmap',
  paint: {
    'heatmap-weight': [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'probability'], 0],
      0,
      0,
      25,
      0.3,
      50,
      0.6,
      100,
      1,
    ],
    'heatmap-intensity': 1,
    'heatmap-color': [
      'interpolate',
      ['linear'],
      ['heatmap-density'],
      0,
      'rgba(34,197,94,0)',
      0.35,
      'rgba(34,197,94,0.28)',
      0.7,
      'rgba(168,85,247,0.38)',
      1,
      'rgba(168,85,247,0.55)',
    ],
    'heatmap-radius': [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      10,
      4,
      18,
      6,
      22,
    ],
    'heatmap-opacity': [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      0.28,
      4,
      0.2,
      6,
      0,
    ],
  },
};

export function AuroraLayer() {
  return null;
}
