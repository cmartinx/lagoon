// Indicative seaborne commodity lanes. These are hand-drawn approximations of the major structural
// flows (exporter -> chokepoints -> importer), meant for orientation, not navigation or live tracking.

export type CommodityId = 'crude' | 'lng' | 'iron-ore' | 'coal' | 'grain' | 'copper';

export interface Commodity {
  id: CommodityId;
  label: string;
  color: string;
}

export const COMMODITIES: Commodity[] = [
  { id: 'crude', label: 'Crude oil', color: '#fbbf24' },
  { id: 'lng', label: 'LNG', color: '#c4b5fd' },
  { id: 'iron-ore', label: 'Iron ore', color: '#fb7185' },
  { id: 'coal', label: 'Coal', color: '#a1a1aa' },
  { id: 'grain', label: 'Grain', color: '#bef264' },
  { id: 'copper', label: 'Copper', color: '#fdba74' },
];

export const COMMODITY_BY_ID = Object.fromEntries(COMMODITIES.map((item) => [item.id, item])) as Record<
  CommodityId,
  Commodity
>;

type LngLat = [number, number];

export interface TradeRoute {
  id: string;
  commodity: CommodityId;
  from: string;
  to: string;
  // Waypoints as [lng, lat]. Longitudes may run past +/-180 so a lane can cross the Pacific without a seam.
  path: LngLat[];
}

// Shared sea-lane segments, so lanes that use the same water follow the same line.
const HORMUZ_TO_MALACCA: LngLat[] = [
  [56.5, 26.4],
  [59.5, 24.2],
  [65, 18],
  [77, 7],
  [80.8, 5.4],
  [94, 6.2],
  [98.5, 4.6],
  [101, 2.6],
  [103.9, 1.2],
];
const SINGAPORE_TO_EAST_CHINA: LngLat[] = [
  [103.9, 1.2],
  [107, 5],
  [112, 12],
  [117.5, 20.5],
  [121, 25.5],
  [122.6, 30.4],
];
const EAST_CHINA_TO_JAPAN: LngLat[] = [
  [122.6, 30.4],
  [129, 30.5],
  [135, 33],
  [139.9, 35],
];
const ARABIAN_SEA_TO_SUEZ: LngLat[] = [
  [59.5, 24.2],
  [57, 18],
  [51.5, 13],
  [45, 12],
  [43.3, 12.6],
  [40.5, 17],
  [37, 23],
  [33.8, 27.8],
  [32.5, 30],
  [32.3, 31.6],
];
const SUEZ_TO_ROTTERDAM: LngLat[] = [
  [32.3, 31.6],
  [26, 34],
  [15, 36],
  [10.5, 37.6],
  [0, 36.6],
  [-5.6, 35.95],
  [-9.8, 37],
  [-10, 43],
  [-5.5, 48.6],
  [-1, 50],
  [1.6, 51],
  [4, 52],
];
const CAPE_TO_SUNDA: LngLat[] = [
  [18.4, -35.4],
  [30, -36],
  [47, -30],
  [70, -18],
  [95, -9],
  [104.6, -6.8],
  [106.5, -4.5],
];
const SUNDA_TO_NORTH_CHINA: LngLat[] = [
  [106.5, -4.5],
  [108, 4],
  [112, 12],
  [117.5, 20.5],
  [121, 25.5],
  [123, 31],
  [121.6, 35.8],
];
const PANAMA_TO_EAST_ASIA: LngLat[] = [
  [-79.9, 9.4],
  [-79.5, 8.8],
  [-88, 9],
  [-110, 15],
  [-140, 24],
  [-170, 31],
  [-200, 34],
  [-225, 33],
  [-237.4, 30.4],
];
const LOMBOK_TO_EAST_CHINA: LngLat[] = [
  [115.8, -8.6],
  [117.6, -4],
  [119.2, 1.5],
  [122.5, 6],
  [121, 13.5],
  [119.5, 19.5],
  [121, 25.5],
  [122.6, 30.4],
];

function join(...segments: LngLat[][]): LngLat[] {
  const out: LngLat[] = [];
  for (const segment of segments) {
    for (const point of segment) {
      const last = out[out.length - 1];
      if (last && last[0] === point[0] && last[1] === point[1]) continue;
      out.push(point);
    }
  }
  return out;
}

export const TRADE_ROUTES: TradeRoute[] = [
  {
    id: 'crude-gulf-east-asia',
    commodity: 'crude',
    from: 'Persian Gulf',
    to: 'China, Japan, Korea',
    path: join([[50.2, 26.7], [53.5, 26.2]], HORMUZ_TO_MALACCA, SINGAPORE_TO_EAST_CHINA, EAST_CHINA_TO_JAPAN),
  },
  {
    id: 'crude-gulf-europe',
    commodity: 'crude',
    from: 'Persian Gulf',
    to: 'Europe',
    path: join([[50.2, 26.7], [53.5, 26.2], [56.5, 26.4]], ARABIAN_SEA_TO_SUEZ, SUEZ_TO_ROTTERDAM),
  },
  {
    id: 'crude-west-africa-china',
    commodity: 'crude',
    from: 'West Africa',
    to: 'China',
    path: join([[6.5, 3.6], [8, -5], [12, -20]], CAPE_TO_SUNDA, SUNDA_TO_NORTH_CHINA),
  },
  {
    id: 'crude-us-gulf-europe',
    commodity: 'crude',
    from: 'US Gulf Coast',
    to: 'Europe',
    path: [[-94.7, 29.2], [-88, 25.5], [-81, 24.2], [-78.5, 28], [-60, 38], [-30, 46], [-8, 49], [-1, 50], [1.6, 51], [4, 52]],
  },
  {
    id: 'lng-qatar-east-asia',
    commodity: 'lng',
    from: 'Qatar',
    to: 'Japan, Korea, China',
    path: join([[51.6, 25.9], [53.5, 26.2]], HORMUZ_TO_MALACCA, SINGAPORE_TO_EAST_CHINA, EAST_CHINA_TO_JAPAN),
  },
  {
    id: 'lng-australia-japan',
    commodity: 'lng',
    from: 'North West Australia',
    to: 'Japan',
    path: [[116.7, -20.4], [115.8, -8.6], [117.6, -4], [119.2, 1.5], [124.5, 6], [128, 15], [133, 26], [139.9, 35]],
  },
  {
    id: 'lng-us-gulf-europe',
    commodity: 'lng',
    from: 'US Gulf Coast',
    to: 'Europe',
    path: [[-93.8, 29.6], [-88, 25.5], [-81, 24.2], [-78.5, 28], [-60, 38], [-30, 46], [-8, 49], [-1, 50], [1.6, 51], [4, 52]],
  },
  {
    id: 'iron-ore-pilbara-china',
    commodity: 'iron-ore',
    from: 'Pilbara, Australia',
    to: 'China',
    path: join([[118.6, -20.3]], LOMBOK_TO_EAST_CHINA, [[123, 31], [121.6, 35.8]]),
  },
  {
    id: 'iron-ore-brazil-china',
    commodity: 'iron-ore',
    from: 'Brazil',
    to: 'China',
    path: join([[-44.4, -2.5], [-34, -8], [-15, -25]], CAPE_TO_SUNDA, SUNDA_TO_NORTH_CHINA),
  },
  {
    id: 'coal-newcastle-japan',
    commodity: 'coal',
    from: 'Newcastle, Australia',
    to: 'Japan',
    path: [[151.8, -32.9], [156, -24], [156, -10], [150, 2], [144, 18], [140.5, 30], [139.9, 35]],
  },
  {
    id: 'coal-kalimantan-china',
    commodity: 'coal',
    from: 'Kalimantan, Indonesia',
    to: 'South China',
    path: [[117.6, -0.9], [119.2, 1.5], [121.5, 6], [119.8, 12], [117, 18], [114.2, 21.8]],
  },
  {
    id: 'coal-south-africa-india',
    commodity: 'coal',
    from: 'Richards Bay, South Africa',
    to: 'India',
    path: [[32.1, -28.9], [42, -22], [52, -8], [62, 8], [68, 18], [69.7, 22.6]],
  },
  {
    id: 'grain-us-gulf-east-asia',
    commodity: 'grain',
    from: 'US Gulf Coast',
    to: 'East Asia',
    path: join([[-89.9, 28.9], [-86.5, 23], [-85.2, 20.5], [-81.5, 13]], PANAMA_TO_EAST_ASIA),
  },
  {
    id: 'grain-brazil-china',
    commodity: 'grain',
    from: 'Santos, Brazil',
    to: 'China',
    path: join([[-46.3, -24.1], [-30, -30], [0, -35]], CAPE_TO_SUNDA, SUNDA_TO_NORTH_CHINA),
  },
  {
    id: 'grain-black-sea-egypt',
    commodity: 'grain',
    from: 'Black Sea',
    to: 'Egypt, Middle East',
    path: [[30.8, 46.3], [30.2, 43.5], [29.1, 41.3], [28.9, 40.95], [26.4, 40.1], [25.4, 37.5], [27.5, 34], [29.9, 31.3]],
  },
  {
    id: 'copper-chile-china',
    commodity: 'copper',
    from: 'Chile, Peru',
    to: 'China',
    path: [[-70.5, -23.6], [-85, -20], [-115, -10], [-150, 4], [-180, 16], [-210, 24], [-230, 28], [-237.4, 30.4]],
  },
];

export interface Chokepoint {
  id: string;
  name: string;
  lng: number;
  lat: number;
  note: string;
}

export const CHOKEPOINTS: Chokepoint[] = [
  { id: 'hormuz', name: 'Strait of Hormuz', lng: 56.4, lat: 26.5, note: 'Exit for Gulf crude and Qatari LNG' },
  { id: 'malacca', name: 'Strait of Malacca', lng: 100.6, lat: 3, note: 'Shortest sea link between the Indian Ocean and East Asia' },
  { id: 'suez', name: 'Suez Canal', lng: 32.5, lat: 30.3, note: 'Asia to Europe without rounding Africa' },
  { id: 'bab-el-mandeb', name: 'Bab el-Mandeb', lng: 43.3, lat: 12.6, note: 'Southern gate of the Red Sea' },
  { id: 'panama', name: 'Panama Canal', lng: -79.7, lat: 9.1, note: 'Atlantic to Pacific for US Gulf grain and energy' },
  { id: 'bosphorus', name: 'Turkish Straits', lng: 29.05, lat: 41.1, note: 'Only outlet for Black Sea grain and oil' },
  { id: 'good-hope', name: 'Cape of Good Hope', lng: 18.4, lat: -34.6, note: 'Long way round when Suez is avoided' },
  { id: 'gibraltar', name: 'Strait of Gibraltar', lng: -5.6, lat: 35.95, note: 'Mediterranean to Atlantic' },
  { id: 'lombok', name: 'Lombok Strait', lng: 115.8, lat: -8.6, note: 'Deep-water route for Australian ore and LNG' },
];

export function tradeRoutesFeatureCollection(): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: TRADE_ROUTES.map((route, index) => ({
      type: 'Feature' as const,
      id: index + 1,
      geometry: { type: 'LineString' as const, coordinates: route.path },
      properties: {
        routeId: route.id,
        commodity: route.commodity,
        commodityLabel: COMMODITY_BY_ID[route.commodity].label,
        color: COMMODITY_BY_ID[route.commodity].color,
        lane: COMMODITIES.findIndex((item) => item.id === route.commodity),
        from: route.from,
        to: route.to,
      },
    })),
  };
}

export function chokepointsFeatureCollection(): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: CHOKEPOINTS.map((point, index) => ({
      type: 'Feature' as const,
      id: index + 1,
      geometry: { type: 'Point' as const, coordinates: [point.lng, point.lat] },
      properties: { name: point.name, note: point.note },
    })),
  };
}
