import { COUNTRY_CENTROIDS } from '@/lib/data/country-centroids';
import { CHOKEPOINTS } from '@/lib/data/trade-routes';

// Places a contract's wording can name, with a rough footprint, so that events, cameras and headlines
// can be tied to the place the contract is actually about.
//
// `precision` says how tight the footprint is. A point is a city, strait or port: something a camera or
// a single event can be "at". A region is a sea, a front line or a small territory. A country is only a
// centroid and a generous radius, so a match there is weak evidence of anything.

export type PlacePrecision = 'point' | 'region' | 'country';

export interface Place {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusKm: number;
  precision: PlacePrecision;
  // Other spellings, and adjectives for countries ("Iranian"). Matched as whole words, case-insensitive.
  aliases: string[];
  chokepointId?: string;
}

const CHOKEPOINT_ALIASES: Record<string, string[]> = {
  hormuz: ['hormuz'],
  malacca: ['malacca'],
  suez: ['suez'],
  'bab-el-mandeb': ['bab al-mandab', 'bab al mandab', 'bab-el-mandeb', 'bab el mandeb'],
  panama: [],
  bosphorus: ['bosphorus', 'bosporus', 'dardanelles'],
  'good-hope': [],
  gibraltar: ['gibraltar'],
  lombok: [],
};

const point = (id: string, name: string, lat: number, lng: number, aliases: string[] = [], radiusKm = 60): Place => ({
  id,
  name,
  lat,
  lng,
  radiusKm,
  precision: 'point',
  aliases,
});

const region = (id: string, name: string, lat: number, lng: number, radiusKm: number, aliases: string[] = []): Place => ({
  id,
  name,
  lat,
  lng,
  radiusKm,
  precision: 'region',
  aliases,
});

// Seas, fronts and territories that contracts name and a country list does not cover.
const REGIONS: Place[] = [
  region('red-sea', 'Red Sea', 20, 38.5, 900),
  region('black-sea', 'Black Sea', 43.3, 34.5, 550),
  region('persian-gulf', 'Persian Gulf', 26.8, 51.5, 500, ['arabian gulf', 'gulf of oman']),
  region('taiwan-strait', 'Taiwan Strait', 24.3, 119.6, 250),
  region('south-china-sea', 'South China Sea', 13, 114, 900, ['scarborough shoal', 'spratly', 'second thomas shoal']),
  region('gaza', 'Gaza', 31.42, 34.38, 45, ['gaza strip', 'rafah', 'khan younis']),
  region('west-bank', 'West Bank', 31.95, 35.25, 70),
  region('crimea', 'Crimea', 45.2, 34.2, 180, ['sevastopol']),
  region('donbas', 'Donbas', 48.3, 38, 220, ['donetsk', 'luhansk', 'pokrovsk', 'bakhmut']),
  region('kashmir', 'Kashmir', 34.1, 75.5, 250),
  region('korean-peninsula', 'Korean Peninsula', 38.3, 127.2, 350, ['dmz']),
  region('gulf-of-mexico', 'Gulf of Mexico', 25.5, -90, 800, ['gulf of america', 'gulf coast']),
  region('greenland', 'Greenland', 71.7, -42.6, 1300),
  region('florida', 'Florida', 28, -82, 380),
  region('california', 'California', 36.8, -119.6, 550),
  region('texas', 'Texas', 31.2, -99.3, 620),
  region('hawaii', 'Hawaii', 20.2, -156.6, 320, ['kilauea', 'mauna loa']),
  region('alaska', 'Alaska', 62.5, -152, 1100),
  region('kharg', 'Kharg Island', 29.24, 50.31, 60),
];

// Cities and facilities. Weather contracts are settled city by city, and cameras only help at this scale.
const POINTS: Place[] = [
  point('new-york', 'New York City', 40.71, -74.0, ['nyc', 'new york', 'central park', 'manhattan']),
  point('los-angeles', 'Los Angeles', 34.05, -118.24, ['port of los angeles', 'long beach'], 70),
  point('chicago', 'Chicago', 41.88, -87.63),
  point('miami', 'Miami', 25.77, -80.19),
  point('houston', 'Houston', 29.76, -95.37),
  point('austin', 'Austin', 30.27, -97.74),
  point('dallas', 'Dallas', 32.78, -96.8),
  point('denver', 'Denver', 39.74, -104.99),
  point('philadelphia', 'Philadelphia', 39.95, -75.17),
  point('boston', 'Boston', 42.36, -71.06),
  point('washington-dc', 'Washington, DC', 38.9, -77.04, ['washington dc', 'washington d.c.']),
  point('seattle', 'Seattle', 47.61, -122.33),
  point('san-francisco', 'San Francisco', 37.77, -122.42, ['bay area']),
  point('las-vegas', 'Las Vegas', 36.17, -115.14),
  point('phoenix', 'Phoenix', 33.45, -112.07),
  point('atlanta', 'Atlanta', 33.75, -84.39),
  point('new-orleans', 'New Orleans', 29.95, -90.07),
  point('london', 'London', 51.51, -0.13),
  point('paris', 'Paris', 48.86, 2.35),
  point('tokyo', 'Tokyo', 35.68, 139.69),
  point('kyiv', 'Kyiv', 50.45, 30.52, ['kiev']),
  point('moscow', 'Moscow', 55.75, 37.62, ['kremlin']),
  point('tehran', 'Tehran', 35.69, 51.39),
  point('jerusalem', 'Jerusalem', 31.77, 35.21),
  point('tel-aviv', 'Tel Aviv', 32.08, 34.78),
  point('beirut', 'Beirut', 33.89, 35.5),
  point('damascus', 'Damascus', 33.51, 36.29),
  point('taipei', 'Taipei', 25.03, 121.57),
  point('beijing', 'Beijing', 39.9, 116.4),
  point('hong-kong', 'Hong Kong', 22.32, 114.17),
  point('caracas', 'Caracas', 10.48, -66.9),
  point('havana', 'Havana', 23.11, -82.37),
  point('zaporizhzhia', 'Zaporizhzhia', 47.51, 34.59, ['zaporizhzhia nuclear']),
  point('odesa', 'Odesa', 46.48, 30.72, ['odessa']),
  point('kharkiv', 'Kharkiv', 49.99, 36.23),
  point('fordow', 'Fordow', 34.88, 50.99, ['natanz', 'isfahan nuclear']),
  point('mount-fuji', 'Mount Fuji', 35.36, 138.73),
  point('yellowstone', 'Yellowstone', 44.43, -110.59),
  point('etna', 'Mount Etna', 37.75, 14.99, ['etna']),
  point('campi-flegrei', 'Campi Flegrei', 40.83, 14.14, ['vesuvius']),
  point('reykjanes', 'Reykjanes', 63.88, -22.45, ['grindavik']),
];

const DEMONYMS: Record<string, string[]> = {
  IR: ['iranian'],
  IL: ['israeli'],
  RU: ['russian', 'putin'],
  UA: ['ukrainian', 'zelensky', 'zelenskyy'],
  CN: ['chinese', 'prc', 'xi jinping'],
  TW: ['taiwanese'],
  KP: ['north korean', 'dprk', 'kim jong un', 'north korea'],
  KR: ['south korean', 'south korea'],
  VE: ['venezuelan', 'maduro'],
  YE: ['yemeni', 'houthi', 'houthis'],
  LB: ['lebanese', 'hezbollah'],
  SY: ['syrian'],
  IN: ['indian'],
  PK: ['pakistani'],
  TR: ['turkish', 'türkiye', 'turkiye'],
  SA: ['saudi'],
  JP: ['japanese'],
  MX: ['mexican'],
  PS: ['palestinian', 'hamas'],
  CU: ['cuban'],
  US: ['u.s.', 'american', 'united states'],
  GB: ['british', 'uk', 'united kingdom', 'britain'],
  DE: ['german'],
  FR: ['french'],
  CA: ['canadian'],
  SD: ['sudanese', 'rsf'],
};

// Names that are also ordinary words or people's names. A country only counts when spelt exactly so.
const AMBIGUOUS_COUNTRIES = new Set(['chad', 'georgia', 'jordan', 'turkey', 'guinea', 'niger', 'oman', 'mali', 'togo', 'cuba', 'peru']);

// A country's footprint is unknowable from a centroid. Big countries get a wide radius, so "in Russia"
// does not exclude Vladivostok, at the price of weak evidence.
const WIDE: Record<string, number> = { RU: 3500, CN: 2200, US: 2400, CA: 2600, BR: 2200, AU: 2000, IN: 1500, KZ: 1300, DZ: 1100, SA: 1000, IR: 900, MX: 1100, ID: 2200, AR: 1700 };

const COUNTRIES: Place[] = COUNTRY_CENTROIDS.map((row) => ({
  id: `country:${row.code}`,
  name: row.country,
  lat: row.lat,
  lng: row.lng,
  radiusKm: WIDE[row.code] ?? 450,
  precision: 'country' as const,
  aliases: DEMONYMS[row.code] ?? [],
}));

export const PLACES: Place[] = [
  ...CHOKEPOINTS.map(
    (item): Place => ({
      id: `chokepoint:${item.id}`,
      name: item.name,
      lat: item.lat,
      lng: item.lng,
      radiusKm: 400,
      precision: 'point',
      aliases: CHOKEPOINT_ALIASES[item.id] ?? [],
      chokepointId: item.id,
    }),
  ),
  ...REGIONS,
  ...POINTS,
  ...COUNTRIES,
];

export const PLACE_BY_ID = new Map(PLACES.map((place) => [place.id, place]));

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// One pattern for every name, longest first, so "South China Sea" wins over "China".
const NAME_TO_PLACE = new Map<string, Place>();
for (const place of PLACES) {
  for (const name of [place.name, ...place.aliases]) {
    const key = name.toLowerCase();
    if (!NAME_TO_PLACE.has(key)) NAME_TO_PLACE.set(key, place);
  }
}
const NAMES = [...NAME_TO_PLACE.keys()].sort((a, b) => b.length - a.length);
const PATTERN = new RegExp(`(?<![A-Za-z0-9])(${NAMES.map(escape).join('|')})(?![A-Za-z0-9])`, 'gi');

export interface PlaceMention {
  place: Place;
  matched: string;
}

export function findPlaces(text: string): PlaceMention[] {
  const found = new Map<string, PlaceMention>();
  for (const match of text.matchAll(PATTERN)) {
    const matched = match[1];
    const place = NAME_TO_PLACE.get(matched.toLowerCase());
    if (!place || found.has(place.id)) continue;
    // "Jordan Peterson", "Chad" and "Turkey" the bird: ambiguous names need their capital letter, and
    // "US"/"UK" must be upper case so the pronoun "us" is not a country.
    if (place.precision === 'country') {
      const lower = matched.toLowerCase();
      if (AMBIGUOUS_COUNTRIES.has(lower) && matched[0] !== matched[0].toUpperCase()) continue;
      if (lower.length <= 2 && matched !== matched.toUpperCase()) continue;
    }
    found.set(place.id, { place, matched });
  }
  return [...found.values()];
}

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
