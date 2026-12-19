import { getOrchestrator } from '@/lib/orchestrator';
import { getQuotes } from '@/lib/markets/quotes';
import { refreshOddsIfDue } from '@/lib/prediction/tracked';
import { getStreams } from '@/lib/streams/live';
import { recordRecentSocial } from '@/lib/sentiment/live';

// Keeps the record growing while the server is up, even with no browser tab open.
// Without this, events are only captured when someone happens to be looking at the dashboard.

const RECORD_EVERY_MS = 5 * 60_000;
const SOURCES = ['usgs-earthquakes', 'acled', 'gdelt', 'gdacs', 'volcanoes', 'who', 'internet-outages', 'chokepoint-news'];

// Social sentiment is stored by finished day, so checking a few times a day is plenty.
const SOCIAL_EVERY_MS = 3 * 60 * 60_000;

// Paper trades fill and exit at daily closes, so an hourly look is plenty.
const PAPER_EVERY_MS = 60 * 60_000;

const state = globalThis as typeof globalThis & {
  __lagoonPaper?: ReturnType<typeof setInterval>;
  __lagoonRecorder?: ReturnType<typeof setInterval>;
  __lagoonSocial?: ReturnType<typeof setInterval>;
};

function socialTick() {
  recordRecentSocial((line) => console.log(line)).catch((error) => console.log('[LAGOON] social recorder failed —', error));
}

function paperTickSafely() {
  import('@/lib/paper/tick')
    .then(({ paperTick }) => paperTick())
    .catch((error) => console.log('[LAGOON] paper ledger pass failed —', error instanceof Error ? error.message : error));
}

async function tick() {
  const orchestrator = getOrchestrator();
  await Promise.allSettled([...SOURCES.map((sourceId) => orchestrator.ensureFresh(sourceId)), getQuotes(), getStreams(), refreshOddsIfDue()]);
}

export function startBackgroundRecorder() {
  // Dev-mode reloads re-run this module; only ever keep one timer.
  if (state.__lagoonRecorder || process.env.LAGOON_RECORDER === 'off') return;
  state.__lagoonRecorder = setInterval(() => void tick(), RECORD_EVERY_MS);
  state.__lagoonRecorder.unref?.();
  setTimeout(() => void tick(), 15_000).unref?.();
  console.log('[LAGOON] recorder: capturing events, prices and public data streams every 5 minutes (set LAGOON_RECORDER=off to disable)');

  if (process.env.LAGOON_PAPER !== 'off' && !state.__lagoonPaper) {
    state.__lagoonPaper = setInterval(paperTickSafely, PAPER_EVERY_MS);
    state.__lagoonPaper.unref?.();
    setTimeout(paperTickSafely, 90_000).unref?.();
    console.log('[LAGOON] paper ledger: checked hourly against settled daily closes (set LAGOON_PAPER=off to disable)');
  }

  if (process.env.LAGOON_SOCIAL !== 'off' && !state.__lagoonSocial) {
    state.__lagoonSocial = setInterval(socialTick, SOCIAL_EVERY_MS);
    state.__lagoonSocial.unref?.();
    setTimeout(socialTick, 60_000).unref?.();
    console.log('[LAGOON] recorder: social sentiment for finished days every 3 hours (set LAGOON_SOCIAL=off to disable)');
  }
}
