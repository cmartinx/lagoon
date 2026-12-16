export type LayerToggleKey =
  | 'earthquakes'
  | 'fires'
  | 'conflicts'
  | 'flights'
  | 'weather-alerts'
  | 'news-events'
  | 'gdelt-conflict'
  | 'gdelt-unrest'
  | 'gdelt-disaster'
  | 'gdelt-breaking'
  | 'gdacs-disasters'
  | 'maritime'
  | 'cameras'
  | 'outbreaks'
  | 'volcanoes'
  | 'internet-outages'
  | 'border-wait'
  | 'aurora'
  | 'jamming'
  | 'cables'
  | 'bases'
  | 'nuclear'
  | 'pipelines'
  | 'satellite'
  | 'radar'
  | 'aqi'
  | 'radiation'
  | 'scanners'
  | 'flood'
  | 'power'
  | 'trade-routes';

export interface LayerConfig {
  id: string;
  match: LayerToggleKey;
  type: 'circle' | 'symbol' | 'line' | 'fill' | 'heatmap';
  paint: Record<string, unknown>;
  layout?: Record<string, unknown>;
}
