/**
 * How a prediction market with exactly this title was settled. Only finally settled markets count, a price is
 * never read as an outcome, and a title must match word for word (a tournament suffix aside). Polymarket is
 * settled by the UMA oracle; Manifold by the person who made the market, so it is asked last and labelled.
 */
import { unsettled, type Found } from "./found.ts";
import { fold, longDay } from "./text.ts";
import { getJson, type Get } from "./web.ts";

/** The market's own words, without what a resolver wraps around them. */
export function marketTitle(raw: string): string {
  const quoted = /\bresolve(?: the)? market\s+['"“](.{12,}?)['"”](?:\s+to\b|$)/i.exec(raw)?.[1];
  return (quoted ?? raw)
    .replace(/\((?:polymarket|kalshi|manifold)[^)]*\)/gi, " ")
    .replace(/[`]/g, "")
    .replace(/\s+resolution\s*\??\s*$/i, "")
    .replace(/^\s*(?:polymarket|resolve)\s*:\s*/i, "")
    .trim();
}

/** A title that is one question out of several about the same event: only that market answers it. */
export const PART = /\b(?:map|game|set) [1-9] winner\b|\bup or down\b|\bo\/u\b|\bexact score\b|\bspread:/i;

/** Words and figures in order; "O/U 2.5" and "2 - 4" keep their numbers. */
const tokens = (s: string) =>
  fold(s.replace(/(\d)\.(\d)/g, "$1point$2").replace(/°/g, " degrees "))
    .split(" ")
    .filter((w) => w && !/^(the|a|an)$/.test(w))
    .join(" ");

/** Is the market's question the one asked? A match-winner title may carry "(BO3) - Tournament" after it. */
export function sameTitle(asked: string, market: string): boolean {
  const a = tokens(asked);
  if (a.length < 8) return false;
  return a === tokens(market) || a === tokens(market.replace(/\s*\(BO\d\).*$/i, ""));
}

type Settled = { outcome: string; yesNo: boolean; question: string; closed: string; url: string };

async function polymarket(get: Get, title: string): Promise<{ settled: Settled[]; open: number }> {
  const url = `https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(title.slice(0, 180))}&events_status=closed&keep_closed_markets=1&limit_per_type=20`;
  const data = await getJson(get, url);
  const settled: Settled[] = [];
  let open = 0;
  for (const e of data.events ?? [])
    for (const m of e.markets ?? []) {
      if (!sameTitle(title, String(m.question))) continue;
      const names: string[] = JSON.parse(m.outcomes ?? "[]");
      const prices: string[] = JSON.parse(m.outcomePrices ?? "[]");
      const won = prices.indexOf("1");
      if (!m.closed || m.umaResolutionStatus !== "resolved" || won < 0 || !prices.includes("0")) {
        open++;
        continue;
      }
      settled.push({
        outcome: names[won]!,
        yesNo: /^yes$/i.test(names[0]!),
        question: String(m.question),
        closed: String(m.closedTime ?? m.endDate ?? "").slice(0, 10),
        url: `https://polymarket.com/event/${e.slug}`,
      });
    }
  return { settled, open };
}

async function manifold(get: Get, title: string): Promise<Settled[]> {
  const url = `https://api.manifold.markets/v0/search-markets?term=${encodeURIComponent(title.slice(0, 180))}&filter=resolved&limit=10`;
  const data = await getJson(get, url);
  return (Array.isArray(data) ? data : [])
    .filter((m: any) => m.isResolved && /^(YES|NO)$/.test(m.resolution) && sameTitle(title, String(m.question)))
    .map((m: any) => ({
      outcome: m.resolution === "YES" ? "Yes" : "No",
      yesNo: true,
      question: String(m.question),
      closed: new Date(Number(m.resolutionTime)).toISOString().slice(0, 10),
      url: String(m.url),
    }));
}

/**
 * Null when no market carries this title. Manifold is only asked, with `userSettled`, when nothing else has
 * answered.
 */
export async function settledMarket(raw: string, get: Get, userSettled = false): Promise<Found | null> {
  const title = marketTitle(raw);
  if (title.length < 10 || title.length > 250) return null;
  let found: Settled[] = [];
  let open = 0;
  const source = userSettled ? "Manifold" : "Polymarket";
  if (userSettled) found = await manifold(get, title);
  else ({ settled: found, open } = await polymarket(get, title));
  if (!found.length) return open ? unsettled("a market with this title exists but is not finally settled") : null;
  // a title can be used again: every market that carries it must agree
  if (new Set(found.map((m) => m.outcome)).size > 1) {
    const list = found.slice(0, 4).map((m) => `${m.outcome} (closed ${m.closed}, ${m.url})`);
    return unsettled(`several markets carry this title and settled differently; give the date. ${list.join("; ")}`);
  }
  const m = [...found].sort((a, b) => b.closed.localeCompare(a.closed))[0]!;
  const when = /^\d{4}-/.test(m.closed) ? `, closed ${longDay(m.closed)}` : "";
  const how = source === "Manifold" ? "Manifold, a play-money market settled by its own creator, resolved" : "Polymarket settled";
  const answer = `${m.outcome}. ${how} the market "${m.question}" as ${m.outcome}${when}: ${m.url}`;
  return {
    happened: !m.yesNo || m.outcome.toLowerCase() === "yes",
    answer,
    winner: m.yesNo ? undefined : m.outcome,
    reason: answer,
    date: m.closed || undefined,
    evidence: [{ url: m.url, date: m.closed, detail: `${source} settlement: ${m.outcome}` }],
    confidence: source === "Manifold" ? 0.6 : 0.9,
  };
}
