/**
 * One polite HTTP reader for the general routes: a queue per host, few requests at once, Retry-After obeyed,
 * retries with backoff, one request for identical URLs asked together, a bounded cache and a generic agent.
 * The node waits 90 seconds, so waiting for a turn is better than giving up on a source.
 */
export type Get = (url: string) => Promise<string>;

export const AGENT = "hindcast/0.1 (https://telegraph-hub.belgiumcentral.cloudapp.azure.com/hindcast)";

export class HttpError extends Error {
  constructor(readonly status: number, host: string) {
    super(`${host} returned ${status}`);
  }
}

export interface HostLimit {
  concurrency: number;
  spacingMs: number;
  /** at most `max` requests started in any minute */
  perMinute?: number;
}

export interface GetOptions {
  fetch?: typeof fetch;
  /** how long a cached answer is reused; Wikipedia pages and searches are kept longer */
  ttlMs?: number;
  wikiTtlMs?: number;
  /** match records, which rarely change and are scarce to ask for */
  sportsTtlMs?: number;
  timeoutMs?: number;
  /** the longest one URL may wait for its turn and its retries */
  budgetMs?: number;
  attempts?: number;
  backoffMs?: number;
  limits?: Record<string, HostLimit>;
}

// Wikimedia allows an identified client 200 requests a minute; this stays well under it, as other services share the address.
const LIMITS: Record<string, HostLimit> = {
  "en.wikipedia.org": { concurrency: 2, spacingMs: 250, perMinute: 120 },
  "www.wikidata.org": { concurrency: 2, spacingMs: 250, perMinute: 60 },
};
// The free key is documented at 30 requests a minute, but its search refused the 12th and 13th inside a minute
// (429, retry after 120 seconds), so stay under what was seen: a lockout costs more than a wait.
LIMITS["www.thesportsdb.com"] = { concurrency: 1, spacingMs: 1_000, perMinute: 10 };
const DEFAULT_LIMIT: HostLimit = { concurrency: 3, spacingMs: 100 };
const CACHE_CHARS = 40_000_000;
const STALE_MS = 24 * 60 * 60_000;

type Host = { active: number; last: number; until: number; starts: number[] };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Retry-After is either seconds or a date. */
function retryAfter(value: string | null): number {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? 0 : Math.max(0, at - Date.now());
}

export function liveGet(options: GetOptions = {}): Get {
  const { ttlMs = 10 * 60_000, sportsTtlMs = 30 * 60_000, wikiTtlMs = 6 * 60 * 60_000, timeoutMs = 10_000, budgetMs = 70_000, attempts = 5, backoffMs = 1_000 } = options;
  const limits = { ...LIMITS, ...options.limits };
  const hosts = new Map<string, Host>();
  const cache = new Map<string, { at: number; body: string }>();
  const inflight = new Map<string, Promise<string>>();
  let held = 0;

  /** Waits for a turn at the host; false when the turn would only come after the deadline. */
  async function turn(name: string, host: Host, deadline: number): Promise<boolean> {
    const limit = limits[name] ?? DEFAULT_LIMIT;
    for (;;) {
      const now = Date.now();
      if (limit.perMinute) host.starts = host.starts.filter((t) => now - t < 60_000);
      const full = limit.perMinute && host.starts.length >= limit.perMinute ? host.starts[0]! + 60_000 : 0;
      const earliest = Math.max(host.last + limit.spacingMs, host.until, full);
      if (Math.max(now, earliest) >= deadline) return false;
      if (earliest <= now && host.active < limit.concurrency) {
        host.active++;
        host.last = now;
        if (limit.perMinute) host.starts.push(now);
        return true;
      }
      await wait(earliest > now ? Math.min(earliest - now, 200) : 25);
    }
  }

  async function request(url: string): Promise<string> {
    const name = new URL(url).hostname;
    const host = hosts.get(name) ?? { active: 0, last: 0, until: 0, starts: [] };
    hosts.set(name, host);
    const deadline = Date.now() + budgetMs;
    let last: unknown = new Error(`no turn at ${name} in time`);
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!(await turn(name, host, deadline))) break;
      let pause = backoffMs * 2 ** attempt;
      try {
        const res = await (options.fetch ?? fetch)(url, { headers: { "user-agent": AGENT }, signal: AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, deadline - Date.now()))) });
        if (res.status === 429 || res.status === 503) {
          console.warn(`${name} returned ${res.status}, retry-after ${res.headers.get("retry-after") ?? "not given"}`);
          // everyone queued for this host waits, not only this request
          host.until = Math.max(host.until, Date.now() + (retryAfter(res.headers.get("retry-after")) || pause * 2));
          pause = 0;
        }
        if (!res.ok) throw new HttpError(res.status, name);
        return await res.text();
      } catch (e) {
        last = e;
        // a refusal or a missing page is an answer; a timeout, a dropped connection, 429 or 5xx is retried
        if (e instanceof HttpError && e.status < 500 && e.status !== 429) break;
      } finally {
        host.active--;
      }
      if (attempt + 1 >= attempts || Date.now() + pause >= deadline) break;
      if (pause) await wait(pause);
    }
    throw last;
  }

  function keep(url: string, body: string): void {
    held += body.length - (cache.get(url)?.body.length ?? 0);
    cache.delete(url);
    cache.set(url, { at: Date.now(), body });
    for (const [key, old] of cache) {
      if (held <= CACHE_CHARS) break;
      cache.delete(key);
      held -= old.body.length;
    }
  }

  return (url) => {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < (/\/\/(en\.wikipedia|www\.wikidata)\.org\//.test(url) ? wikiTtlMs : /\/\/www\.thesportsdb\.com\//.test(url) ? sportsTtlMs : ttlMs)) return Promise.resolve(hit.body);
    const shared = inflight.get(url);
    if (shared) return shared;
    const mine = request(url)
      .then((body) => (keep(url, body), body))
      // a source that cannot be asked just now: an older copy of the same page is better than no answer
      .catch((e) => {
        const old = cache.get(url);
        const refused = e instanceof HttpError && e.status < 500 && e.status !== 429;
        if (old && !refused && Date.now() - old.at < STALE_MS) return old.body;
        throw e;
      })
      .finally(() => inflight.delete(url));
    inflight.set(url, mine);
    return mine;
  };
}

export const getJson = async <T = any>(get: Get, url: string): Promise<T> => JSON.parse(await get(url)) as T;
