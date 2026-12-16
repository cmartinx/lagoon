import type { LayerToggleKey } from '@/components/map/layers/types';

export interface LayerZoomConfig {
  id: LayerToggleKey;
  minZoom: number;
  maxZoom: number;
  fadeIn: boolean;
  clusterBelow: number;
}

export const layerZoomConfig: LayerZoomConfig[] = [
  { id: 'conflicts', minZoom: 0, maxZoom: 22, fadeIn: false, clusterBelow: 5 },
  { id: 'earthquakes', minZoom: 0, maxZoom: 22, fadeIn: false, clusterBelow: 4 },
  { id: 'weather-alerts', minZoom: 0, maxZoom: 22, fadeIn: false, clusterBelow: 0 },
  { id: 'fires', minZoom: 3, maxZoom: 22, fadeIn: true, clusterBelow: 6 },
  { id: 'volcanoes', minZoom: 2, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'radar', minZoom: 3, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'cables', minZoom: 2, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'flights', minZoom: 5, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'maritime', minZoom: 3, maxZoom: 22, fadeIn: true, clusterBelow: 7 },
  { id: 'bases', minZoom: 4, maxZoom: 22, fadeIn: true, clusterBelow: 5 },
  { id: 'nuclear', minZoom: 3, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'pipelines', minZoom: 5, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'power', minZoom: 5, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'aqi', minZoom: 7, maxZoom: 22, fadeIn: true, clusterBelow: 9 },
  { id: 'radiation', minZoom: 7, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'outbreaks', minZoom: 4, maxZoom: 22, fadeIn: true, clusterBelow: 7 },
  { id: 'jamming', minZoom: 6, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'internet-outages', minZoom: 3, maxZoom: 22, fadeIn: true, clusterBelow: 5 },
  { id: 'aurora', minZoom: 0, maxZoom: 6, fadeIn: true, clusterBelow: 0 },
  { id: 'cameras', minZoom: 0, maxZoom: 22, fadeIn: true, clusterBelow: 10 },
  { id: 'scanners', minZoom: 7, maxZoom: 22, fadeIn: true, clusterBelow: 9 },
  { id: 'flood', minZoom: 9, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'border-wait', minZoom: 5, maxZoom: 22, fadeIn: true, clusterBelow: 7 },
  { id: 'satellite', minZoom: 8, maxZoom: 22, fadeIn: true, clusterBelow: 0 },
  { id: 'news-events', minZoom: 6, maxZoom: 22, fadeIn: true, clusterBelow: 9 },
  { id: 'gdelt-conflict', minZoom: 4, maxZoom: 22, fadeIn: true, clusterBelow: 8 },
  { id: 'gdelt-unrest', minZoom: 4, maxZoom: 22, fadeIn: true, clusterBelow: 8 },
  { id: 'gdelt-disaster', minZoom: 4, maxZoom: 22, fadeIn: true, clusterBelow: 8 },
  { id: 'gdelt-breaking', minZoom: 4, maxZoom: 22, fadeIn: true, clusterBelow: 8 },
  { id: 'trade-routes', minZoom: 0, maxZoom: 22, fadeIn: false, clusterBelow: 0 },
  { id: 'gdacs-disasters', minZoom: 3, maxZoom: 22, fadeIn: true, clusterBelow: 6 },
];

export const layerZoomConfigById = Object.fromEntries(layerZoomConfig.map((item) => [item.id, item])) as Record<LayerToggleKey, LayerZoomConfig>;
