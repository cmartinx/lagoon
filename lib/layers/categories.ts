import type { LayerToggleKey } from '@/components/map/layers/types';

export interface LayerCategory {
  id: 'threats' | 'weather' | 'signals' | 'traffic' | 'infra' | 'intel';
  label: string;
  shortcut: string;
  layers: Array<{
    id: LayerToggleKey;
    label: string;
    defaultOn: boolean;
    mobileDefaultOn?: boolean;
  }>;
}

export const layerCategories: LayerCategory[] = [
  {
    id: 'threats',
    label: 'THREATS',
    shortcut: '1',
    layers: [
      { id: 'conflicts', label: 'Conflicts', defaultOn: true, mobileDefaultOn: true },
      { id: 'earthquakes', label: 'Earthquakes', defaultOn: true, mobileDefaultOn: false },
      { id: 'fires', label: 'Fires', defaultOn: false, mobileDefaultOn: false },
      { id: 'volcanoes', label: 'Volcanoes', defaultOn: false, mobileDefaultOn: false },
      { id: 'outbreaks', label: 'Outbreaks', defaultOn: false, mobileDefaultOn: false },
    ],
  },
  {
    id: 'weather',
    label: 'WEATHER',
    shortcut: '2',
    layers: [
      { id: 'weather-alerts', label: 'Alerts', defaultOn: true, mobileDefaultOn: true },
      { id: 'radar', label: 'Radar', defaultOn: false, mobileDefaultOn: false },
      { id: 'aqi', label: 'Air Quality', defaultOn: false, mobileDefaultOn: false },
    ],
  },
  {
    id: 'signals',
    label: 'SIGNALS',
    shortcut: '3',
    layers: [
      { id: 'jamming', label: 'GPS Jamming', defaultOn: false },
      { id: 'power', label: 'Power Grid', defaultOn: false },
      { id: 'radiation', label: 'Radiation', defaultOn: false },
      { id: 'scanners', label: 'Scanners', defaultOn: false },
      { id: 'internet-outages', label: 'Internet', defaultOn: false },
      { id: 'aurora', label: 'Aurora', defaultOn: false },
    ],
  },
  {
    id: 'traffic',
    label: 'TRAFFIC',
    shortcut: '4',
    layers: [
      { id: 'flights', label: 'Flights', defaultOn: false },
      { id: 'maritime', label: 'Maritime', defaultOn: false },
      { id: 'cameras', label: 'Cameras', defaultOn: false },
      { id: 'flood', label: 'Flood Gauges', defaultOn: false },
      { id: 'border-wait', label: 'Border Wait', defaultOn: false },
    ],
  },
  {
    id: 'infra',
    label: 'INFRA',
    shortcut: '5',
    layers: [
      { id: 'trade-routes', label: 'Trade Routes', defaultOn: true, mobileDefaultOn: true },
      { id: 'bases', label: 'Military Bases', defaultOn: false },
      { id: 'nuclear', label: 'Nuclear', defaultOn: false },
      { id: 'cables', label: 'Undersea Cables', defaultOn: false },
      { id: 'pipelines', label: 'Pipelines', defaultOn: false },
    ],
  },
  {
    id: 'intel',
    label: 'INTEL',
    shortcut: '6',
    layers: [
      { id: 'satellite', label: 'Satellite', defaultOn: false },
      { id: 'news-events', label: 'News Events', defaultOn: false },
      { id: 'gdelt-conflict', label: 'GDELT Conflict', defaultOn: false },
      { id: 'gdelt-unrest', label: 'GDELT Unrest', defaultOn: false },
      { id: 'gdelt-disaster', label: 'GDELT Disaster', defaultOn: false },
      { id: 'gdelt-breaking', label: 'GDELT Breaking', defaultOn: false },
      { id: 'gdacs-disasters', label: 'Disasters', defaultOn: false },
    ],
  },
];

export const layerCategoryById = Object.fromEntries(layerCategories.map((cat) => [cat.id, cat])) as Record<LayerCategory['id'], LayerCategory>;
