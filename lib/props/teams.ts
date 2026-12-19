// The thirty NBA teams as Kalshi abbreviates them, with where each plays. Coordinates are the arena's
// city block, good to a kilometre or two, which is all a flight distance needs. `utc` is the standard-time
// offset; time-zone changes between two arenas are the difference of these, so daylight saving cancels
// out everywhere except Phoenix (an hour's error for part of the season, noted where it is used).

export interface Team {
  code: string;
  name: string;
  lat: number;
  lng: number;
  utc: number;
  altitudeFt: number;
}

const row = (code: string, name: string, lat: number, lng: number, utc: number, altitudeFt = 0): Team => ({ code, name, lat, lng, utc, altitudeFt });

export const TEAMS: Record<string, Team> = Object.fromEntries(
  [
    row('ATL', 'Atlanta', 33.757, -84.396, -5, 1050),
    row('BOS', 'Boston', 42.366, -71.062, -5),
    row('BKN', 'Brooklyn', 40.683, -73.975, -5),
    row('CHA', 'Charlotte', 35.225, -80.839, -5, 750),
    row('CHI', 'Chicago', 41.881, -87.674, -6, 600),
    row('CLE', 'Cleveland', 41.497, -81.688, -5, 650),
    row('DAL', 'Dallas', 32.79, -96.81, -6, 430),
    row('DEN', 'Denver', 39.749, -105.008, -7, 5280),
    row('DET', 'Detroit', 42.341, -83.055, -5, 600),
    row('GSW', 'Golden State', 37.768, -122.388, -8),
    row('HOU', 'Houston', 29.751, -95.362, -6),
    row('IND', 'Indiana', 39.764, -86.156, -5, 720),
    row('LAC', 'LA Clippers', 33.945, -118.343, -8),
    row('LAL', 'LA Lakers', 34.043, -118.267, -8),
    row('MEM', 'Memphis', 35.138, -90.051, -6),
    row('MIA', 'Miami', 25.781, -80.188, -5),
    row('MIL', 'Milwaukee', 43.045, -87.917, -6, 620),
    row('MIN', 'Minnesota', 44.979, -93.276, -6, 830),
    row('NOP', 'New Orleans', 29.949, -90.082, -6),
    row('NYK', 'New York', 40.751, -73.994, -5),
    row('OKC', 'Oklahoma City', 35.463, -97.515, -6, 1200),
    row('ORL', 'Orlando', 28.539, -81.384, -5),
    row('PHI', 'Philadelphia', 39.901, -75.172, -5),
    row('PHX', 'Phoenix', 33.446, -112.071, -7, 1090),
    row('POR', 'Portland', 45.532, -122.667, -8),
    row('SAC', 'Sacramento', 38.58, -121.5, -8),
    row('SAS', 'San Antonio', 29.427, -98.438, -6, 650),
    row('TOR', 'Toronto', 43.643, -79.379, -5),
    row('UTA', 'Utah', 40.768, -111.901, -7, 4230),
    row('WAS', 'Washington', 38.898, -77.021, -5),
  ].map((team) => [team.code, team]),
);

// Great-circle distance in miles.
export function milesBetween(a: Team, b: Team): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 3959 * 2 * Math.asin(Math.sqrt(h));
}

const MONTHS: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

// "26DEC18OKCCHA" is the game Oklahoma City at Charlotte on 18 Dec 2026: Kalshi writes the visitor
// first. That order is not documented; it is checked against tip-off hours when the history is loaded.
export function parseGameKey(key: string): { day: string; away: string; home: string } | null {
  const match = /^(\d{2})([A-Z]{3})(\d{2})([A-Z]{3})([A-Z]{3})$/.exec(key);
  if (!match || !MONTHS[match[2]]) return null;
  return { day: `20${match[1]}-${MONTHS[match[2]]}-${match[3]}`, away: match[4], home: match[5] };
}
