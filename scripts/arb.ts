// The Kalshi / Polymarket arbitrage tracker from a terminal. READ-ONLY: it reads public prices and
// writes Lagoon's own log. It cannot place an order and holds no account credentials.
//
//   npm run arb -- tick                 one pass: re-quote every tracked pair, log it, open or close opportunities
//   npm run arb -- tick --discover      also re-read every market on both venues and re-match (automatic every 6 hours)
//   npm run arb -- status               print the report
//   npm run arb -- pending              print pairs with a positive spread nobody has checked yet, with both venues' rules
//   npm run arb -- review --pair=<id> --verdict=same|wider-polymarket|wider-kalshi|different|clear --note="..." [--by=name]
//   npm run arb -- alerted --ids=1,2    record that these opportunities have been reported to a person
//
// --state=<folder> keeps the log in that folder instead of ./data: the database is copied to local disk,
// used, and copied back, with arb.json and report.md written beside it. That is how a scheduled run with
// no disk of its own carries the log from one pass to the next.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { arbPass, arbView, markAlerted, reviewPair, type ArbView, type OpportunityView, type PairView, type ReviewVerdict } from '@/lib/prediction/arb';
import { closeDb, dbPath, getDb } from '@/lib/research/db';

const [command = 'status', ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => rest.includes(`--${name}`);

const STATE_DIR = flag('state');
const STATE_DB = STATE_DIR ? path.join(STATE_DIR, 'lagoon-arb.db') : null;

const cents = (value: number | null) => (value === null ? 'n/a' : `${(value * 100).toFixed(1)}¢`);
const percent = (value: number | null) => (value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`);
const stamp = (at: number) => `${new Date(at).toISOString().slice(0, 16)}Z`;
const legs = (direction: string | null) =>
  direction === 'yes-polymarket' ? 'YES on Polymarket, NO on Kalshi' : direction === 'yes-kalshi' ? 'YES on Kalshi, NO on Polymarket' : 'no two-way quote';

function rulesLine(pair: PairView): string {
  if (pair.review) return `checked by ${pair.review.by}: ${pair.review.verdict}${pair.review.note ? ` (${pair.review.note})` : ''}`;
  return `automatic check only: ${pair.autoVerdict}${pair.autoWider ? `, ${pair.autoWider} YES is the wider bet` : ''}`;
}

function opportunityLine(item: OpportunityView): string {
  return (
    `- #${item.id} [${item.tier}] ${item.title}: ${legs(item.direction)}. Net ${cents(item.lastNet)} at last look, peak ${cents(item.peakNet)} on ` +
    `${Math.round(item.peakDepth)} contracts ($${item.peakProfit.toFixed(2)} at most). Open since ${stamp(item.openedAt)}, ${item.passes} pass${item.passes === 1 ? '' : 'es'}` +
    `${item.closedAt ? `, closed ${stamp(item.closedAt)}` : ''}.`
  );
}

function report(view: ArbView): string {
  const live = view.pairs.filter((pair) => pair.active && pair.latest);
  const byNet = [...live].sort((a, b) => (b.latest?.net ?? -9) - (a.latest?.net ?? -9));
  const lines = [
    '# Lagoon arbitrage tracker: Kalshi and Polymarket',
    '',
    "Read-only. Prices are public quotes and order books; nothing here is an order. \"Net\" is per $1 pair after both venues' trading fees.",
    '',
    `- As of: ${view.totals.lastPass ? stamp(view.totals.lastPass) : 'never run'}`,
    `- Tracked pairs: ${view.totals.tracked} (${view.totals.different} judged different bets, ${view.totals.reviewed} checked by a reader)`,
    `- Flagged now: ${view.totals.flaggedNow} (${view.totals.actionableNow} clear fees and the ${percent(view.settings.hurdle)} a year hurdle with rules checked)`,
    `- Log: ${view.totals.passes} passes, ${view.totals.quotes} quote rows${view.totals.firstPass ? `, since ${stamp(view.totals.firstPass)}` : ''}`,
  ];
  const lastPass = view.passes[0];
  if (lastPass?.errors) lines.push(`- Problems at the last pass: ${lastPass.errors}`);

  lines.push('', '## Open opportunities');
  const open = view.opportunities.filter((item) => item.closedAt === null);
  if (open.length === 0) lines.push('None.');
  for (const item of open) lines.push(opportunityLine(item));

  lines.push('', '## Widest spreads the rules allow, after fees');
  for (const pair of byNet.filter((item) => item.latest?.allowed).slice(0, 10)) {
    const q = pair.latest!;
    lines.push(
      `- ${cents(q.net)} net (${cents(q.gross)} gross)${q.fromBook ? `, ${Math.round(q.depth ?? 0)} contracts` : ', top of book only'}, ${percent(q.annualized)} a year: ` +
        `${pair.polymarket.title} / ${pair.kalshi.ticker}. ${legs(q.direction)}. Rules ${rulesLine(pair)}.`,
    );
  }

  lines.push('', '## Spreads the rules do not support');
  const blocked = byNet.filter((item) => !item.latest?.allowed && (item.latest?.gross ?? 0) > 0).slice(0, 8);
  if (blocked.length === 0) lines.push('None.');
  for (const pair of blocked) {
    const failing = pair.checks.find((check) => check.status === 'fail' || check.status === 'one-way');
    lines.push(`- ${cents(pair.latest!.gross)} gross looks free but is not: ${pair.polymarket.title} / ${pair.kalshi.ticker}. ${pair.review?.note || failing?.detail || ''}`);
  }

  lines.push('', '## Recently closed opportunities');
  const closed = view.opportunities.filter((item) => item.closedAt !== null).slice(0, 10);
  if (closed.length === 0) lines.push('None yet.');
  for (const item of closed) lines.push(opportunityLine(item));
  return `${lines.join('\n')}\n`;
}

function finish(print: boolean) {
  const view = arbView();
  const text = report(view);
  if (print) console.log(`\n${text}`);
  if (STATE_DIR && STATE_DB) {
    getDb().pragma('wal_checkpoint(TRUNCATE)');
    const local = dbPath();
    closeDb();
    fs.copyFileSync(local, STATE_DB);
    fs.writeFileSync(path.join(STATE_DIR, 'arb.json'), JSON.stringify(view));
    fs.writeFileSync(path.join(STATE_DIR, 'report.md'), text);
    console.log(`Saved to ${STATE_DIR}`);
  } else {
    closeDb();
  }
}

async function main() {
  if (STATE_DIR && STATE_DB) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const local = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lagoon-arb-')), 'lagoon-arb.db');
    if (fs.existsSync(STATE_DB)) fs.copyFileSync(STATE_DB, local);
    process.env.LAGOON_DB_PATH = local;
  }
  console.log(`Arbitrage log: ${STATE_DB ?? dbPath()}`);

  switch (command) {
    case 'tick': {
      const pass = await arbPass({ discover: has('discover') ? true : has('no-discover') ? false : 'auto' });
      console.log(
        `Pass in ${(pass.durationMs / 1000).toFixed(1)}s: ` +
          (pass.discovered ? `read ${pass.polymarketCount} Polymarket and ${pass.kalshiCount} Kalshi markets, ${pass.newPairs.length} new pair${pass.newPairs.length === 1 ? '' : 's'}; ` : '') +
          `${pass.quoted} of ${pass.pairs} pairs quoted, ${pass.books} order books read, ${pass.flagged} flagged, ${pass.opened.length} opened, ${pass.closed} closed.`,
      );
      for (const error of pass.errors) console.log(`  PROBLEM: ${error}`);
      if (pass.opened.length) {
        console.log('NEW OPPORTUNITIES:');
        for (const item of pass.opened) console.log(opportunityLine(item));
      }
      break;
    }
    case 'pending': {
      const view = arbView();
      // Games whose rules fit a template already read do not need a pair-by-pair reading.
      const wanting = view.pairs.filter((pair) => pair.active && !pair.review && !pair.autoTrusted && pair.latest && (pair.latest.gross ?? 0) > 0);
      console.log(`${wanting.length} pair${wanting.length === 1 ? '' : 's'} with a positive spread and no review.`);
      for (const pair of wanting) {
        console.log(`\n=== ${pair.id}\nGross ${cents(pair.latest!.gross)}, net ${cents(pair.latest!.net)}, ${legs(pair.latest!.direction)}. Automatic check: ${pair.autoVerdict}.`);
        for (const check of pair.checks) console.log(`  [${check.status}] ${check.name}: ${check.detail}`);
        console.log(`POLYMARKET: ${pair.polymarket.title}\n${pair.polymarket.rules ?? '(no rules text)'}\nKALSHI: ${pair.kalshi.title}\n${pair.kalshi.rules ?? '(no rules text)'}`);
      }
      finish(false);
      return;
    }
    case 'review': {
      const outcome = reviewPair({ pairId: flag('pair') ?? '', verdict: (flag('verdict') ?? '') as ReviewVerdict | 'clear', note: flag('note'), by: flag('by') });
      if (outcome !== true) throw new Error(outcome);
      console.log('Recorded. It applies from the next pass.');
      break;
    }
    case 'alerted': {
      markAlerted((flag('ids') ?? '').split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0));
      break;
    }
    case 'status':
      break;
    default:
      throw new Error(`Unknown command "${command}". See the top of scripts/arb.ts.`);
  }
  finish(true);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
