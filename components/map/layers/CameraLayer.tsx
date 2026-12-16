import type { LayerConfig } from '@/components/map/layers/types';

export const cameraLayerConfig: LayerConfig = {
  id: 'camera-layer',
  match: 'cameras',
  type: 'circle',
  paint: {
    'circle-color': '#34d399',
    'circle-radius': 4.5,
    'circle-opacity': [
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      1,
      0.5,
    ],
    'circle-stroke-width': 1,
    'circle-stroke-color': '#0a0a0a',
  },
};

export function CameraLayer() {
  return null;
}
