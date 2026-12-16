import type { CanaryComposite } from '@/lib/canary/composite';

export interface CanaryHistoryEntry {
  timestamp: string;
  score: number;
  status: CanaryComposite['status'];
}

const HISTORY_LIMIT = 7 * 24 * 12;

declare global {
  // eslint-disable-next-line no-var
  var __lagoonCanaryHistory: CanaryHistoryEntry[] | undefined;
}

function getStore(): CanaryHistoryEntry[] {
  if (!global.__lagoonCanaryHistory) {
    global.__lagoonCanaryHistory = [];
  }
  return global.__lagoonCanaryHistory;
}

export function pushCanaryHistory(entry: CanaryHistoryEntry): CanaryHistoryEntry[] {
  const store = getStore();
  store.push(entry);

  if (store.length > HISTORY_LIMIT) {
    store.splice(0, store.length - HISTORY_LIMIT);
  }

  return [...store];
}

export function getCanaryHistory(): CanaryHistoryEntry[] {
  return [...getStore()];
}
