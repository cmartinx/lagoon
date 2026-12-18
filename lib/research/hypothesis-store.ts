import { nanoid } from 'nanoid';

import { INSTRUMENTS } from '@/lib/markets/instruments';
import { getDb } from '@/lib/research/db';
import { testHypothesis, type HypothesisSpec, type HypothesisTest } from '@/lib/research/hypothesis';
import { loadEvents, loadPrices } from '@/lib/research/queries';

export const STATUSES = ['untested', 'testing', 'promising', 'rejected', 'paper', 'retired'] as const;
export type HypothesisStatus = (typeof STATUSES)[number];

export interface Hypothesis {
  id: string;
  createdAt: number;
  parentId: string | null;
  title: string;
  rationale: string;
  spec: HypothesisSpec;
  status: HypothesisStatus;
  notes: string;
  runs: number;
  // Tests run across this idea and every earlier version of it. More attempts = more chances to get lucky.
  familyRuns: number;
  version: number;
  lastTest: HypothesisTest | null;
}

interface Row {
  id: string;
  created_at: number;
  parent_id: string | null;
  title: string;
  rationale: string;
  spec: string;
  status: HypothesisStatus;
  notes: string;
}

function lineage(id: string): string[] {
  const db = getDb();
  const parent = db.prepare('SELECT parent_id FROM hypotheses WHERE id = ?');
  const chain: string[] = [];
  let current: string | null = id;
  while (current && chain.length < 50) {
    chain.push(current);
    current = ((parent.get(current) as { parent_id: string | null } | undefined)?.parent_id ?? null) as string | null;
  }
  return chain;
}

function hydrate(row: Row): Hypothesis {
  const db = getDb();
  const chain = lineage(row.id);
  const count = db.prepare('SELECT COUNT(*) AS n FROM hypothesis_runs WHERE hypothesis_id = ?');
  const runs = (count.get(row.id) as { n: number }).n;
  const familyRuns = chain.reduce((total, id) => total + (count.get(id) as { n: number }).n, 0);
  const last = db
    .prepare('SELECT result FROM hypothesis_runs WHERE hypothesis_id = ? ORDER BY ran_at DESC, id DESC LIMIT 1')
    .get(row.id) as { result: string } | undefined;
  return {
    id: row.id,
    createdAt: row.created_at,
    parentId: row.parent_id,
    title: row.title,
    rationale: row.rationale,
    spec: JSON.parse(row.spec) as HypothesisSpec,
    status: row.status,
    notes: row.notes,
    runs,
    familyRuns,
    version: chain.length,
    lastTest: last ? (JSON.parse(last.result) as HypothesisTest) : null,
  };
}

export function listHypotheses(): Hypothesis[] {
  return (getDb().prepare('SELECT * FROM hypotheses ORDER BY created_at DESC').all() as Row[]).map(hydrate);
}

export function getHypothesis(id: string): Hypothesis | null {
  const row = getDb().prepare('SELECT * FROM hypotheses WHERE id = ?').get(id) as Row | undefined;
  return row ? hydrate(row) : null;
}

export function createHypothesis(input: {
  title: string;
  rationale: string;
  spec: HypothesisSpec;
  parentId?: string | null;
  now?: number;
}): Hypothesis {
  const id = nanoid(10);
  getDb()
    .prepare('INSERT INTO hypotheses (id, created_at, parent_id, title, rationale, spec, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, input.now ?? Date.now(), input.parentId ?? null, input.title, input.rationale, JSON.stringify(input.spec), 'untested', '');
  return getHypothesis(id)!;
}

// Only the verdict you hold and your notes can change. The rule itself is frozen.
export function updateHypothesis(id: string, patch: { status?: HypothesisStatus; notes?: string }): Hypothesis | null {
  const db = getDb();
  if (patch.status) db.prepare('UPDATE hypotheses SET status = ? WHERE id = ?').run(patch.status, id);
  if (patch.notes !== undefined) db.prepare('UPDATE hypotheses SET notes = ? WHERE id = ?').run(patch.notes, id);
  return getHypothesis(id);
}

export function runHypothesis(id: string, now = Date.now()): Hypothesis | null {
  const hypothesis = getHypothesis(id);
  if (!hypothesis) return null;
  const { spec } = hypothesis;
  const instrument = INSTRUMENTS.find((item) => item.id === spec.instrument);
  if (!instrument) throw new Error('Instrument no longer exists');

  const events = loadEvents({
    layer: spec.layer,
    minMagnitude: spec.minMagnitude,
    nearChokepoint: spec.near,
    includeBackfilled: !spec.liveOnly,
  });
  const result = testHypothesis(events, loadPrices(instrument.symbol), spec, hypothesis.createdAt, { now });
  const familyRuns = hypothesis.familyRuns + 1;
  if (familyRuns >= 3) {
    result.flags.push(
      `This idea has now been tested ${familyRuns} times across ${hypothesis.version} version${hypothesis.version === 1 ? '' : 's'}. Each retry is another chance for luck; demand a stronger result.`,
    );
  }

  const db = getDb();
  db.prepare('INSERT INTO hypothesis_runs (hypothesis_id, ran_at, result) VALUES (?, ?, ?)').run(id, now, JSON.stringify(result));
  if (hypothesis.status === 'untested') db.prepare("UPDATE hypotheses SET status = 'testing' WHERE id = ?").run(id);
  return getHypothesis(id);
}
