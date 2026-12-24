export type Bar = { date: string; close: number };
export type Kev = { released: string; added: Map<string, string>; vendor: Map<string, string> };
export type Page = { url: string; published: string | null; text: string };

export interface Sources {
  /** Daily closes from `from` to today, oldest first. */
  closes(ticker: string, from: string): Promise<{ url: string; bars: Bar[] }>;
  kev(): Promise<Kev & { url: string }>;
  page(url: string): Promise<Page>;
  /** reader for the general /resolve routes; without it only the mechanical rules answer */
  web?: Get;
  /** optional reader for the general routes; without a key it answers nothing */
  model?: Model;
}

import { sydneyDay, toDay } from "./dates.ts";
import { liveGet, type Get } from "./general/web.ts";
import { createModel, type Model } from "./gemini.ts";

export const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const AGENT = "Mozilla/5.0 (compatible; hindcast/0.1)";

/** Organisations whose own pages may settle a restoration claim. A page anyone can write proves nothing. */
export const OFFICIAL_HOSTS = [
  "woolworthsgroup.com.au", "woolworths.com.au", "colesgroup.com.au", "coles.com.au", "wesfarmers.com.au",
  "bunnings.com.au", "telstra.com.au", "optus.com.au", "medibank.com.au", "qantas.com", "davidjones.com",
  "cyber.gov.au", "oaic.gov.au", "accc.gov.au",
];

export function isOfficial(url: string, extra: string[] = []): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.port || parsed.username) return false;
  return [...OFFICIAL_HOSTS, ...extra].some((h) => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`));
}

export function htmlText(html: string): string {
  return html
    .replace(/<(script|style|noscript|nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|li|h\d|div|tr)>|<br\s*\/?>/gi, ". ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;|&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Only a machine-readable publication or modification date counts. A date merely mentioned in the text does not. */
export function pageDate(html: string): string | null {
  const m =
    /(?:article:modified_time|article:published_time|dateModified|datePublished)["'\s:=]+(?:content=)?["']?(\d{4}-\d{2}-\d{2}(?:T[^"'<\s]+)?)/i.exec(html) ??
    /<time[^>]+datetime=["'](\d{4}-\d{2}-\d{2}(?:T[^"']+)?)["']/i.exec(html);
  return m ? toDay(m[1]) : null;
}

async function read(url: string, redirect: RequestRedirect = "follow"): Promise<Response> {
  const res = await fetch(url, { headers: { "user-agent": AGENT }, redirect, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} returned ${res.status}`);
  return res;
}

function cached<T>(ttlMs: number, load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const held = new Map<string, { at: number; value: Promise<T> }>();
  return (key) => {
    const hit = held.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    if (held.size > 500) held.clear();
    const value = load(key);
    held.set(key, { at: Date.now(), value });
    value.catch(() => held.delete(key));
    return value;
  };
}

export function liveSources(extraHosts: string[] = []): Sources {
  const chart = cached(5 * 60_000, async (key) => {
    const [ticker, from] = key.split("|") as [string, string];
    const start = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000) - 14 * 86_400;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.AX?period1=${start}&period2=${Math.floor(Date.now() / 1000)}&interval=1d`;
    const data = (await (await read(url)).json()) as any;
    const result = data?.chart?.result?.[0];
    const stamps: number[] = result?.timestamp ?? [];
    const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
    const bars = stamps.flatMap((t, i) =>
      typeof closes[i] === "number" ? [{ date: sydneyDay(new Date(t * 1000)), close: Math.round(closes[i]! * 1000) / 1000 }] : [],
    );
    return { url: `https://finance.yahoo.com/quote/${ticker}.AX/history/`, bars };
  });

  const catalog = cached(10 * 60_000, async () => {
    const data = (await (await read(KEV_URL)).json()) as {
      dateReleased: string;
      vulnerabilities: { cveID: string; dateAdded: string; vendorProject: string; product: string }[];
    };
    return {
      url: KEV_URL,
      released: toDay(data.dateReleased)!,
      added: new Map(data.vulnerabilities.map((v) => [v.cveID, v.dateAdded])),
      vendor: new Map(data.vulnerabilities.map((v) => [v.cveID, `${v.vendorProject} ${v.product}`])),
    };
  });

  const pages = cached(10 * 60_000, async (url) => {
    let next = url;
    for (let hop = 0; hop < 4; hop++) {
      if (!isOfficial(next, extraHosts)) throw new Error("page is not on a listed official host");
      const res = await fetch(next, { headers: { "user-agent": AGENT }, redirect: "manual", signal: AbortSignal.timeout(12_000) });
      const to = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && to) {
        next = new URL(to, next).href;
        continue;
      }
      if (!res.ok) throw new Error(`official page returned ${res.status}`);
      if (!/text\/html|text\/plain/.test(res.headers.get("content-type") ?? "")) throw new Error("official page is not HTML (PDFs are not read)");
      const html = (await res.text()).slice(0, 2_000_000);
      return { url: next, published: pageDate(html), text: htmlText(html) };
    }
    throw new Error("too many redirects");
  });

  return { closes: (t, from) => chart(`${t}|${from}`), kev: () => catalog("kev"), page: (u) => pages(u), web: liveGet(), model: createModel({ models: "gemini-3.1-flash-lite,gemini-3.5-flash-lite" }) };
}
