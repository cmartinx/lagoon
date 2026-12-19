// Daily weather history for a handful of cities that matter to markets, so the discovery engine can ask
// questions like "what happened on cold Mondays in London?".
//
// Two free sources, no key for either:
//   - Open-Meteo: a reanalysis archive (ERA5) with every city and no gaps, plus a forecast endpoint whose
//     "past days" cover the most recent week. This is a model's reconstruction of the weather at a grid
//     point, not a thermometer reading.
//   - NOAA GHCN-Daily: station observations, served from NOAA's public bucket. Used when Open-Meteo cannot
//     be reached. Complete and about a week behind for the US airports here; patchy and stale for stations
//     outside the US, so only US cities carry a station id.
//
// Values are stored in the shared `series` table: weather:<city>:tmax in °F and weather:<city>:precip in mm.

import { getDb } from '@/lib/research/db';
import { loadSeries } from '@/lib/research/queries';
import { upsertSeries } from '@/lib/research/recorder';

export interface City {
  id: string;
  label: string;
  lat: number;
  lng: number;
  timezone: string;
  // Standard-time offset from UTC in hours. Decides when a local day is over and its weather is known.
  utcOffset: number;
  ghcnStation?: string;
}

export const CITIES: City[] = [
  { id: 'london', label: 'London', lat: 51.5074, lng: -0.1278, timezone: 'Europe/London', utcOffset: 0 },
  { id: 'frankfurt', label: 'Frankfurt', lat: 50.1109, lng: 8.6821, timezone: 'Europe/Berlin', utcOffset: 1 },
  { id: 'new-york', label: 'New York', lat: 40.7789, lng: -73.9692, timezone: 'America/New_York', utcOffset: -5, ghcnStation: 'USW00094728' },
  { id: 'chicago', label: 'Chicago', lat: 41.9603, lng: -87.9317, timezone: 'America/Chicago', utcOffset: -6, ghcnStation: 'USW00094846' },
  { id: 'houston', label: 'Houston', lat: 29.9844, lng: -95.3608, timezone: 'America/Chicago', utcOffset: -6, ghcnStation: 'USW00012960' },
  { id: 'tokyo', label: 'Tokyo', lat: 35.6895, lng: 139.6917, timezone: 'Asia/Tokyo', utcOffset: 9 },
  { id: 'singapore', label: 'Singapore', lat: 1.3521, lng: 103.8198, timezone: 'Asia/Singapore', utcOffset: 8 },
];

export const CITY_BY_ID = Object.fromEntries(CITIES.map((city) => [city.id, city])) as Record<string, City>;

export type WeatherSource = 'open-meteo' | 'noaa-ghcn';

export const WEATHER_SOURCE_LABELS: Record<WeatherSource, string> = {
  'open-meteo': 'Open-Meteo (reanalysis model)',
  'noaa-ghcn': 'NOAA GHCN-Daily (airport station)',
};

export interface WeatherDay {
  day: string;
  tmaxF: number | null;
  precipMm: number | null;
}

export const tmaxSeries = (cityId: string) => `weather:${cityId}:tmax`;
export const precipSeries = (cityId: string) => `weather:${cityId}:precip`;

const cToF = (celsius: number) => (celsius * 9) / 5 + 32;
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Lagoon dashboard)', Accept: 'application/json,text/csv' };

interface OpenMeteoDaily {
  daily?: { time?: string[]; temperature_2m_max?: Array<number | null>; precipitation_sum?: Array<number | null> };
  reason?: string;
}

export function parseOpenMeteo(payload: OpenMeteoDaily): WeatherDay[] {
  const days = payload.daily?.time ?? [];
  const tmax = payload.daily?.temperature_2m_max ?? [];
  const precip = payload.daily?.precipitation_sum ?? [];
  return days.map((day, index) => ({
    day,
    tmaxF: typeof tmax[index] === 'number' && Number.isFinite(tmax[index]) ? (tmax[index] as number) : null,
    precipMm: typeof precip[index] === 'number' && Number.isFinite(precip[index]) ? (precip[index] as number) : null,
  }));
}

async function openMeteo(url: string): Promise<WeatherDay[]> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: HEADERS });
  if (!response.ok) throw new Error(`Open-Meteo answered ${response.status}`);
  const payload = (await response.json()) as OpenMeteoDaily;
  const rows = parseOpenMeteo(payload);
  if (rows.length === 0) throw new Error(payload.reason ?? 'Open-Meteo returned no days');
  return rows;
}

// The archive runs about five days behind; the forecast endpoint's past days fill the gap. Today and
// anything later is dropped: an unfinished day's high is not yet a fact.
export async function fetchOpenMeteo(city: City, startDay: string, now = Date.now()): Promise<WeatherDay[]> {
  const today = new Date(now + city.utcOffset * 3_600_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const common = `latitude=${city.lat}&longitude=${city.lng}&daily=temperature_2m_max,precipitation_sum&temperature_unit=fahrenheit&timezone=${encodeURIComponent(city.timezone)}`;
  const byDay = new Map<string, WeatherDay>();

  if (startDay <= yesterday) {
    const archive = await openMeteo(`https://archive-api.open-meteo.com/v1/archive?${common}&start_date=${startDay}&end_date=${yesterday}`);
    for (const row of archive) if (row.tmaxF !== null) byDay.set(row.day, row);
  }
  try {
    const recent = await openMeteo(`https://api.open-meteo.com/v1/forecast?${common}&past_days=14&forecast_days=1`);
    for (const row of recent) if (row.tmaxF !== null && row.day >= startDay && row.day <= yesterday && !byDay.has(row.day)) byDay.set(row.day, row);
  } catch (error) {
    // The archive alone is still a usable history; it just ends a few days earlier.
    if (byDay.size === 0) throw error;
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// One line per station, day and element: ID,YYYYMMDD,ELEMENT,VALUE,M_FLAG,Q_FLAG,S_FLAG,OBS_TIME.
// Temperatures are tenths of °C and precipitation tenths of mm. A non-empty Q_FLAG means the reading
// failed NOAA's quality checks and is skipped.
export function parseGhcnCsv(text: string, startDay: string): WeatherDay[] {
  const start = startDay.replaceAll('-', '');
  const byDay = new Map<string, WeatherDay>();
  for (const line of text.split('\n')) {
    const parts = line.split(',');
    if (parts.length < 6) continue;
    const [, date, element, raw, , quality] = parts;
    if (date < start || (element !== 'TMAX' && element !== 'PRCP') || quality) continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value === -9999) continue;
    const day = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    const row = byDay.get(day) ?? { day, tmaxF: null, precipMm: null };
    if (element === 'TMAX') row.tmaxF = Math.round(cToF(value / 10) * 10) / 10;
    else row.precipMm = value / 10;
    byDay.set(day, row);
  }
  return [...byDay.values()].filter((row) => row.tmaxF !== null).sort((a, b) => a.day.localeCompare(b.day));
}

export async function fetchGhcn(city: City, startDay: string): Promise<WeatherDay[]> {
  if (!city.ghcnStation) throw new Error(`No NOAA station is configured for ${city.label}`);
  const response = await fetch(`https://noaa-ghcn-pds.s3.amazonaws.com/csv/by_station/${city.ghcnStation}.csv`, {
    signal: AbortSignal.timeout(120_000),
    headers: HEADERS,
  });
  if (!response.ok) throw new Error(`NOAA answered ${response.status}`);
  const rows = parseGhcnCsv(await response.text(), startDay);
  if (rows.length === 0) throw new Error('NOAA returned no days');
  return rows;
}

export interface WeatherCoverage {
  city: string;
  label: string;
  source: WeatherSource | null;
  days: number;
  from: string | null;
  to: string | null;
  fetchedAt: number | null;
  error?: string;
}

function setMeta(key: string, value: unknown, now: number) {
  getDb()
    .prepare('INSERT INTO research_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, JSON.stringify(value), now);
}

function getMeta<T>(key: string): { value: T; updatedAt: number } | null {
  const row = getDb().prepare('SELECT value, updated_at AS updatedAt FROM research_meta WHERE key = ?').get(key) as { value: string; updatedAt: number } | undefined;
  return row ? { value: JSON.parse(row.value) as T, updatedAt: row.updatedAt } : null;
}

export function weatherCoverage(): WeatherCoverage[] {
  return CITIES.map((city) => {
    const points = loadSeries(tmaxSeries(city.id));
    const meta = getMeta<{ source: WeatherSource }>(`weather:${city.id}`);
    return {
      city: city.id,
      label: city.label,
      source: points.length > 0 ? (meta?.value.source ?? null) : null,
      days: points.length,
      from: points[0]?.day ?? null,
      to: points[points.length - 1]?.day ?? null,
      fetchedAt: meta?.updatedAt ?? null,
    };
  });
}

// Loads or tops up one city. A city keeps the source it started with, so a history never mixes a model's
// reconstruction with a station's readings. Naming another source in `sources` starts the city over on it.
export async function refreshCityWeather(
  city: City,
  options: { years?: number; now?: number; sources?: WeatherSource[] } = {},
): Promise<WeatherCoverage> {
  const now = options.now ?? Date.now();
  const existing = loadSeries(tmaxSeries(city.id));
  const meta = getMeta<{ source: WeatherSource }>(`weather:${city.id}`);
  const fullStart = new Date(now - (options.years ?? 8) * 365.25 * 86_400_000).toISOString().slice(0, 10);
  const lastDay = existing[existing.length - 1]?.day;
  // Re-read the last ten days on a top-up: both sources revise their most recent values.
  const topUpStart = lastDay ? new Date(Date.parse(`${lastDay}T00:00:00Z`) - 10 * 86_400_000).toISOString().slice(0, 10) : fullStart;

  const preferred: WeatherSource[] = options.sources ?? (meta && existing.length > 0 ? [meta.value.source] : ['open-meteo', 'noaa-ghcn']);
  let lastError = 'no source available';
  for (const source of preferred) {
    if (source === 'noaa-ghcn' && !city.ghcnStation) continue;
    try {
      const sameSource = meta?.value.source === source && existing.length > 0;
      const start = sameSource ? topUpStart : fullStart;
      const rows = source === 'open-meteo' ? await fetchOpenMeteo(city, start, now) : await fetchGhcn(city, start);
      if (!sameSource && existing.length > 0) {
        getDb().prepare('DELETE FROM series WHERE name IN (?, ?)').run(tmaxSeries(city.id), precipSeries(city.id));
      }
      upsertSeries(tmaxSeries(city.id), rows.flatMap((row) => (row.tmaxF === null ? [] : [{ day: row.day, value: row.tmaxF }])));
      upsertSeries(precipSeries(city.id), rows.flatMap((row) => (row.precipMm === null ? [] : [{ day: row.day, value: row.precipMm }])));
      setMeta(`weather:${city.id}`, { source }, now);
      return weatherCoverage().find((row) => row.city === city.id)!;
    } catch (error) {
      lastError = `${WEATHER_SOURCE_LABELS[source]}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  return { ...weatherCoverage().find((row) => row.city === city.id)!, error: lastError };
}

export async function refreshWeather(options: { years?: number; now?: number; cities?: string[] } = {}): Promise<WeatherCoverage[]> {
  const out: WeatherCoverage[] = [];
  for (const city of CITIES) {
    if (options.cities && !options.cities.includes(city.id)) continue;
    out.push(await refreshCityWeather(city, options));
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return out;
}

export { getMeta as getResearchMeta, setMeta as setResearchMeta };
