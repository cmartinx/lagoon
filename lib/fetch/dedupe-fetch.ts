const inFlight = new Map<string, { promise: Promise<unknown>; controller: AbortController }>();

export async function dedupeFetchJson<T>(key: string, url: string, init?: RequestInit): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) {
    return existing.promise as Promise<T>;
  }

  const controller = new AbortController();
  const promise = fetch(url, {
    ...init,
    signal: controller.signal,
  })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Fetch failed (${response.status}) for ${url}`);
      }
      return (await response.json()) as T;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, { promise, controller });
  return promise;
}

export function abortFetch(key: string): void {
  const existing = inFlight.get(key);
  if (!existing) return;
  existing.controller.abort();
  inFlight.delete(key);
}

export function abortFetches(keys: string[]): void {
  for (const key of keys) {
    abortFetch(key);
  }
}

export function abortAllFetches(): void {
  for (const { controller } of inFlight.values()) {
    controller.abort();
  }
  inFlight.clear();
}
