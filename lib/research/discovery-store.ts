// The stored side of discovery: the verification criteria and their history, the locked holdout and its
// ledger of looks, mechanism notes, the last scan, and promotion of a verified finding into the hypothesis
// tracker and paper ledger. The mining and scoring themselves are pure functions in discovery.ts.

import { createHash } from 'node:crypto';

import { INSTRUMENTS, INSTRUMENT_BY_ID } from '@/lib/markets/instruments';
import { listTracked } from '@/lib/prediction/tracked';
import { getDb } from '@/lib/research/db';
import {
  DEFAULT_CRITERIA,
  buildContext,
  checkHoldout,
  findingSentence,
  normalizeCriteria,
  parseFindingKey,
  patternTriggerDays,
  rescoreFinding,
  runDiscovery,
  type Criteria,
  type DiscoveryContext,
  type DiscoveryResult,
  type Finding,
  type HoldoutResult,
  type OutcomeInput,
  type WeatherInput,
} from '@/lib/research/discovery';
import type { HypothesisSpec } from '@/lib/research/hypothesis';
import { createHypothesis, getHypothesis, runHypothesis, updateHypothesis, type Hypothesis } from '@/lib/research/hypothesis-store';
import { listSeries, loadPrices, loadSeries } from '@/lib/research/queries';
import { insertEvents, type EventRow } from '@/lib/research/recorder';
import { CITIES, CITY_BY_ID, getResearchMeta, precipSeries, refreshCityWeather, setResearchMeta, tmaxSeries, weatherCoverage, type WeatherCoverage } from '@/lib/research/weather';

const DAY_MS = 86_400_000;

// ── Criteria ─────────────────────────────────────────────────────────────────────────────────────────

export function getCriteria(): Criteria {
  const saved = getResearchMeta<Criteria>('discovery:criteria');
  return saved ? normalizeCriteria(saved.value) : DEFAULT_CRITERIA;
}

export function saveCriteria(input: unknown, now = Date.now()): Criteria {
  const criteria = normalizeCriteria(input);
  const lock = getHoldoutLock();
  // The holdout's length is part of the lock: once a scan has run, it cannot be moved.
  if (lock) criteria.holdoutMonths = lock.months;
  if (JSON.stringify(criteria) !== JSON.stringify(getCriteria())) {
    setResearchMeta('discovery:criteria', criteria, now);
    getDb().prepare('INSERT INTO discovery_criteria_log (at, criteria) VALUES (?, ?)').run(now, JSON.stringify(criteria));
  }
  return criteria;
}

export function criteriaChanges(): { count: number; lastAt: number | null } {
  const row = getDb().prepare('SELECT COUNT(*) AS count, MAX(at) AS lastAt FROM discovery_criteria_log').get() as { count: number; lastAt: number | null };
  return row;
}

// ── The locked holdout ───────────────────────────────────────────────────────────────────────────────

export interface HoldoutLock {
  start: string; // first holdout day
  months: number;
  lockedAt: number;
}

export function getHoldoutLock(): HoldoutLock | null {
  return getResearchMeta<HoldoutLock>('discovery:holdout')?.value ?? null;
}

export interface HoldoutLook {
  key: string;
  at: number;
  look: number;
  result: HoldoutResult;
}

export function holdoutLooks(): HoldoutLook[] {
  return (getDb().prepare('SELECT key, at, look, result FROM discovery_holdout_looks ORDER BY look').all() as Array<{ key: string; at: number; look: number; result: string }>).map(
    (row) => ({ key: row.key, at: row.at, look: row.look, result: JSON.parse(row.result) as HoldoutResult }),
  );
}

// ── Inputs ───────────────────────────────────────────────────────────────────────────────────────────

// Price series the search must not be pointed at. Both are front-month futures that settle against a
// monthly average and are stitched together without adjusting for the roll: their swings shrink through
// each month and jump at the turn by construction, which a calendar search "discovers" every time.
const EXCLUDED: Record<string, string> = {
  'iron-ore': 'monthly-average contract with unadjusted rolls; its calendar patterns are mechanical',
  coal: 'monthly-average contract with unadjusted rolls; its calendar patterns are mechanical',
};

export function loadDiscoveryInputs(): { outcomes: OutcomeInput[]; cities: WeatherInput[]; excluded: Array<{ label: string; reason: string }> } {
  const outcomes: OutcomeInput[] = [];
  const excluded: Array<{ label: string; reason: string }> = [];
  for (const instrument of INSTRUMENTS) {
    if (EXCLUDED[instrument.id]) {
      excluded.push({ label: instrument.name, reason: EXCLUDED[instrument.id] });
      continue;
    }
    const points = loadPrices(instrument.symbol).map((row) => ({ day: row.day, value: row.close }));
    if (points.length > 0) outcomes.push({ id: instrument.id, label: instrument.name, kind: 'price', group: instrument.group, points });
  }
  const stored = new Set(listSeries().map((row) => row.name));
  const venue = { polymarket: 'Polymarket', kalshi: 'Kalshi' } as const;
  for (const market of listTracked()) {
    if (!stored.has(market.name)) continue;
    const title = market.title.length > 70 ? `${market.title.slice(0, 69)}…` : market.title;
    outcomes.push({ id: market.name, label: `Odds: ${title} (${venue[market.venue]})`, kind: 'odds', points: loadSeries(market.name) });
  }

  const cities: WeatherInput[] = [];
  for (const city of CITIES) {
    const tmaxF = loadSeries(tmaxSeries(city.id));
    if (tmaxF.length === 0) continue;
    cities.push({ id: city.id, label: city.label, utcOffset: city.utcOffset, tmaxF, precipMm: loadSeries(precipSeries(city.id)) });
  }
  return { outcomes, cities, excluded };
}

function lastPriceDay(outcomes: OutcomeInput[]): string | null {
  // The reference market's last close, so a weekend crypto bar does not move the boundary.
  const reference = outcomes.find((outcome) => outcome.id === 'spx') ?? outcomes.find((outcome) => outcome.kind === 'price');
  return reference?.points[reference.points.length - 1]?.day ?? null;
}

function contextFor(lock: HoldoutLock, lastDay?: string): DiscoveryContext {
  return buildContext({ ...loadDiscoveryInputs(), holdoutStart: lock.start, lastDay });
}

// ── Scanning ─────────────────────────────────────────────────────────────────────────────────────────

function mechanismNotes(): Map<string, { tag: 'plausible' | 'none'; note: string }> {
  const rows = getDb().prepare('SELECT key, tag, note FROM discovery_mechanisms').all() as Array<{ key: string; tag: 'plausible' | 'none'; note: string }>;
  return new Map(rows.map((row) => [row.key, { tag: row.tag, note: row.note }]));
}

export function runScan(now = Date.now()): DiscoveryResult | string {
  const criteria = getCriteria();
  const inputs = loadDiscoveryInputs();
  const last = lastPriceDay(inputs.outcomes);
  if (!last) return 'No price history is loaded. Run the backfill first.';

  let lock = getHoldoutLock();
  if (!lock) {
    // First scan ever: seal the most recent months. From here on the search never reads them.
    const start = new Date(Date.parse(`${last}T00:00:00Z`) - Math.round(criteria.holdoutMonths * 30.44) * DAY_MS).toISOString().slice(0, 10);
    lock = { start, months: criteria.holdoutMonths, lockedAt: now };
    setResearchMeta('discovery:holdout', lock, now);
  }

  const ctx = buildContext({ ...inputs, holdoutStart: lock.start });
  const result = runDiscovery(ctx, criteria, {
    now,
    mechanisms: mechanismNotes(),
    holdoutLooks: new Map(holdoutLooks().map((look) => [look.key, look.result])),
  });
  setResearchMeta('discovery:last', result, now);
  return result;
}

export function lastScan(): DiscoveryResult | null {
  return getResearchMeta<DiscoveryResult>('discovery:last')?.value ?? null;
}

function updateStoredFinding(key: string, change: (finding: Finding) => Finding, now: number): Finding | null {
  const result = lastScan();
  if (!result) return null;
  let updated: Finding | null = null;
  result.findings = result.findings.map((finding) => {
    if (finding.key !== key) return finding;
    updated = change(finding);
    return updated;
  });
  result.candidates = result.findings.filter((finding) => finding.verdict === 'candidate').length;
  result.valid = result.findings.filter((finding) => finding.verdict === 'valid').length;
  setResearchMeta('discovery:last', result, now);
  return updated;
}

// Spend one look at the holdout on one finding. Only a finding that has passed every other required
// check may look, and its answer is final: asking again returns the recorded result.
export function lookAtHoldout(key: string, now = Date.now()): Finding | string {
  const lock = getHoldoutLock();
  const finding = lastScan()?.findings.find((item) => item.key === key);
  if (!lock || !finding) return 'Run a scan first.';

  const db = getDb();
  const existing = db.prepare('SELECT result FROM discovery_holdout_looks WHERE key = ?').get(key) as { result: string } | undefined;
  let result: HoldoutResult;
  if (existing) {
    result = JSON.parse(existing.result) as HoldoutResult;
  } else {
    if (finding.verdict !== 'candidate') return 'Only a finding that passes every other required check can be tested on the holdout.';
    const look = (db.prepare('SELECT COUNT(*) AS count FROM discovery_holdout_looks').get() as { count: number }).count + 1;
    const checked = checkHoldout(contextFor(lock), key, finding.direction, getCriteria(), look);
    if (!checked) return 'That finding could not be rebuilt from the data now in the store.';
    result = checked;
    db.prepare('INSERT INTO discovery_holdout_looks (key, at, look, result) VALUES (?, ?, ?, ?)').run(key, now, look, JSON.stringify(result));
  }
  return updateStoredFinding(key, (item) => rescoreFinding(item, { holdout: result, holdoutStart: lock.start }), now) ?? 'Run a scan first.';
}

export function setMechanism(key: string, tag: 'plausible' | 'none', note: string, now = Date.now()): Finding | string {
  const lock = getHoldoutLock();
  const parsed = parseFindingKey(key);
  if (!lock || !parsed) return 'Unknown finding.';
  const clean = note.trim().slice(0, 400);
  if (tag === 'plausible' && clean.length < 8) return 'Write the reason down in a sentence. An unexplained "plausible" is not a mechanism.';
  getDb()
    .prepare('INSERT INTO discovery_mechanisms (key, tag, note, at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET tag = excluded.tag, note = excluded.note, at = excluded.at')
    .run(`${parsed.condition}>${parsed.outcomeId}`, tag, clean, now);
  return updateStoredFinding(key, (item) => rescoreFinding(item, { mechanism: { tag, note: clean, by: 'you' }, holdoutStart: lock.start }), now) ?? 'Run a scan first.';
}

// ── Promotion ────────────────────────────────────────────────────────────────────────────────────────

export interface PromotedPattern {
  layer: string;
  key: string;
  condition: string;
  label: string;
  createdAt: number;
  hypothesisId: string | null;
}

export function listPatterns(): PromotedPattern[] {
  return getDb()
    .prepare('SELECT layer, key, condition, label, created_at AS createdAt, hypothesis_id AS hypothesisId FROM discovery_patterns ORDER BY created_at DESC')
    .all() as PromotedPattern[];
}

export function patternLabel(layer: string): string | null {
  return (getDb().prepare('SELECT label FROM discovery_patterns WHERE layer = ?').get(layer) as { label: string } | undefined)?.label ?? null;
}

// Writes the days a promoted pattern's condition held into the event store, as events of its own type.
// A day whose condition became knowable more than three days ago is filed as archived (its first-seen
// time is the moment it would have been known). Anything more recent is filed as seen now, so a paper
// trade can never start earlier than Lagoon actually had the fact. Calendar-only conditions are known
// in advance and are written up to a week ahead, timed at noon UTC on the weekday before.
export function materializePattern(pattern: Pick<PromotedPattern, 'layer' | 'condition' | 'label'>, now = Date.now()): number {
  const lock = getHoldoutLock();
  if (!lock) return 0;
  const horizon = new Date(now + 7 * DAY_MS).toISOString().slice(0, 10);
  const ctx = contextFor(lock, horizon);
  const rows: EventRow[] = [];
  for (const trigger of patternTriggerDays(pattern.condition, ctx)) {
    const archived = trigger.knownAt < now - 3 * DAY_MS;
    rows.push({
      id: `${pattern.layer}:${trigger.day}`,
      layer: pattern.layer,
      source: 'discovery',
      title: `${pattern.label} (${trigger.day})`,
      lat: null,
      lng: null,
      magnitude: null,
      eventTime: Date.parse(`${trigger.day}T12:00:00Z`),
      firstSeen: archived ? trigger.knownAt : Math.max(trigger.knownAt, now),
      backfilled: archived,
    });
  }
  return insertEvents(rows);
}

export function promoteFinding(key: string, options: { paper?: boolean; now?: number } = {}): { hypothesis: Hypothesis; events: number } | string {
  const now = options.now ?? Date.now();
  const lock = getHoldoutLock();
  const finding = lastScan()?.findings.find((item) => item.key === key);
  if (!lock || !finding) return 'Run a scan first.';
  if (finding.verdict !== 'valid') return 'Only a finding that passes every required check can be promoted.';
  if (!finding.promotable || !INSTRUMENT_BY_ID[finding.outcomeId]) return 'This finding cannot be traded by the paper ledger, so it stays watch-only.';

  const db = getDb();
  const existing = db.prepare('SELECT layer, hypothesis_id AS hypothesisId FROM discovery_patterns WHERE key = ?').get(key) as { layer: string; hypothesisId: string | null } | undefined;
  if (existing?.hypothesisId) {
    const hypothesis = getHypothesis(existing.hypothesisId);
    if (hypothesis) return 'This finding is already in the hypothesis tracker.';
  }

  const layer = existing?.layer ?? `pattern-${createHash('sha1').update(key).digest('hex').slice(0, 10)}`;
  const label = finding.conditionText;
  if (!existing) {
    db.prepare('INSERT INTO discovery_patterns (layer, key, condition, label, created_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)').run(layer, key, finding.condition, label, now, JSON.stringify(finding));
  }
  const events = materializePattern({ layer, condition: finding.condition, label }, now);

  const criteria = getCriteria();
  const spec: HypothesisSpec = {
    layer,
    instrument: finding.outcomeId,
    direction: finding.direction,
    horizonDays: finding.horizonDays,
    costBps: criteria.costBps,
    clusterDays: 0,
    // The tracker's own split is the same locked date, so its out-of-sample period is the holdout.
    splitDate: lock.start,
    liveOnly: false,
  };
  const passed = finding.checks.filter((check) => check.status === 'pass').map((check) => check.label.toLowerCase());
  const created = createHypothesis({
    title: findingSentence(finding).slice(0, 200),
    rationale: [
      `Found by the discovery scan, not written from a prior belief. ${finding.n} matching days before ${lock.start}; holdout look ${finding.holdout?.look ?? '–'}.`,
      `Checks passed: ${passed.join('; ')}.`,
      `Reason on file: ${finding.mechanism.note || 'none'}`,
    ].join('\n'),
    spec,
    now,
  });
  db.prepare('UPDATE discovery_patterns SET hypothesis_id = ? WHERE layer = ?').run(created.id, layer);
  let hypothesis = runHypothesis(created.id, now) ?? created;
  if (options.paper) hypothesis = updateHypothesis(created.id, { status: 'paper' }) ?? hypothesis;
  return { hypothesis, events };
}

// Called by the paper engine before each pass: tops up the weather that enrolled patterns depend on and
// writes any new trigger days, so the ledger sees them as fresh events.
export async function refreshPatternEvents(now = Date.now(), options: { fetchWeather?: boolean } = {}): Promise<{ patterns: number; added: number; weatherFailed: string[] }> {
  const rows = getDb()
    .prepare(
      `SELECT p.layer, p.condition, p.label FROM discovery_patterns p
       JOIN hypotheses h ON h.id = p.hypothesis_id WHERE h.status = 'paper'`,
    )
    .all() as Array<{ layer: string; condition: string; label: string }>;
  const weatherFailed: string[] = [];
  if (options.fetchWeather !== false) {
    const cities = new Set<string>();
    for (const row of rows) for (const match of row.condition.matchAll(/wx:([^:&]+):/g)) cities.add(match[1]);
    for (const id of cities) {
      const city = CITY_BY_ID[id];
      if (!city) continue;
      const outcome = await refreshCityWeather(city, { now });
      if (outcome.error) weatherFailed.push(`${city.label} (${outcome.error})`);
    }
  }
  let added = 0;
  for (const row of rows) added += materializePattern(row, now);
  return { patterns: rows.length, added, weatherFailed };
}

// ── Everything the page needs in one read ────────────────────────────────────────────────────────────

export interface DiscoveryState {
  criteria: Criteria;
  defaults: Criteria;
  criteriaChanges: { count: number; lastAt: number | null };
  lock: HoldoutLock | null;
  looks: HoldoutLook[];
  weather: WeatherCoverage[];
  promoted: PromotedPattern[];
  result: DiscoveryResult | null;
  // True when the criteria were changed after the scan on screen was run.
  stale: boolean;
}

export function discoveryState(): DiscoveryState {
  const criteria = getCriteria();
  const result = lastScan();
  return {
    criteria,
    defaults: DEFAULT_CRITERIA,
    criteriaChanges: criteriaChanges(),
    lock: getHoldoutLock(),
    looks: holdoutLooks(),
    weather: weatherCoverage(),
    promoted: listPatterns(),
    result,
    stale: result !== null && JSON.stringify(result.criteria) !== JSON.stringify(criteria),
  };
}
