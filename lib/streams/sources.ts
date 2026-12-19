import { EIA_ROUTES } from '@/lib/streams/catalog';

// Readers for each public source. They return observations under the date the source gives them
// (the period described); shifting to the day of publication happens in the catalogue.

export interface Observation {
  day: string;
  value: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}/;
const AGENT = 'Mozilla/5.0 (Lagoon dashboard)';

async function get(url: string, accept: string, timeoutMs: number): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': AGENT, Accept: accept } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim());
  return response;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '' || value.trim() === '.') return null;
  const parsed = Number(value.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

// ── FRED ────────────────────────────────────────────────────────────────────────────────────────
// With FRED_API_KEY the official API is used. Without one, the public chart download that backs
// every "Download CSV" button on fred.stlouisfed.org; it needs no key but carries no promise either.
// That download sits behind a rate limiter that answers "403 Access Denied" to requests arriving
// close together, so keyless callers should space their requests (FRED_PUBLIC_SPACING_MS) and this
// reader waits and retries when refused. Asking for several series at once returns a zip, not a CSV.

export const FRED_PUBLIC_SPACING_MS = 2500;
// A live five-year load still saw refusals after waits of 3 and 8 seconds, so back off further.
const FRED_RETRY_WAITS_MS = [5000, 15_000, 40_000];

export function fredKeyed(): boolean {
  return Boolean(process.env.FRED_API_KEY);
}

export function parseFredCsv(text: string): Observation[] {
  const out: Observation[] = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const [day, raw] = line.split(',');
    const value = toNumber(raw);
    if (day && DAY.test(day) && value !== null) out.push({ day: day.slice(0, 10), value });
  }
  return out;
}

export async function fetchFred(code: string, start: string, timeoutMs = 20_000): Promise<Observation[]> {
  const key = process.env.FRED_API_KEY;
  if (key) {
    const url =
      'https://api.stlouisfed.org/fred/series/observations?file_type=json' +
      `&series_id=${encodeURIComponent(code)}&observation_start=${start}&api_key=${encodeURIComponent(key)}`;
    const payload = (await (await get(url, 'application/json', timeoutMs)).json()) as {
      observations?: Array<{ date?: string; value?: string }>;
    };
    const out: Observation[] = [];
    for (const row of payload.observations ?? []) {
      const value = toNumber(row.value);
      if (row.date && DAY.test(row.date) && value !== null) out.push({ day: row.date.slice(0, 10), value });
    }
    return out;
  }

  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(code)}&cosd=${start}`;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const text = await (await get(url, 'text/csv,*/*', timeoutMs)).text();
      // Anything that is not the expected two-column file (an error page, a zip) is a failure.
      if (!/^\s*observation_date,|^\s*DATE,/i.test(text)) throw new Error('not a data file');
      return parseFredCsv(text);
    } catch (error) {
      // Refusals and dropped connections both clear with a pause; a wrong series id does not.
      const refused = error instanceof Error && /^(403|429|5\d\d)\b|fetch failed|timeout/i.test(error.message);
      if (!refused || attempt >= FRED_RETRY_WAITS_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, FRED_RETRY_WAITS_MS[attempt]));
    }
  }
}

// ── CFTC Commitments of Traders ─────────────────────────────────────────────────────────────────
// The legacy futures-only report from the CFTC's public reporting site (Socrata; no key). The figure
// kept is the classic one: large speculators' net position as a share of open interest.

export interface CotRow {
  code: string;
  day: string; // the Tuesday the positions were measured
  market: string;
  openInterest: number;
  netPct: number;
}

export function parseCotRows(rows: Array<Record<string, unknown>>): CotRow[] {
  const out: CotRow[] = [];
  for (const row of rows) {
    const day = String(row.report_date_as_yyyy_mm_dd ?? '');
    const openInterest = toNumber(row.open_interest_all);
    const long = toNumber(row.noncomm_positions_long_all);
    const short = toNumber(row.noncomm_positions_short_all);
    const code = String(row.cftc_contract_market_code ?? '').trim();
    if (!code || !DAY.test(day) || openInterest === null || long === null || short === null || openInterest <= 0) continue;
    out.push({
      code,
      day: day.slice(0, 10),
      market: String(row.market_and_exchange_names ?? ''),
      openInterest,
      netPct: ((long - short) / openInterest) * 100,
    });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

export async function fetchCot(codes: string[], start: string, timeoutMs = 45_000): Promise<Map<string, CotRow[]>> {
  const safe = codes.filter((code) => /^[0-9A-Z]{4,8}$/.test(code));
  const byCode = new Map<string, CotRow[]>(safe.map((code) => [code, []]));
  if (safe.length === 0) return byCode;

  const where = `cftc_contract_market_code in(${safe.map((code) => `'${code}'`).join(',')}) AND report_date_as_yyyy_mm_dd >= '${start}T00:00:00'`;
  const url =
    'https://publicreporting.cftc.gov/resource/6dca-aqww.json' +
    '?$select=cftc_contract_market_code,report_date_as_yyyy_mm_dd,market_and_exchange_names,open_interest_all,noncomm_positions_long_all,noncomm_positions_short_all' +
    `&$where=${encodeURIComponent(where)}&$order=report_date_as_yyyy_mm_dd&$limit=50000`;
  const rows = (await (await get(url, 'application/json', timeoutMs)).json()) as Array<Record<string, unknown>>;
  for (const row of parseCotRows(Array.isArray(rows) ? rows : [])) byCode.get(row.code)?.push(row);
  return byCode;
}

// ── US Treasury: Daily Treasury Statement ───────────────────────────────────────────────────────
// The government's cash at the Fed. When it is rebuilt, money leaves the banking system; when it is
// run down, money returns. Free, no key.

export function parseTreasuryCash(rows: Array<Record<string, unknown>>): Observation[] {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const day = String(row.record_date ?? '');
    const account = String(row.account_type ?? '');
    if (!DAY.test(day)) continue;
    // The statement changed layout in 2022: the closing balance used to be a column on the account's
    // row and is now a row of its own, with the figure in the "opening" column.
    let value: number | null = null;
    if (/closing balance/i.test(account)) value = toNumber(row.open_today_bal);
    else if (/^(federal reserve account|treasury general account \(tga\))$/i.test(account.trim())) value = toNumber(row.close_today_bal);
    if (value !== null && value > 0) byDay.set(day.slice(0, 10), value);
  }
  return [...byDay.entries()].map(([day, value]) => ({ day, value })).sort((a, b) => a.day.localeCompare(b.day));
}

export async function fetchTreasuryCash(start: string, timeoutMs = 45_000): Promise<Observation[]> {
  const rows: Array<Record<string, unknown>> = [];
  // Five years fit on one page; longer histories run to a few.
  for (let page = 1; page <= 10; page += 1) {
    const url =
      'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance' +
      `?fields=record_date,account_type,open_today_bal,close_today_bal&filter=record_date:gte:${start}&sort=record_date` +
      `&page%5Bsize%5D=10000&page%5Bnumber%5D=${page}`;
    const payload = (await (await get(url, 'application/json', timeoutMs)).json()) as {
      data?: Array<Record<string, unknown>>;
      meta?: { 'total-pages'?: number };
    };
    rows.push(...(payload.data ?? []));
    if (page >= (payload.meta?.['total-pages'] ?? 1)) break;
  }
  return parseTreasuryCash(rows);
}

// ── EIA weekly inventories (free key required) ──────────────────────────────────────────────────

export function eiaKeyed(): boolean {
  return Boolean(process.env.EIA_API_KEY);
}

export function parseEia(payload: unknown): Observation[] {
  const rows = (payload as { response?: { data?: Array<Record<string, unknown>> } })?.response?.data ?? [];
  const out: Observation[] = [];
  for (const row of rows) {
    const day = String(row.period ?? '');
    const value = toNumber(row.value);
    if (DAY.test(day) && value !== null) out.push({ day: day.slice(0, 10), value });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

// Returns null when no key is configured, so callers can tell "switched off" from "failed".
export async function fetchEia(code: string, start: string, timeoutMs = 30_000): Promise<Observation[] | null> {
  const key = process.env.EIA_API_KEY;
  const route = EIA_ROUTES[code];
  if (!key || !route) return null;
  const url =
    `https://api.eia.gov/v2/${route}/data/?frequency=weekly&data%5B0%5D=value&facets%5Bseries%5D%5B%5D=${encodeURIComponent(code)}` +
    `&start=${start}&sort%5B0%5D%5Bcolumn%5D=period&sort%5B0%5D%5Bdirection%5D=asc&length=5000&api_key=${encodeURIComponent(key)}`;
  return parseEia(await (await get(url, 'application/json', timeoutMs)).json());
}

// ── Coinbase Exchange: daily candles (public market data, no key) ───────────────────────────────

const CANDLES_PER_REQUEST = 300;

export function parseCoinbaseCandles(rows: unknown): Observation[] {
  if (!Array.isArray(rows)) return [];
  const out: Observation[] = [];
  for (const row of rows) {
    // [start time in seconds, low, high, open, close, volume]
    if (!Array.isArray(row) || typeof row[0] !== 'number' || typeof row[4] !== 'number' || !(row[4] > 0)) continue;
    out.push({ day: new Date(row[0] * 1000).toISOString().slice(0, 10), value: row[4] });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

// Daily closes for a product such as BTC-USD. A day's candle closes at midnight UTC. `includeToday`
// keeps the candle still forming, which is the latest price rather than a close.
export async function fetchCoinbaseDaily(product: string, days: number, includeToday = false, timeoutMs = 15_000): Promise<Observation[]> {
  const byDay = new Map<string, number>();
  const today = new Date().toISOString().slice(0, 10);
  let end = Date.now();
  let remaining = days;

  while (remaining > 0) {
    const span = Math.min(remaining, CANDLES_PER_REQUEST - 1);
    const start = end - span * 86_400_000;
    const url =
      `https://api.exchange.coinbase.com/products/${encodeURIComponent(product)}/candles?granularity=86400` +
      `&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`;
    const rows = parseCoinbaseCandles(await (await get(url, 'application/json', timeoutMs)).json());
    for (const row of rows) byDay.set(row.day, row.value);
    // Stop once the exchange has no older history for this product.
    if (rows.length === 0) break;
    end = start;
    remaining -= span;
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, 250));
  }

  if (!includeToday) byDay.delete(today);
  return [...byDay.entries()].map(([day, value]) => ({ day, value })).sort((a, b) => a.day.localeCompare(b.day));
}
