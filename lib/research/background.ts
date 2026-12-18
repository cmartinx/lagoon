import { getOrchestrator } from '@/lib/orchestrator';
import { getQuotes } from '@/lib/markets/quotes';
import { refreshOddsIfDue } from '@/lib/prediction/tracked';
import { getStreams } from '@/lib/streams/live';

// Keeps the record growing while the server is up, even with no browser tab open.
// Without this, events are only captured when someone happens to be looking at the dashboard.

const RECORD_EVERY_MS = 5 * 60_000;
const SOURCES = ['usgs-earthquakes', 'acled', 'gdelt', 'gdacs', 'volcanoes', 'who', 'internet-outages'];

const state = globalThis as typeof globalThis & { __lagoonRecorder?: ReturnType<typeof setInterval> };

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
}
