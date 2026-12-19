import { CHOKEPOINTS } from '@/lib/data/trade-routes';

// News pressure on each chokepoint: how much of the world's monitored news coverage is about a threat to
// it, compared with its own recent normal. It replaces GDELT's map of geolocated reports, which GDELT
// switched off (the geo endpoint answers 404), as the tripwire behind chokepoint status.
//
// It is a count of headlines, not of incidents. A burst of commentary reads the same as an attack, GDELT's
// figures arrive a day or two behind, and the thresholds below are a first guess that has not been
// calibrated against prices.

export type NewsLevel = 'calm' | 'watch' | 'disrupted';

export interface NewsPressure {
  chokepoint: string;
  level: NewsLevel;
  ratio: number; // recent share of coverage divided by the usual share
  matched: number; // articles in the recent window
  recentDays: string[];
  baselineDays: number;
}

const THREAT = '(attack OR attacked OR seized OR missile OR drone OR blockade OR mines OR closure OR closed OR hijacked OR strike)';

const PLACE_TERMS: Record<string, string> = {
  hormuz: '("strait of hormuz" OR hormuz)',
  malacca: '("strait of malacca" OR "malacca strait")',
  suez: '("suez canal")',
  'bab-el-mandeb': '("bab el-mandeb" OR "bab al-mandab" OR "red sea shipping" OR houthi)',
  panama: '("panama canal")',
  bosphorus: '(bosphorus OR "turkish straits" OR "black sea shipping" OR "black sea grain")',
  'good-hope': '("cape of good hope")',
  gibraltar: '("strait of gibraltar")',
};

export const WATCH_RATIO = 1.75;
export const DISRUPTED_RATIO = 3;
const RECENT_DAYS = 2;
const MIN_BASELINE_DAYS = 10;
// Below this many articles the share is too jumpy to read anything into.
const MIN_MATCHED = 12;
const SPACING_MS = 6000; // GDELT asks for at most one request every five seconds

export interface TimelinePoint {
  day: string;
  matched: number;
  total: number;
}

export function parseTimeline(payload: unknown): TimelinePoint[] {
  const data = (payload as { timeline?: Array<{ data?: Array<{ date?: string; value?: number; norm?: number }> }> })?.timeline?.[0]?.data ?? [];
  const byDay = new Map<string, TimelinePoint>();
  for (const point of data) {
    const stamp = point.date ?? '';
    if (stamp.length < 8 || typeof point.value !== 'number') continue;
    const day = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
    const bucket = byDay.get(day) ?? { day, matched: 0, total: 0 };
    bucket.matched += point.value;
    bucket.total += typeof point.norm === 'number' ? point.norm : 0;
    byDay.set(day, bucket);
  }
  // Days GDELT has not counted yet come back with no total; they are missing, not quiet.
  return [...byDay.values()].filter((point) => point.total > 0).sort((a, b) => a.day.localeCompare(b.day));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function pressureFrom(chokepoint: string, points: TimelinePoint[]): NewsPressure | null {
  if (points.length < MIN_BASELINE_DAYS + RECENT_DAYS) return null;
  const recent = points.slice(-RECENT_DAYS);
  const baseline = points.slice(0, -RECENT_DAYS);
  const matched = recent.reduce((sum, point) => sum + point.matched, 0);
  const total = recent.reduce((sum, point) => sum + point.total, 0);
  const usual = median(baseline.map((point) => point.matched / point.total));
  // A chokepoint nobody normally writes about has no usual level to compare with; fall back to a floor
  // so a handful of stories cannot read as a tenfold jump.
  const floor = 2 / Math.max(1, median(baseline.map((point) => point.total)));
  const ratio = total > 0 ? matched / total / Math.max(usual, floor) : 0;
  const level: NewsLevel = matched < MIN_MATCHED ? 'calm' : ratio >= DISRUPTED_RATIO ? 'disrupted' : ratio >= WATCH_RATIO ? 'watch' : 'calm';
  return { chokepoint, level, ratio, matched, recentDays: recent.map((point) => point.day), baselineDays: baseline.length };
}

async function fetchTimeline(query: string): Promise<TimelinePoint[]> {
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?mode=timelinevolraw&format=json&timespan=30d&query=${encodeURIComponent(query)}`;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, SPACING_MS * (attempt + 1)));
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json' } });
      if (response.status === 429) throw new Error('GDELT asked us to slow down');
      if (!response.ok) throw new Error(`GDELT answered ${response.status}`);
      return parseTimeline(JSON.parse(await response.text()));
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('GDELT did not answer');
}

// One request per chokepoint, one at a time. About a minute when GDELT is answering, several when it is
// not; a chokepoint it will not answer for is reported as failed and simply has no reading this pass.
export async function fetchChokepointNews(): Promise<{ pressures: NewsPressure[]; failed: string[] }> {
  const pressures: NewsPressure[] = [];
  const failed: string[] = [];
  for (const [index, point] of CHOKEPOINTS.entries()) {
    const place = PLACE_TERMS[point.id];
    if (!place) continue;
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, SPACING_MS));
    try {
      const pressure = pressureFrom(point.id, await fetchTimeline(`${place} ${THREAT}`));
      if (pressure) pressures.push(pressure);
      else failed.push(point.id);
    } catch {
      failed.push(point.id);
    }
  }
  return { pressures, failed };
}
