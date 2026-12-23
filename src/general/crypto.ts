/** Crypto price levels on or by a date, from Bitstamp's public daily candles (Binance's if Bitstamp has no such pair). */
import { addDays } from "../dates.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { longDay } from "./text.ts";
import { getJson, type Get } from "./web.ts";

const COINS: [RegExp, string, string][] = [
  [/\b(bitcoin|btc)\b/, "BTC", "Bitcoin"],
  [/\b(ethereum|ether|eth)\b/, "ETH", "Ether"],
  [/\b(solana|sol)\b/, "SOL", "Solana"],
  [/\b(xrp|ripple)\b/, "XRP", "XRP"],
  [/\b(dogecoin|doge)\b/, "DOGE", "Dogecoin"],
  [/\b(cardano|ada)\b/, "ADA", "Cardano"],
  [/\b(litecoin|ltc)\b/, "LTC", "Litecoin"],
  [/\b(bnb|binance coin)\b/, "BNB", "BNB"],
  [/\b(avalanche|avax)\b/, "AVAX", "Avalanche"],
  [/\bchainlink\b/, "LINK", "Chainlink"],
];

export type Candle = { day: string; high: number; low: number; close: number };

async function candles(get: Get, symbol: string, from: string, to: string): Promise<{ url: string; venue: string; bars: Candle[] }> {
  const start = Date.parse(`${from}T00:00:00Z`) / 1000;
  const end = Date.parse(`${to}T00:00:00Z`) / 1000;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const limit = Math.min(1000, Math.round((end - start) / 86_400) + 1);
  try {
    const url = `https://www.bitstamp.net/api/v2/ohlc/${symbol.toLowerCase()}usd/?step=86400&limit=${limit}&start=${start}&end=${end}`;
    const rows = (await getJson(get, url)).data?.ohlc ?? [];
    const bars = rows.map((r: any) => ({ day: day(Number(r.timestamp) * 1000), high: +r.high, low: +r.low, close: +r.close })).filter((b: Candle) => b.day >= from && b.day <= to);
    if (bars.length) return { url, venue: "Bitstamp, USD", bars };
  } catch {
    // the second venue below
  }
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}USDT&interval=1d&startTime=${start * 1000}&endTime=${end * 1000}&limit=${limit}`;
  const rows: any[][] = await getJson(get, url);
  return { url, venue: "Binance, USDT", bars: rows.map((r) => ({ day: day(r[0]!), high: +r[2]!, low: +r[3]!, close: +r[4]! })) };
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 4 : 2 })}`;

export function amountIn(raw: string): number | null {
  const found = [...raw.matchAll(/(?:US)?\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|million)?\b|\b(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|million)?\s*(?:US )?(?:dollars|USD)\b|\b(\d+(?:\.\d+)?)(k)\b/gi)];
  if (found.length !== 1) return null;
  const m = found[0]!;
  const unit = (m[2] ?? m[4] ?? m[6] ?? "").toLowerCase();
  const n = Number((m[1] ?? m[3] ?? m[5])!.replace(/,/g, ""));
  return n * (unit.startsWith("k") || unit === "thousand" ? 1000 : unit.startsWith("m") ? 1_000_000 : 1);
}

export async function cryptoPrice(x: Question, get: Get, today: string): Promise<Found | null> {
  const coin = COINS.find(([re]) => re.test(x.q));
  if (!coin || /\b(etf|halving|upgrade|hack|sec|approv\w*|launch\w*|merge)\b/.test(x.q)) return null;
  const [, symbol, name] = coin;
  const level = amountIn(x.raw);
  const priceAsked = x.open && /\b(price|close[sd]?|closing|worth|trading|value)\b/.test(x.q);
  if (level === null && !priceAsked) return null;
  if (/\b(market ?cap|dominance|volume|between)\b/.test(x.q)) return unsettled("only a single price level on a date is judged");
  // the candle for a day is final only once the UTC day is over
  const lastFull = addDays(today, -1);
  let from: string;
  let to: string;
  if (x.day && x.bound === "on") from = to = x.day;
  else if (x.day) (to = x.bound === "before" ? addDays(x.day, -1) : x.day), (from = `${to.slice(0, 4)}-01-01`);
  else if (x.month) (from = `${x.month}-01`), (to = new Date(Date.UTC(+x.month.slice(0, 4), +x.month.slice(5), 0)).toISOString().slice(0, 10));
  else if (x.year) (from = `${x.year}-01-01`), (to = `${x.year}-12-31`);
  else return unsettled("name the date or period");
  if (from > lastFull) return unsettled(`${longDay(from)} is not over yet`);
  const complete = to <= lastFull;
  const { url, venue, bars } = await candles(get, symbol, from, complete ? to : lastFull);
  if (!bars.length) return unsettled(`no ${name} price data for that period`);

  const single = from === to;
  if (level === null) {
    if (!single) return unsettled("name one day to read a price");
    const b = bars[0]!;
    const said = `${name} closed at ${usd(b.close)} on ${longDay(b.day)} (UTC close, ${venue}; day range ${usd(b.low)} to ${usd(b.high)})`;
    return { happened: true, answer: `${said}.`, reason: said, winner: usd(b.close), date: b.day, evidence: [{ url, date: b.day, detail: said }], confidence: 0.9 };
  }

  const down = /\b(below|under|less than|lower than|fall|fell|drop\w*|dip\w*|sink|sank)\b/.test(x.q);
  const closing = /\b(close[sd]?|closing)\b/.test(x.q) || (single && !/\b(reach\w*|hit|hits|touch\w*|trade[sd]?|high|low|intraday|ever)\b/.test(x.q));
  const value = (b: Candle) => (closing ? b.close : down ? b.low : b.high);
  const best = bars.reduce((a, b) => ((down ? value(b) < value(a) : value(b) > value(a)) ? b : a));
  const hit = down ? value(best) < level : value(best) > level;
  const what = `${closing ? "daily close" : down ? "intraday low" : "intraday high"} (${venue}, UTC days)`;
  const said = `${name}'s ${single ? "" : down ? "lowest " : "highest "}${what} ${single ? "" : `from ${longDay(from)} to ${longDay(bars.at(-1)!.day)} `}was ${usd(value(best))} on ${longDay(best.day)}`;
  const evidence = [{ url, date: best.day, detail: said }];
  // venues differ by a little; a level this close cannot be called from one of them
  if (Math.abs(value(best) - level) / level < 0.002) return unsettled(`${said}, too close to ${usd(level)} to call from one exchange`, evidence);
  if (!hit && !complete) return unsettled(`not reached so far and the period runs to ${longDay(to)}. ${said}`, evidence);
  const happened = x.negated ? !hit : hit;
  return { happened, answer: `${happened ? "Yes" : "No"}. ${said}, ${value(best) > level ? "above" : "below"} ${usd(level)}.`, reason: said, date: best.day, evidence, confidence: 0.92 };
}
