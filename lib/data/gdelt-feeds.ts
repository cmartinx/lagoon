export interface GdeltFeedConfig {
  id: 'gdelt-conflict' | 'gdelt-unrest' | 'gdelt-disaster' | 'gdelt-breaking';
  key: 'conflict' | 'unrest' | 'disaster' | 'breaking';
  label: string;
  color: string;
  url: string;
  category: 'INTEL';
  layerId: 'gdelt-conflict' | 'gdelt-unrest' | 'gdelt-disaster' | 'gdelt-breaking';
}

export const GDELT_FEEDS: Record<'conflict' | 'unrest' | 'disaster' | 'breaking', GdeltFeedConfig> = {
  conflict: {
    id: 'gdelt-conflict',
    key: 'conflict',
    layerId: 'gdelt-conflict',
    label: 'Conflict & Violence',
    color: '#ef4444',
    url: 'https://api.gdeltproject.org/api/v2/geo/geo?query=attack OR airstrike OR bombing OR shelling OR assassination OR military+operation&mode=pointdata&format=geojson&timespan=24h',
    category: 'INTEL',
  },
  unrest: {
    id: 'gdelt-unrest',
    key: 'unrest',
    layerId: 'gdelt-unrest',
    label: 'Protests & Unrest',
    color: '#f59e0b',
    url: 'https://api.gdeltproject.org/api/v2/geo/geo?query=protest OR riot OR demonstration OR uprising OR coup&mode=pointdata&format=geojson&timespan=24h',
    category: 'INTEL',
  },
  disaster: {
    id: 'gdelt-disaster',
    key: 'disaster',
    layerId: 'gdelt-disaster',
    label: 'Disaster Coverage',
    color: '#f97316',
    url: 'https://api.gdeltproject.org/api/v2/geo/geo?query=earthquake OR tsunami OR hurricane OR cyclone OR wildfire OR flood+disaster&mode=pointdata&format=geojson&timespan=24h',
    category: 'INTEL',
  },
  breaking: {
    id: 'gdelt-breaking',
    key: 'breaking',
    layerId: 'gdelt-breaking',
    label: 'Breaking News',
    color: '#34d399',
    url: 'https://api.gdeltproject.org/api/v2/geo/geo?query=breaking OR emergency OR crisis&mode=pointdata&format=geojson&timespan=12h',
    category: 'INTEL',
  },
};

export const GDELT_ARTICLES_URL =
  'https://api.gdeltproject.org/api/v2/doc/doc?query=breaking OR crisis OR conflict&mode=artlist&format=json&timespan=1h&maxrecords=75&sort=datedesc';
