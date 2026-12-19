// The paper trading ledger from a terminal. Pretend money only: nothing here can reach a broker.
//
//   npm run paper -- tick              fetch settled closes for whatever is in play, then run one pass
//   npm run paper -- tick --record     first take one look at the event feeds (quakes, conflict, disasters),
//                                      for when no Lagoon server is running to record them
//   npm run paper -- status            print the account
//   npm run paper -- rules             list hypotheses and whether they are paper trading
//   npm run paper -- rule --title="..." --spec='{"layer":"earthquakes","minMagnitude":6.5,"instrument":"spx",
//                        "direction":"short","horizonDays":5,"costBps":10,"clusterDays":5}'
//                                      write a hypothesis down and start paper trading it from now
//   npm run paper -- order --instrument=gold --direction=long --notional=5000 [--days=5] [--note="..."]
//   npm run paper -- close --id=<trade id>
//
// --state=<folder> keeps the ledger in that folder instead of ./data: the database is copied to local disk,
// used, and copied back, with ledger.json and report.md written beside it. That is how a scheduled run with
// no disk of its own carries the ledger from one day to the next.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { INSTRUMENTS } from '@/lib/markets/instruments';
import { paperView, placeManualOrder, requestClose, type PaperView } from '@/lib/paper/ledger';
import { paperTick } from '@/lib/paper/tick';
import { closeDb, dbPath, getDb } from '@/lib/research/db';
import { parseSpec } from '@/lib/research/hypothesis';
import { createHypothesis, listHypotheses, updateHypothesis } from '@/lib/research/hypothesis-store';

for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(file);
  } catch {
    // No such file: every key is optional.
  }
}

const [command = 'status', ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => rest.includes(`--${name}`);

const STATE_DIR = flag('state');
const STATE_DB = STATE_DIR ? path.join(STATE_DIR, 'lagoon-paper.db') : null;
const EVENT_SOURCES = ['usgs-earthquakes', 'acled', 'gdelt', 'gdacs', 'volcanoes', 'who', 'internet-outages'];

const money = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value: number) => `${value >= 0 ? '+' : '-'}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function report(view: PaperView): string {
  const total = view.equity - view.account.startingCapital;
  const lines = [
    '# Lagoon paper ledger',
    '',
    'Pretend money only. Fills are at settled daily closes from delayed public prices (Yahoo Finance, Coinbase).',
    '',
    `- As of: ${new Date(view.asOf).toISOString().slice(0, 16)}Z`,
    `- Equity: ${money(view.equity)} (started with ${money(view.account.startingCapital)})`,
    `- Profit and loss: ${signed(total)} (${signed(view.realizedPnl)} closed, ${signed(view.unrealized)} open)`,
    `- Open exposure: ${money(view.exposure)} across ${view.open.length} trade${view.open.length === 1 ? '' : 's'}; ${view.pending.length} waiting for a close`,
    `- Closed trades: ${view.closed.length}`,
  ];
  if (view.lastTick?.pricesFailed) lines.push(`- No prices at the last check for: ${view.lastTick.pricesFailed}`);
  lines.push('', '## Rules');
  if (view.scores.length === 0) lines.push('None enrolled.');
  for (const score of view.scores) {
    lines.push(
      `- ${score.title}${score.endedAt ? ' (stopped)' : ''}: ${score.closed} closed, ${score.open} open, ${score.pending} waiting` +
        (score.closed ? `, mean ${((score.meanReturn ?? 0) * 100).toFixed(2)}% after costs, ${signed(score.pnl)}` : ''),
    );
  }
  lines.push('', '## Open');
  if (view.open.length === 0) lines.push('Nothing open.');
  for (const trade of view.open) {
    lines.push(`- ${trade.id} ${trade.direction} ${money(trade.notional)} ${trade.symbol} from ${Number((trade.entryPrice ?? 0).toPrecision(7))} (${trade.entryDay}): ${trade.unrealized === null ? 'not yet marked' : signed(trade.unrealized)}. ${trade.title}`);
  }
  for (const trade of view.pending) lines.push(`- ${trade.id} waiting: ${trade.direction} ${money(trade.notional)} ${trade.symbol}. ${trade.title}`);
  lines.push('', '## Latest ledger rows');
  for (const row of view.ledger.slice(0, 15)) lines.push(`- ${new Date(row.at).toISOString().slice(0, 16)}Z ${row.kind}: ${row.detail}`);
  return `${lines.join('\n')}\n`;
}

async function recordEvents() {
  const { getOrchestrator } = await import('@/lib/orchestrator');
  const orchestrator = getOrchestrator();
  const since = Date.now() - 1000;
  const known = new Set(orchestrator.getSourceIds());
  await Promise.allSettled(EVENT_SOURCES.filter((id) => known.has(id)).map((id) => orchestrator.ensureFresh(id)));
  // On its own and last: it makes one slow request per chokepoint and GDELT refuses callers in a hurry.
  await new Promise((resolve) => setTimeout(resolve, 6000));
  await orchestrator.ensureFresh('chokepoint-news');
  // The orchestrator hands results to the recorder without waiting for it; give that a moment to land.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const passes = getDb().prepare('SELECT source, seen, recorded, added FROM ingest_log WHERE at >= ? ORDER BY source').all(since) as Array<{
    source: string;
    seen: number;
    recorded: number;
    added: number;
  }>;
  const status = new Map(orchestrator.getStatus().map((source) => [source.id, source.status]));
  for (const id of [...EVENT_SOURCES, 'chokepoint-news']) {
    const pass = passes.find((row) => row.source === id);
    console.log(`  ${id.padEnd(18)} ${pass ? `${pass.seen} seen, ${pass.recorded} kept, ${pass.added} new` : `no answer (${status.get(id) ?? 'unknown'})`}`);
  }
}

async function main() {
  if (STATE_DIR && STATE_DB) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const local = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lagoon-paper-')), 'lagoon-paper.db');
    if (fs.existsSync(STATE_DB)) fs.copyFileSync(STATE_DB, local);
    process.env.LAGOON_DB_PATH = local;
  }
  console.log(`Paper ledger: ${STATE_DB ?? dbPath()}`);

  switch (command) {
    case 'tick': {
      if (has('record')) {
        console.log('Event feeds:');
        await recordEvents();
      }
      const tick = await paperTick({ fetchPrices: !has('no-prices') });
      console.log(
        `Pass: ${tick.signals} new signal${tick.signals === 1 ? '' : 's'}, ${tick.entries} opened, ${tick.exits} closed, ${tick.skipped} skipped. ` +
          `Prices in for ${tick.pricesOk.length}${tick.pricesFailed.length ? `; FAILED for ${tick.pricesFailed.join(', ')}` : ''}.`,
      );
      break;
    }
    case 'rules': {
      for (const item of listHypotheses()) console.log(`  ${item.id}  ${item.status.padEnd(9)} ${item.title}`);
      break;
    }
    case 'rule': {
      const title = (flag('title') ?? '').trim();
      if (!title) throw new Error('Give the rule a --title.');
      let raw: Record<string, unknown>;
      try {
        raw = JSON.parse(flag('spec') ?? '') as Record<string, unknown>;
      } catch {
        throw new Error('--spec must be JSON.');
      }
      // The split date only matters to backtests; a rule written here is judged on what happens next.
      const spec = parseSpec({ splitDate: new Date().toISOString().slice(0, 10), liveOnly: true, ...raw }, {
        instruments: INSTRUMENTS.map((item) => item.id),
        chokepoints: CHOKEPOINTS.map((point) => point.id),
      });
      if (typeof spec === 'string') throw new Error(spec);
      const created = createHypothesis({ title, rationale: flag('rationale') ?? '', spec });
      updateHypothesis(created.id, { status: 'paper' });
      await paperTick({ fetchPrices: false });
      console.log(`Enrolled ${created.id}: ${title}`);
      break;
    }
    case 'order': {
      const days = flag('days');
      const placed = placeManualOrder({
        instrument: flag('instrument') ?? '',
        direction: flag('direction') === 'short' ? 'short' : 'long',
        notional: Number(flag('notional')),
        horizonDays: days ? Number(days) : null,
        note: flag('note'),
      });
      if (typeof placed === 'string') throw new Error(placed);
      console.log(`Placed ${placed.id}: ${placed.direction} ${money(placed.notional)} ${placed.symbol}. It fills at the next settled close.`);
      break;
    }
    case 'close': {
      const outcome = requestClose(flag('id') ?? '');
      if (typeof outcome === 'string') throw new Error(outcome);
      console.log(outcome.status === 'cancelled' ? `Cancelled ${outcome.id}.` : `${outcome.id} leaves at the next settled close.`);
      break;
    }
    case 'status':
      break;
    default:
      throw new Error(`Unknown command "${command}". See the top of scripts/paper.ts.`);
  }

  const view = paperView();
  const text = report(view);
  console.log(`\n${text}`);

  if (STATE_DIR && STATE_DB) {
    getDb().pragma('wal_checkpoint(TRUNCATE)');
    const local = dbPath();
    closeDb();
    fs.copyFileSync(local, STATE_DB);
    fs.writeFileSync(path.join(STATE_DIR, 'ledger.json'), JSON.stringify(view, null, 2));
    fs.writeFileSync(path.join(STATE_DIR, 'report.md'), text);
    console.log(`Saved to ${STATE_DIR}`);
  } else {
    closeDb();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
