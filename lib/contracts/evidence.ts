import { getCameraCatalog } from '@/lib/cameras/catalog';
import type { CameraItem, EventItem, HeadlineItem } from '@/lib/contracts/score';
import { criterionTerms } from '@/lib/contracts/score';
import type { ContractProfile } from '@/lib/contracts/profile';
import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { getOrchestrator } from '@/lib/orchestrator';
import { getDb } from '@/lib/research/db';

// Collecting the candidates: everything Lagoon currently holds that could be linked to a contract.
// Nothing here judges relevance; that is score.ts. Every reader reports what it could not get, so the
// page can say which inputs were empty rather than implying there was nothing to find.

export interface Gathered<T> {
  items: T[];
  notes: string[];
}

const LAYER_SOURCE: Record<string, string> = {
  earthquakes: 'usgs-earthquakes',
  conflicts: 'acled',
  'gdelt-conflict': 'gdelt',
  'gdelt-unrest': 'gdelt',
  'gdelt-disaster': 'gdelt',
  'gdelt-breaking': 'gdelt',
  volcanoes: 'volcanoes',
  'gdacs-disasters': 'gdacs',
  'weather-alerts': 'weather-alerts',
  outbreaks: 'who',
  'internet-outages': 'internet-outages',
  'chokepoint-news': 'chokepoint-news',
  fires: 'nasa-firms',
  jamming: 'jamming',
  faa: 'faa',
};

// Layers that are discrete happenings. Flights, vessels, cameras and fixed infrastructure are not events.
export const EVENT_LAYERS = new Set([...Object.keys(LAYER_SOURCE), 'radiation', 'chokepoint-status']);

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([work.catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))]);
}

function parseTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function featureToItem(feature: GeoJSON.Feature, now: number): EventItem | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const layer = String(props.layerId ?? '');
  if (!EVENT_LAYERS.has(layer) || feature.geometry?.type !== 'Point') return null;
  // The volcano feed carries the whole catalogue; only a raised alert is an event.
  if (layer === 'volcanoes' && !['ADVISORY', 'WATCH', 'WARNING'].includes(String(props.alertLevel ?? '').toUpperCase())) return null;
  const [lng, lat] = feature.geometry.coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const rawId = feature.id ?? props.id ?? props.url ?? props.title;
  if (rawId === undefined || rawId === null || rawId === '') return null;
  const magnitude = typeof props.magnitude === 'number' ? props.magnitude : typeof props.mag === 'number' ? props.mag : null;
  const url = [props.url, props.articleUrl, props.sourceUrl, props.link].find((value) => typeof value === 'string' && /^https:\/\//.test(value));
  return {
    id: `${layer}:${String(rawId)}`.slice(0, 300),
    layer,
    title: String(props.title ?? props.place ?? props.name ?? props.eventType ?? layer).slice(0, 300),
    lat,
    lng,
    magnitude,
    time: Math.min(parseTime(props.time) ?? parseTime(props.timestamp) ?? parseTime(props.date) ?? parseTime(props.updated) ?? now, now),
    sample: Boolean(props.sample) || props.sourceId === 'conflicts-static',
    url: url as string | undefined,
  };
}

const STORE_DAYS = 60;

function storedEvents(layers: string[], now: number): Gathered<EventItem> {
  const notes: string[] = [];
  const items: EventItem[] = [];
  try {
    const db = getDb();
    const since = now - STORE_DAYS * 86_400_000;
    const wanted = layers.filter((layer) => layer !== 'chokepoint-status');
    if (wanted.length > 0) {
      const rows = db
        .prepare(
          `SELECT id, layer, title, lat, lng, magnitude, event_time AS time FROM events
           WHERE event_time >= ? AND layer IN (${wanted.map(() => '?').join(',')})
           ORDER BY event_time DESC LIMIT 4000`,
        )
        .all(since, ...wanted) as Array<Omit<EventItem, 'sample' | 'url'>>;
      items.push(...rows);
    }
    if (layers.includes('chokepoint-status')) {
      const rows = db
        .prepare("SELECT id, chokepoint, level, score, at FROM chokepoint_status WHERE at >= ? AND level != 'calm' ORDER BY at DESC LIMIT 200")
        .all(since) as Array<{ id: number; chokepoint: string; level: string; score: number; at: number }>;
      for (const row of rows) {
        const point = CHOKEPOINTS.find((item) => item.id === row.chokepoint);
        if (!point) continue;
        items.push({ id: `chokepoint-status:${row.id}`, layer: 'chokepoint-status', title: `${point.name} moved to ${row.level}`, lat: point.lat, lng: point.lng, magnitude: row.score, time: row.at });
      }
    }
    if (items.length === 0) notes.push(`The event log holds nothing of these kinds from the last ${STORE_DAYS} days.`);
  } catch (error) {
    notes.push(`The event log could not be read (${error instanceof Error ? error.message : 'unknown error'}).`);
  }
  return { items, notes };
}

// For an earthquake contract the live map feed is not enough: it holds a day or a week, and the contract
// may run for a month or a year. USGS publishes its whole catalogue, which is also what the venues settle
// on, so ask it for everything in the contract's window that is near the bar.
const quakes = new Map<string, { at: number; items: EventItem[] }>();

async function usgsCatalogue(profile: ContractProfile, now: number): Promise<EventItem[]> {
  const bar = profile.threshold?.kind === 'magnitude' ? profile.threshold.value : 6;
  const floor = Math.max(4.5, bar - 1);
  const start = Math.max(profile.window.from ?? 0, now - 120 * 86_400_000);
  const key = `${floor}:${new Date(start).toISOString().slice(0, 10)}`;
  const cached = quakes.get(key);
  if (cached && now - cached.at < 5 * 60_000) return cached.items;
  const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time&limit=2000&minmagnitude=${floor}&starttime=${new Date(start).toISOString().slice(0, 19)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`USGS answered ${response.status}`);
  const payload = (await response.json()) as { features?: Array<{ id?: string; properties?: { mag?: number; place?: string; time?: number; url?: string }; geometry?: { coordinates?: number[] } }> };
  const items: EventItem[] = [];
  for (const feature of payload.features ?? []) {
    const [lng, lat] = feature.geometry?.coordinates ?? [];
    const props = feature.properties ?? {};
    if (!feature.id || typeof props.mag !== 'number' || typeof props.time !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    items.push({ id: `earthquakes:${feature.id}`, layer: 'earthquakes', title: `M${props.mag.toFixed(1)} ${props.place ?? 'earthquake'}`, lat, lng, magnitude: props.mag, time: props.time, url: props.url });
  }
  quakes.set(key, { at: now, items });
  if (quakes.size > 40) quakes.delete(quakes.keys().next().value as string);
  return items;
}

// Events of the kinds this contract cares about: what is live on the map now, plus the last two months
// from the event log.
export async function gatherEvents(profile: ContractProfile, now = Date.now()): Promise<Gathered<EventItem>> {
  const layers = new Set<string>();
  for (const entry of profile.concepts) for (const layer of [...entry.concept.measures, ...entry.concept.drives]) layers.add(layer);
  // A contract about a specific place also gets whatever else is happening there, as context.
  if (profile.places.some((entry) => entry.place.precision !== 'country')) for (const layer of EVENT_LAYERS) layers.add(layer);
  if (layers.size === 0) return { items: [], notes: [] };

  const orchestrator = getOrchestrator();
  const sources = [...new Set([...layers].map((layer) => LAYER_SOURCE[layer]).filter(Boolean))];
  const notes: string[] = [];
  const wantsQuakes = profile.concepts.some((entry) => entry.concept.id === 'earthquake');
  const [, catalogue] = await Promise.all([
    withTimeout(Promise.all(sources.map((source) => orchestrator.ensureFresh(source))), 9_000),
    wantsQuakes
      ? usgsCatalogue(profile, now).catch((error: unknown) => {
          notes.push(`The USGS catalogue could not be read (${error instanceof Error ? error.message : 'unknown error'}).`);
          return [] as EventItem[];
        })
      : Promise.resolve([] as EventItem[]),
  ]);

  const silent = sources.filter((source) => !orchestrator.getData(source));
  if (silent.length > 0) notes.push(`No live reading from: ${silent.join(', ')}.`);

  const byId = new Map<string, EventItem>();
  for (const source of sources) {
    for (const feature of orchestrator.getData(source)?.geoFeatures?.features ?? []) {
      const item = featureToItem(feature, now);
      if (item && layers.has(item.layer)) byId.set(item.id, item);
    }
  }
  // The catalogue's version of a quake is the settled one; it replaces the live feed's.
  for (const item of catalogue) {
    for (const [id, existing] of byId) if (existing.layer === 'earthquakes' && id.endsWith(item.id.slice('earthquakes:'.length))) byId.delete(id);
    byId.set(item.id, item);
  }
  const stored = storedEvents([...layers], now);
  for (const item of stored.items) if (!byId.has(item.id)) byId.set(item.id, item);
  return { items: [...byId.values()], notes: [...notes, ...stored.notes] };
}

// ── Headlines ───────────────────────────────────────────────────────────────────────────────────────

interface RssRow {
  title?: string;
  source?: string;
  link?: string;
  pubDate?: string;
}
interface GdeltRow {
  id?: string;
  title?: string;
  url?: string;
  source?: string;
  timestamp?: string;
}

function gdeltQuote(term: string): string {
  const clean = term.replace(/["()]/g, '').trim();
  return /\s|-/.test(clean) ? `"${clean}"` : clean;
}

// A search built from the contract itself: who or where it is about, and the words of its test.
export function newsQuery(profile: ContractProfile): string | null {
  const subjects = [...profile.actors, ...profile.places.map((entry) => entry.place.name)].filter((term) => term.length >= 4).slice(0, 4);
  const test = criterionTerms(profile).filter((term) => term.length >= 4).slice(0, 6);
  if (subjects.length === 0 && test.length < 2) return null;
  const group = (terms: string[]) => (terms.length === 1 ? gdeltQuote(terms[0]) : `(${terms.map(gdeltQuote).join(' OR ')})`);
  const parts = subjects.length > 0 ? [group(subjects), ...(test.length > 0 ? [group(test)] : [])] : [group(test.slice(0, 3))];
  return `${parts.join(' ')} sourcelang:english`;
}

const searches = new Map<string, { at: number; rows: HeadlineItem[] }>();
const gate = globalThis as typeof globalThis & { __lagoonGdeltNext?: number };

function compactTime(raw: string): number {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length < 14) return Date.parse(raw) || 0;
  return Date.parse(`${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}T${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}Z`) || 0;
}

async function searchGdelt(query: string): Promise<HeadlineItem[]> {
  const cached = searches.get(query);
  if (cached && Date.now() - cached.at < 15 * 60_000) return cached.rows;
  // GDELT asks for one request every five seconds; a second contract page waits its turn or goes without.
  const now = Date.now();
  const wait = Math.max(0, (gate.__lagoonGdeltNext ?? 0) - now);
  if (wait > 4_000) throw new Error('search is busy; reload in a few seconds');
  gate.__lagoonGdeltNext = now + wait + 5_500;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));

  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&timespan=7d&maxrecords=75&sort=datedesc`;
  const response = await fetch(url, { signal: AbortSignal.timeout(9_000), headers: { 'User-Agent': 'Mozilla/5.0 (Lagoon dashboard)', Accept: 'application/json' } });
  if (!response.ok) throw new Error(`GDELT answered ${response.status}`);
  const text = await response.text();
  // GDELT reports a malformed or rate-limited query as plain text with a 200.
  if (!text.trim().startsWith('{')) throw new Error(text.trim().slice(0, 80) || 'GDELT returned nothing');
  const payload = JSON.parse(text) as { articles?: Array<{ title?: string; url?: string; domain?: string; seendate?: string }> };
  const rows = (payload.articles ?? [])
    .filter((article) => article.title && article.url)
    .map((article) => ({ id: `gdelt:${article.url}`, title: String(article.title).trim(), source: article.domain ?? 'GDELT', url: article.url, time: compactTime(article.seendate ?? '') }));
  searches.set(query, { at: Date.now(), rows });
  if (searches.size > 200) searches.delete(searches.keys().next().value as string);
  return rows;
}

// Headlines already loaded for the dashboard, plus one search aimed at this contract.
export async function gatherHeadlines(profile: ContractProfile): Promise<Gathered<HeadlineItem> & { query: string | null }> {
  const orchestrator = getOrchestrator();
  const query = newsQuery(profile);
  const notes: string[] = [];
  // The search aimed at this contract runs alongside the general feeds, so a slow feed costs no extra wait.
  const [, searched] = await Promise.all([
    withTimeout(Promise.all([orchestrator.ensureFresh('rss-feeds'), orchestrator.ensureFresh('gdelt')]), 8_000),
    query
      ? searchGdelt(query).catch((error: unknown) => {
          notes.push(`The news search for this contract failed (${error instanceof Error ? error.message : 'unknown error'}).`);
          return [] as HeadlineItem[];
        })
      : Promise.resolve([] as HeadlineItem[]),
  ]);
  const rows: HeadlineItem[] = [];

  const rss = orchestrator.getData('rss-feeds')?.data as RssRow[] | undefined;
  const gdelt = orchestrator.getData('gdelt')?.data as GdeltRow[] | undefined;
  if (!Array.isArray(rss) || rss.length === 0) notes.push('The news feeds returned nothing.');
  for (const [index, item] of (Array.isArray(rss) ? rss : []).entries()) {
    if (item.title) rows.push({ id: `rss:${item.link ?? index}`, title: item.title, source: item.source ?? 'RSS', url: item.link, time: Date.parse(item.pubDate ?? '') || 0 });
  }
  for (const [index, item] of (Array.isArray(gdelt) ? gdelt : []).entries()) {
    if (item.title) rows.push({ id: `gdelt:${item.url ?? index}`, title: item.title, source: item.source ?? 'GDELT', url: item.url, time: Date.parse(item.timestamp ?? '') || 0 });
  }

  rows.push(...searched);

  const seen = new Set<string>();
  const items = rows.filter((row) => {
    const key = row.title.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { items, notes, query };
}

// ── Cameras ─────────────────────────────────────────────────────────────────────────────────────────

export async function gatherCameras(profile: ContractProfile): Promise<Gathered<CameraItem>> {
  // Cameras only matter for a specific place; skip the catalogue otherwise.
  if (!profile.places.some((entry) => entry.place.precision !== 'country')) return { items: [], notes: [] };
  const cameras = await withTimeout(getCameraCatalog(), 12_000);
  if (!cameras || cameras.length === 0) return { items: [], notes: ['The camera catalogue returned nothing.'] };
  return { items: cameras.map((camera) => ({ id: camera.id, name: camera.name, lat: camera.lat, lng: camera.lng, source: camera.source, imageUrl: camera.imageUrl })), notes: [] };
}
