/**
 * Questions a single primary source settles: a crypto "up or down" hour or day from exchange candles, a gold
 * threshold from central-bank prices, a Bank of Japan meeting from its statement, and a tennis round from the
 * tournament's draw.
 */
import { addDays } from "../dates.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { fold, longDay, MONTHS } from "./text.ts";
import { getJson, type Get } from "./web.ts";

const two = (n: number) => String(n).padStart(2, "0");
const MONTH = `(${MONTHS.join("|")})`;
const monthOf = (name: string) => MONTHS.findIndex((m) => m.toLowerCase() === name.toLowerCase()) + 1;

function result(happened: boolean, answer: string, url: string, date: string, confidence = 0.95): Found {
  return { happened, answer: `${answer} ${url}`, reason: answer, date, evidence: [{ url, date, detail: answer }], confidence };
}

// ---- crypto up or down ----

const PAIRS: [RegExp, string][] = [
  [/\b(bitcoin|btc)\b/i, "BTC"],
  [/\b(ethereum|eth)\b/i, "ETH"],
  [/\b(solana|sol)\b/i, "SOL"],
  [/\bxrp\b/i, "XRP"],
  [/\b(dogecoin|doge)\b/i, "DOGE"],
  [/\bbnb\b/i, "BNB"],
  [/\b(cardano|ada)\b/i, "ADA"],
];

/** Milliseconds UTC of a US Eastern wall-clock time: daylight time runs from March's second Sunday to November's first. */
export function eastern(day: string, hour: number): number {
  const year = Number(day.slice(0, 4));
  const sunday = (month: number, nth: number) => {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return `${year}-${two(month + 1)}-${two(1 + ((7 - first) % 7) + 7 * (nth - 1))}`;
  };
  const summer = day >= sunday(2, 2) && day < sunday(10, 1);
  return Date.parse(`${day}T00:00:00Z`) + (hour + (summer ? 4 : 5)) * 36e5;
}

export async function upOrDown(x: Question, get: Get, today: string): Promise<Found | null> {
  const coin = PAIRS.find(([re]) => re.test(x.raw))?.[1];
  const m = new RegExp(`\\bup or down\\b\\W*(?:on\\s+)?${MONTH}\\s+(\\d{1,2})(?:,?\\s+(20\\d\\d))?(?:,?\\s+(?:at\\s+)?(\\d{1,2})(?::00)?\\s*(AM|PM)\\s*ET)?`, "i").exec(x.raw);
  if (!coin || !m) return null;
  // shorter windows ("3:15PM-3:30PM") are left to the market's own settlement
  if (/\d:\d\d\s*[AP]M|\d\s*[AP]M\s*-/i.test(x.raw)) return null;
  const at = (y: number) => `${y}-${two(monthOf(m[1]!))}-${two(Number(m[2]))}`;
  const thisYear = Number(today.slice(0, 4));
  const day = at(m[3] ? Number(m[3]) : at(thisYear) < today ? thisYear : thisYear - 1);
  const api = (interval: string, start: number) => `https://data-api.binance.vision/api/v3/klines?symbol=${coin}USDT&interval=${interval}&startTime=${start}&limit=1`;
  const candle = async (interval: string, start: number) => {
    const [k] = await getJson(get, api(interval, start));
    // a candle still open has no close yet
    return k && k[0] === start && k[6] < Date.now() ? { open: Number(k[1]), close: Number(k[4]) } : null;
  };

  if (m[4]) {
    const hour = (Number(m[4]) % 12) + (/pm/i.test(m[5]!) ? 12 : 0);
    const start = eastern(day, hour);
    const k = await candle("1h", start);
    if (!k) return unsettled("that hour's candle is not complete");
    const up = k.close >= k.open;
    return result(true, `${up ? "Up" : "Down"}. ${coin}/USDT on Binance in the ${m[4]}${m[5]!.toUpperCase()} ET hour of ${longDay(day)} opened at ${k.open} and closed at ${k.close}.`, api("1h", start), day);
  }
  // a whole day is read noon to noon, Eastern time
  const [before, after] = [await candle("1m", eastern(addDays(day, -1), 12)), await candle("1m", eastern(day, 12))];
  if (!before || !after || before.close === after.close) return unsettled("the two noon candles do not settle it");
  const up = after.close > before.close;
  return result(true, `${up ? "Up" : "Down"}. ${coin}/USDT on Binance was ${before.close} at noon ET the day before and ${after.close} at noon ET on ${longDay(day)}.`, api("1m", eastern(day, 12)), day);
}

// ---- gold ----

const OUNCE = 31.1034768;

/** Daily gold in US dollars an ounce, from the Polish central bank's gold price and its dollar rate. */
export async function goldThreshold(x: Question, get: Get, today: string): Promise<Found | null> {
  if (!/\b(gold|xau)\b/i.test(x.raw) || /\b(medal\w*|silver medal|futures|etf)\b/i.test(x.raw)) return null;
  const level = /\b(above|over|exceed\w*|reach\w*|top\w*|break\w*|below|under|fall\w* to|drop\w* to)\b[^$\d]{0,25}\$?\s?(\d{1,2},?\d{3}(?:\.\d+)?)/i.exec(x.raw);
  if (!level) return null;
  const below = /below|under|fall|drop/i.test(level[1]!);
  const target = Number(level[2]!.replace(",", ""));
  let from: string;
  let to: string;
  if (x.day && x.bound === "on") from = to = x.day;
  else if (x.month) [from, to] = [`${x.month}-01`, new Date(Date.UTC(Number(x.month.slice(0, 4)), Number(x.month.slice(5)), 0)).toISOString().slice(0, 10)];
  else {
    const year = x.year ?? Number(/\b(20\d\d)\b/.exec(x.raw)?.[1]);
    if (!year) return null;
    [from, to] = [`${year}-01-01`, `${year}-12-31`];
  }
  if (from < "2013-01-02") return null;
  if (from > today) return unsettled(`${longDay(from)} has not come yet`);
  const last = to < today ? to : addDays(today, -1);
  const prices: { day: string; usd: number }[] = [];
  let url = "";
  // the service gives at most 93 days a request
  for (let start = from; start <= last; start = addDays(start, 92)) {
    const end = [addDays(start, 91), last].sort()[0]!;
    url = `https://api.nbp.pl/api/cenyzlota/${start}/${end}/?format=json`;
    const [gold, usd] = await Promise.all([getJson(get, url), getJson(get, `https://api.nbp.pl/api/exchangerates/rates/a/usd/${start}/${end}/?format=json`)]);
    const rate = new Map<string, number>(usd.rates.map((r: any) => [r.effectiveDate, r.mid]));
    for (const g of gold) if (rate.has(g.data)) prices.push({ day: g.data, usd: (g.cena * OUNCE) / rate.get(g.data)! });
  }
  if (!prices.length) return null;
  const best = prices.reduce((a, b) => ((below ? b.usd < a.usd : b.usd > a.usd) ? b : a));
  const fixed = `the ${below ? "lowest" : "highest"} daily price from ${longDay(from)} to ${longDay(last)} was about $${Math.round(best.usd).toLocaleString("en-US")} an ounce, on ${longDay(best.day)} (National Bank of Poland gold price, converted at its dollar rate)`;
  const crossed = below ? best.usd < target * 0.995 : best.usd > target * 1.005;
  if (crossed) return result(true, `Yes. Gold traded ${below ? "below" : "above"} $${target.toLocaleString("en-US")}: ${fixed}.`, url, best.day, 0.93);
  // one price a day misses the extremes within it, so only a clear miss is a no
  const clear = below ? best.usd > target * 1.03 : best.usd < target * 0.97;
  if (clear && to < today) return result(false, `No. Gold did not trade ${below ? "below" : "above"} $${target.toLocaleString("en-US")}: ${fixed}.`, url, to, 0.9);
  return unsettled(`too close to $${target} to call from one price a day: ${fixed}`);
}

// ---- Bank of Japan ----

const strip = (h: string) =>
  h
    .replace(/<sup[\s\S]*?<\/sup>|<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

export async function bankOfJapan(x: Question, get: Get, today: string): Promise<Found | null> {
  if (!/\b(bank of japan|boj)\b/i.test(x.raw) || !x.day || x.day > today) return null;
  if (/\b(governor|appoint\w*|resign\w*)\b/i.test(x.raw)) return null;
  const year = x.day.slice(0, 4);
  const list = await get(`https://www.boj.or.jp/en/mopo/mpmdeci/mpr_${year}/index.htm`);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let link = "";
  let title = "";
  let day = "";
  // the decision is dated in Japan; a date given in another zone may be a day earlier
  for (const d of [x.day, addDays(x.day, 1)]) {
    const date = new RegExp(`<td>${names[Number(d.slice(5, 7)) - 1]}[a-z]*\\.?(?:&nbsp;|\\s)${Number(d.slice(8))},(?:&nbsp;|\\s)${year}</td>\\s*<td><a href="([^"]+\\.htm)">([^<]*)</a>`, "g");
    const hit = [...list.matchAll(date)].find((r) => /statement on monetary policy|change|guideline|framework/i.test(r[2]!));
    if (hit) {
      [, link, title] = hit as unknown as [string, string, string];
      day = d;
      break;
    }
  }
  if (!link) return null;
  const url = `https://www.boj.or.jp${link}`;
  const text = strip(await get(url));
  // before March 2024 the statement set a negative rate on part of banks' balances instead of a call rate
  const negative = /negative interest rate of minus ([\d.]+) percent/i.exec(text)?.[1];
  const rate = /overnight call rate to remain at around ([\d.]+(?: to [\d.]+)?) percent/i.exec(text)?.[1] ?? (negative ? `-${negative}` : undefined);
  if (!rate) return null;
  const changed = /^\s*change/i.test(title);
  const ended = /negative interest rate policy[^.]{0,80}fulfilled/i.test(text);
  const said = `On ${longDay(day)} the Bank of Japan ${changed ? "changed its guideline and set" : "left unchanged"} the ${rate.startsWith("-") ? "negative policy rate at" : `uncollateralized overnight call rate ${changed ? "at" : "guideline, at"} around`} ${rate} percent${ended ? ", ending its negative interest rate policy" : ""}.`;
  const q = x.q;
  const asksHold = /\b(hold|held|unchanged|keep|kept|maintain\w*)\b/.test(q);
  const asksCut = /\b(cut|cuts|lower\w*|reduc\w*)\b/.test(q);
  const asksRaise = /\b(rais\w*|hik\w*|increas\w*|rate rise)\b/.test(q);
  const asksEnd = /\b(end\w*|abandon\w*|exit\w*|scrap\w*|lift\w*)\b/.test(q) && /negative|nirp/.test(q);
  if (asksEnd) return result(ended, `${ended ? "Yes" : "No"}. ${said}`, url, day);
  if (asksHold) return result(!changed, `${!changed ? "Yes" : "No"}. ${said}`, url, day);
  if (asksCut) return result(false, `No. ${said}`, url, day);
  if (asksRaise) return result(changed, `${changed ? "Yes" : "No"}. ${said}`, url, day);
  const lead = ended ? "Negative interest rates ended" : changed ? "Policy changed" : "No change";
  return result(true, `${lead}. ${said}`, url, day);
}

// ---- tennis ----

const words = (s: string) => fold(s).split(" ").filter(Boolean).sort().join(" ");
const EVENTS: [RegExp, string][] = [
  [/\b(montreal|toronto|canadian open|national bank open)\b/i, "National Bank Open"],
  [/\b(french open|roland garros)\b/i, "French Open"],
  [/\baustralian open\b/i, "Australian Open"],
  [/\bwimbledon\b/i, "Wimbledon Championships"],
  [/\bus open\b/i, "US Open"],
  [/\bindian wells\b/i, "BNP Paribas Open"],
  [/\bmiami\b/i, "Miami Open"],
  [/\bmadrid\b/i, "Mutua Madrid Open"],
  [/\b(rome|italian)\b/i, "Italian Open"],
  [/\bcincinnati\b/i, "Cincinnati Open"],
];

/** Every match of a draw article by the number of players left: who was in it and who won. */
export function bracketMatches(wikitext: string): { left: number; players: [string, string]; winner: string | null }[] {
  const draw = Number(/\|\s*draw\s*=\s*(\d+)/i.exec(wikitext)?.[1] ?? 0);
  // a 96 draw is a 128 bracket with byes, and 56 a 64 one
  const size = draw ? 2 ** Math.ceil(Math.log2(draw)) : /\bRD7-|\{\{16TeamBracket[\s\S]*\{\{16TeamBracket[\s\S]*\{\{16TeamBracket[\s\S]*\{\{16TeamBracket[\s\S]*\{\{16TeamBracket[\s\S]*\{\{16TeamBracket[\s\S]*\{\{16TeamBracket[\s\S]*\{\{16TeamBracket/i.test(wikitext) ? 128 : 0;
  const out: { left: number; players: [string, string]; winner: string | null }[] = [];
  if (!size) return out;
  // only the section brackets count rounds from the first; the finals bracket starts again at one
  for (const block of wikitext.split(/(?=\{\{\s*\d+TeamBracket)/i).filter((b) => /^\{\{\s*16TeamBracket/i.test(b))) {
    const teams = new Map<string, { name: string; won: boolean }>();
    for (const m of block.matchAll(/\|\s*RD(\d)-team(\d+)\s*=\s*([^\n]*)/g)) {
      const link = /\[\[(?:[^\]|]*\|)?([^\]|]+)\]\]/.exec(m[3]!);
      const full = /\[\[([^\]|(]+)/.exec(m[3]!)?.[1]?.trim();
      if (!link) continue;
      teams.set(`${m[1]}:${Number(m[2])}`, { name: full ?? link[1]!, won: m[3]!.trim().startsWith("'''") });
    }
    for (const [key, a] of teams) {
      const [round, slot] = key.split(":").map(Number) as [number, number];
      if (slot % 2 === 0) continue;
      const b = teams.get(`${round}:${slot + 1}`);
      if (b) out.push({ left: size / 2 ** (round - 1), players: [a.name, b.name], winner: a.won ? a.name : b.won ? b.name : null });
    }
  }
  return out;
}

export async function tennisRound(x: Question, get: Get, today: string): Promise<Found | null> {
  const m = /^\s*(?:will|did|has)\s+(.+?)\s+(?:be (?:a|the) winner (?:of|in)|win (?:in |their match in |a match in )?)\s*(?:the |their )?round of (128|64|32|16)\b\s*(?:match )?(?:of|at|in)?\s*(.*)$/i.exec(x.raw);
  if (!m) return null;
  const [, player, size, where] = m as unknown as [string, string, string, string];
  const event = EVENTS.find(([re]) => re.test(where))?.[1];
  if (!event) return null;
  const tour = /\b(wta|women)/i.test(x.raw) ? "Women's" : /\b(atp|men)/i.test(x.raw) ? "Men's" : null;
  const asked = Number(/\b(20\d\d)\b/.exec(x.raw)?.[1] ?? 0);
  const thisYear = Number(today.slice(0, 4));
  for (const year of asked ? [asked] : [thisYear, thisYear - 1]) {
    for (const who of tour ? [tour] : ["Women's", "Men's"]) {
      const page = `${year} ${event} – ${who} singles`;
      const api = `https://en.wikipedia.org/w/api.php?action=parse&format=json&formatversion=2&prop=wikitext&redirects=1&page=${encodeURIComponent(page)}`;
      const text: string = (await getJson(get, api).catch(() => null))?.parse?.wikitext ?? "";
      if (!text) continue;
      // Canada swaps cities every year, so the city asked about picks the edition
      const city = /\b(montreal|toronto)\b/i.exec(where)?.[1];
      if (city && !asked && !new RegExp(`(location|city|venue)[^\\n]*${city}|${city}[^\\n]*${year}`, "i").test(text)) continue;
      const played = bracketMatches(text).filter((g) => g.players.some((p) => words(p) === words(player)));
      if (!played.length) continue;
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(page.replace(/ /g, "_"))}`;
      const round = played.find((g) => g.left === Number(size));
      if (round && !round.winner) return unsettled(`the ${page} draw shows no result for that match`);
      const other = round?.players.find((p) => words(p) !== words(player));
      const won = !!round && words(round.winner!) === words(player);
      const how = round ? `${player} ${won ? "beat" : "lost to"} ${other} in the round of ${size}` : `${player} did not play in the round of ${size}`;
      return result(won, `${won ? "Yes" : "No"}. ${how} of the ${page.replace(" – ", " ")}.`, url, x.day ?? (`${year}-12-31` > today ? today : `${year}-12-31`), 0.9);
    }
  }
  return null;
}
