// NBA player props research from a terminal. READ-ONLY on Kalshi: it reads public prices and results
// and writes Lagoon's own tables. It cannot place an order and holds no account credentials.
//
//   npm run props -- backfill            load every settled prop and game result (minutes), then pregame prices (about an hour the first time; resumes)
//   npm run props -- backfill --markets  only the first step
//   npm run props -- analyze             mine situational patterns and score each against the verification criteria
//   npm run props -- live                show tonight's props where a pattern applies
//   npm run props -- paper               one pretend-trading pass: settle finished props, open new ones for enrolled patterns
//   npm run props -- status              print the report
//
// --state=<folder> keeps the database in that folder (lagoon-props.db) instead of ./data: it is copied
// to local disk, used and copied back, with props.json and report.md written beside it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [command = 'status', ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => rest.includes(`--${name}`);

const STATE_DIR = flag('state');
const STATE_DB = STATE_DIR ? path.join(STATE_DIR, 'lagoon-props.db') : null;
if (STATE_DB) {
  const local = path.join(os.tmpdir(), `lagoon-props-${process.pid}.db`);
  if (fs.existsSync(STATE_DB)) fs.copyFileSync(STATE_DB, local);
  process.env.LAGOON_DB_PATH = local;
}

const log = (line: string) => console.log(line);

async function main() {
  const { closeDb, dbPath, getDb } = await import('@/lib/research/db');
  const history = await import('@/lib/props/history');
  const store = await import('@/lib/props/store');

  if (command === 'backfill') {
    const loaded = await history.loadMarkets(log);
    log(`Loaded ${loaded.markets} prop markets and ${loaded.games} games (${loaded.skipped} markets skipped: not an NBA team or unreadable).`);
    const times = await history.loadGameTimes({ log });
    log(`Read the start time of ${times.found} of ${times.asked} games; ${times.moved} market prices will be re-read against a corrected tip-off; ${times.hostMismatch} games name the first-listed team as host.`);
    if (!has('markets')) {
      const quotes = await history.loadPregameQuotes({ workers: Number(flag('workers') ?? 24), limit: flag('limit') ? Number(flag('limit')) : undefined, log });
      log(`Asked for ${quotes.asked} pregame prices, got ${quotes.quoted}.`);
    }
  } else if (command === 'analyze') {
    const result = store.runAnalysis();
    log(typeof result === 'string' ? result : store.reportText(store.propsState()));
  } else if (command === 'live') {
    const live = await store.refreshLive();
    log(typeof live === 'string' ? live : store.reportText(store.propsState()));
  } else if (command === 'paper') {
    const pass = await store.paperPass();
    log(JSON.stringify(pass));
  } else if (command === 'status') {
    log(store.reportText(store.propsState()));
  } else {
    log(`Unknown command "${command}".`);
    process.exitCode = 1;
  }

  if (STATE_DIR && STATE_DB) {
    const state = store.propsState();
    getDb().pragma('wal_checkpoint(TRUNCATE)');
    const local = dbPath();
    closeDb();
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.copyFileSync(local, STATE_DB);
    fs.writeFileSync(path.join(STATE_DIR, 'props.json'), JSON.stringify(state));
    fs.writeFileSync(path.join(STATE_DIR, 'report.md'), store.reportText(state));
    fs.rmSync(local, { force: true });
  } else closeDb();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
