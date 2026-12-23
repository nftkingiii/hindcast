/** One polite HTTP reader for the general routes: short timeout, one retry, a small cache, a generic agent. */
export type Get = (url: string) => Promise<string>;

export const AGENT = "hindcast/0.1 (https://telegraph-hub.belgiumcentral.cloudapp.azure.com/hindcast)";

export class HttpError extends Error {
  constructor(readonly status: number, host: string) {
    super(`${host} returned ${status}`);
  }
}

export function liveGet(ttlMs = 10 * 60_000, timeoutMs = 6_000): Get {
  const held = new Map<string, { at: number; value: Promise<string> }>();
  const once = async (url: string): Promise<string> => {
    const host = new URL(url).hostname;
    const res = await fetch(url, { headers: { "user-agent": AGENT }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new HttpError(res.status, host);
    return await res.text();
  };
  // a refusal (403) or a missing page is an answer; only a timeout, a dropped connection or a 5xx/429 is retried
  const twice = async (url: string) => {
    try {
      return await once(url);
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      await new Promise((r) => setTimeout(r, 600));
      return await once(url);
    }
  };
  return (url) => {
    const hit = held.get(url);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    if (held.size > 200) held.clear();
    const value = twice(url);
    held.set(url, { at: Date.now(), value });
    value.catch(() => held.delete(url));
    return value;
  };
}

export const getJson = async <T = any>(get: Get, url: string): Promise<T> => JSON.parse(await get(url)) as T;
