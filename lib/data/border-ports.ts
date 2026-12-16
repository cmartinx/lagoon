export interface BorderPort {
  id: string;
  name: string;
  state: string;
  lat: number;
  lng: number;
  aliases: string[];
}

export const BORDER_PORTS: BorderPort[] = [
  { id: 'san-ysidro', name: 'San Ysidro', state: 'CA', lat: 32.5433, lng: -117.0298, aliases: ['san ysidro', 'otay mesa', 'california'] },
  { id: 'calexico', name: 'Calexico', state: 'CA', lat: 32.6762, lng: -115.4988, aliases: ['calexico', 'california'] },
  { id: 'nogales', name: 'Nogales', state: 'AZ', lat: 31.3404, lng: -110.9343, aliases: ['nogales', 'arizona'] },
  { id: 'san-luis', name: 'San Luis', state: 'AZ', lat: 32.4869, lng: -114.7822, aliases: ['san luis', 'arizona'] },
  { id: 'el-paso', name: 'El Paso', state: 'TX', lat: 31.7592, lng: -106.485, aliases: ['el paso', 'bridge of the americas', 'texas'] },
  { id: 'del-rio', name: 'Del Rio', state: 'TX', lat: 29.3709, lng: -100.8959, aliases: ['del rio', 'texas'] },
  { id: 'laredo', name: 'Laredo', state: 'TX', lat: 27.5306, lng: -99.4803, aliases: ['laredo', 'world trade bridge', 'texas'] },
  { id: 'brownsville', name: 'Brownsville', state: 'TX', lat: 25.9017, lng: -97.4975, aliases: ['brownsville', 'texas'] },
  { id: 'hidalgo', name: 'Hidalgo', state: 'TX', lat: 26.1004, lng: -98.2636, aliases: ['hidalgo', 'pharr', 'texas'] },
  { id: 'eagle-pass', name: 'Eagle Pass', state: 'TX', lat: 28.7091, lng: -100.4995, aliases: ['eagle pass', 'texas'] },
  { id: 'detroit-windsor', name: 'Detroit-Windsor', state: 'MI', lat: 42.321, lng: -83.0425, aliases: ['detroit', 'ambassador bridge', 'michigan'] },
  { id: 'port-huron', name: 'Port Huron', state: 'MI', lat: 42.9994, lng: -82.4249, aliases: ['port huron', 'blue water bridge', 'michigan'] },
  { id: 'sault-ste-marie', name: 'Sault Ste. Marie', state: 'MI', lat: 46.4953, lng: -84.3453, aliases: ['sault ste marie', 'michigan'] },
  { id: 'buffalo-niagara', name: 'Buffalo-Niagara', state: 'NY', lat: 42.8789, lng: -78.9053, aliases: ['buffalo', 'peace bridge', 'new york'] },
  { id: 'lewiston-queenston', name: 'Lewiston-Queenston', state: 'NY', lat: 43.1605, lng: -79.0545, aliases: ['lewiston', 'queenston', 'new york'] },
  { id: 'champlain', name: 'Champlain', state: 'NY', lat: 44.9864, lng: -73.4465, aliases: ['champlain', 'new york'] },
  { id: 'sweetgrass', name: 'Sweetgrass', state: 'MT', lat: 48.9997, lng: -111.9597, aliases: ['sweetgrass', 'montana'] },
  { id: 'portal', name: 'Portal', state: 'ND', lat: 48.9956, lng: -102.5488, aliases: ['portal', 'north dakota'] },
  { id: 'pembina', name: 'Pembina', state: 'ND', lat: 48.9667, lng: -97.2416, aliases: ['pembina', 'north dakota'] },
  { id: 'international-falls', name: 'International Falls', state: 'MN', lat: 48.601, lng: -93.41, aliases: ['international falls', 'minnesota'] },
  { id: 'warroad', name: 'Warroad', state: 'MN', lat: 48.9055, lng: -95.3144, aliases: ['warroad', 'minnesota'] },
  { id: 'sumas', name: 'Sumas', state: 'WA', lat: 49.0008, lng: -122.2654, aliases: ['sumas', 'washington'] },
  { id: 'blaine-peace-arch', name: 'Blaine Peace Arch', state: 'WA', lat: 49.0017, lng: -122.7576, aliases: ['blaine', 'peace arch', 'washington'] },
  { id: 'blaine-pacific', name: 'Blaine Pacific Highway', state: 'WA', lat: 49.0011, lng: -122.736, aliases: ['pacific highway', 'blaine', 'washington'] },
  { id: 'oroville', name: 'Oroville', state: 'WA', lat: 48.9398, lng: -119.4345, aliases: ['oroville', 'washington'] },
  { id: 'point-roberts', name: 'Point Roberts', state: 'WA', lat: 49.0015, lng: -123.0781, aliases: ['point roberts', 'washington'] },
  { id: 'calais', name: 'Calais', state: 'ME', lat: 45.187, lng: -67.2796, aliases: ['calais', 'maine'] },
  { id: 'houlton', name: 'Houlton', state: 'ME', lat: 46.1262, lng: -67.8422, aliases: ['houlton', 'maine'] },
  { id: 'derby-line', name: 'Derby Line', state: 'VT', lat: 45.0064, lng: -72.1005, aliases: ['derby line', 'vermont'] },
  { id: 'highgate-springs', name: 'Highgate Springs', state: 'VT', lat: 45.0179, lng: -73.0572, aliases: ['highgate springs', 'vermont'] },
  { id: 'massena', name: 'Massena', state: 'NY', lat: 44.9446, lng: -74.8925, aliases: ['massena', 'new york'] },
  { id: 'presidio', name: 'Presidio', state: 'TX', lat: 29.5607, lng: -104.3721, aliases: ['presidio', 'texas'] },
  { id: 'columbus', name: 'Columbus', state: 'NM', lat: 31.8284, lng: -107.64, aliases: ['columbus', 'new mexico'] },
  { id: 'santa-teresa', name: 'Santa Teresa', state: 'NM', lat: 31.8522, lng: -106.6392, aliases: ['santa teresa', 'new mexico'] },
  { id: 'roma', name: 'Roma', state: 'TX', lat: 26.4067, lng: -99.0183, aliases: ['roma', 'texas'] },
  { id: 'progreso', name: 'Progreso', state: 'TX', lat: 26.0923, lng: -97.9575, aliases: ['progreso', 'texas'] },
  { id: 'andrews', name: 'Andrews', state: 'TX', lat: 25.9958, lng: -97.1589, aliases: ['andrews', 'texas'] },
  { id: 'idalgo', name: 'Calexico East', state: 'CA', lat: 32.6658, lng: -115.3882, aliases: ['calexico east', 'california'] },
];

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findBorderPortByName(name?: string | null): BorderPort | null {
  if (!name) return null;
  const normalized = normalize(name);
  if (!normalized) return null;

  for (const port of BORDER_PORTS) {
    const self = normalize(port.name);
    if (normalized.includes(self) || self.includes(normalized)) {
      return port;
    }
    if (port.aliases.some((alias) => normalized.includes(normalize(alias)))) {
      return port;
    }
  }

  return null;
}
