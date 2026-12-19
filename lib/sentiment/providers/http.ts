// Shared fetch helper for social providers: JSON, a timeout, and an error that keeps the status code.

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function getJson<T>(url: string, headers: Record<string, string> = {}, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: { Accept: 'application/json', 'User-Agent': 'Lagoon research', ...headers },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new HttpError(response.status, `${response.status} ${response.statusText} ${body.slice(0, 200)}`.trim());
  }
  return (await response.json()) as T;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
