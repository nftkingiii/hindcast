/** Central bank policy rate decisions, from each bank's own data service. */
import { addDays, datesIn } from "../dates.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { longDay } from "./text.ts";
import { getJson, type Get } from "./web.ts";

export type Level = { day: string; value: number; label: string };
type Bank = {
  re: RegExp;
  name: string;
  rate: string;
  /** days from the announcement to the first day the series shows the new rate */
  lag: number;
  url: (from: string, to: string) => string;
  series: (get: Get, from: string, to: string) => Promise<Level[]>;
};

const pct = (v: number) => `${v.toFixed(2)}%`;
const level = (day: string, value: number): Level => ({ day, value, label: pct(value) });
const sorted = (xs: Level[]) => xs.filter((x) => Number.isFinite(x.value)).sort((a, b) => a.day.localeCompare(b.day));

/** Deposit facility rate by the day it took effect, from the rows of the ECB's key rates table. */
export function ecbRates(html: string): Level[] {
  const out: Level[] = [];
  let year = "";
  for (const row of html.split(/<tr[\s>]/i)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]!.replace(/<[^>]+>|&nbsp;/g, "").trim());
    if (cells.length < 3) continue;
    year = /^\d{4}$/.test(cells[0]!) ? cells[0]! : year;
    const day = datesIn(`${cells[1]!.replace(/\./g, "")} ${year}`)[0]?.day;
    const value = Number(cells[2]!.replace("\u2212", "-"));
    if (day && cells[2] && Number.isFinite(value)) out.push(level(day, value));
  }
  return sorted(out);
}

const BANKS: Bank[] = [
  {
    re: /\b(fed|federal reserve|federal funds|fomc)\b/,
    name: "The US Federal Reserve",
    rate: "federal funds target range",
    lag: 1,
    url: (a, b) => `https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json?startDate=${a}&endDate=${b}`,
    async series(get, a, b) {
      const rows = (await getJson(get, this.url(a, b))).refRates ?? [];
      return sorted(rows.map((r: any) => ({ day: r.effectiveDate, value: r.targetRateTo, label: `${r.targetRateFrom.toFixed(2)}–${pct(r.targetRateTo)}` })));
    },
  },
  {
    re: /\b(ecb|european central bank)\b/,
    name: "The European Central Bank",
    rate: "deposit facility rate",
    lag: 6,
    url: () => "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/key_ecb_interest_rates/html/index.en.html",
    // the bank's own table of changes: a level holds until the next row, so it is closed off at the date asked
    async series(get, a, b) {
      const all = ecbRates(await get(this.url(a, b)));
      const upTo = all.filter((l) => l.day <= b);
      const last = upTo.at(-1);
      if (!last) return [];
      const start = upTo.findLastIndex((l) => l.day < a);
      return [...upTo.slice(Math.max(0, start)), level(b, last.value)];
    },
  },
  {
    re: /\b(bank of england|boe|monetary policy committee)\b/,
    name: "The Bank of England",
    rate: "Bank Rate",
    lag: 0,
    url: (a, b) => {
      const f = (d: string) => `${d.slice(8)}/${"JanFebMarAprMayJunJulAugSepOctNovDec".slice((Number(d.slice(5, 7)) - 1) * 3, Number(d.slice(5, 7)) * 3)}/${d.slice(0, 4)}`;
      return `https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=${f(a)}&Dateto=${f(b)}&SeriesCodes=IUDBEDR&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N`;
    },
    async series(get, a, b) {
      const rows = (await get(this.url(a, b))).trim().split(/\r?\n/).slice(1);
      return sorted(rows.flatMap((r) => { const [d, v] = r.split(","); const day = datesIn(d ?? "")[0]?.day; return day ? [level(day, Number(v))] : []; }));
    },
  },
  {
    re: /\b(bank of canada|boc)\b/,
    name: "The Bank of Canada",
    rate: "target for the overnight rate",
    lag: 1,
    url: (a, b) => `https://www.bankofcanada.ca/valet/observations/V39079/json?start_date=${a}&end_date=${b}`,
    async series(get, a, b) {
      const rows = (await getJson(get, this.url(a, b))).observations ?? [];
      return sorted(rows.map((r: any) => level(r.d, Number(r.V39079.v))));
    },
  },
  {
    re: /\b(rba|reserve bank of australia)\b/,
    name: "The Reserve Bank of Australia",
    rate: "cash rate target",
    lag: 1,
    url: () => "https://www.rba.gov.au/statistics/tables/csv/f1-data.csv",
    async series(get, a, b) {
      const rows = (await get(this.url(a, b))).split(/\r?\n/);
      return sorted(
        rows.flatMap((r) => {
          const [d, v] = r.split(",");
          const day = /^\d{2}-\w{3}-\d{4}$/.test(d ?? "") ? datesIn(d!.replace(/-/g, " "))[0]?.day : undefined;
          return day && v && day >= a && day <= b ? [level(day, Number(v))] : [];
        }),
      );
    },
  },
];

export type Change = { decided: string; from: Level; to: Level; bp: number };

export function changesIn(series: Level[], lag: number): Change[] {
  const out: Change[] = [];
  for (let i = 1; i < series.length; i++) {
    const [a, b] = [series[i - 1]!, series[i]!];
    if (a.value === b.value) continue;
    let decided = addDays(b.day, -lag);
    // announcements fall on weekdays
    while ([0, 6].includes(new Date(`${decided}T00:00:00Z`).getUTCDay())) decided = addDays(decided, -1);
    out.push({ decided, from: a, to: b, bp: Math.round((b.value - a.value) * 100) });
  }
  return out;
}

const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

function window(x: Question): { from: string; to: string; said: string } | null {
  if (x.day && x.bound === "on") return { from: x.day, to: x.day, said: `on ${longDay(x.day)}` };
  if (x.day) {
    const to = x.bound === "before" ? addDays(x.day, -1) : x.day;
    return { from: `${to.slice(0, 4)}-01-01`, to, said: `between 1 January and ${longDay(to)}` };
  }
  if (x.month) return { from: `${x.month}-01`, to: monthEnd(x.month), said: `in ${longDay(`${x.month}-01`).slice(2)}` };
  if (x.year) return { from: `${x.year}-01-01`, to: `${x.year}-12-31`, said: `in ${x.year}` };
  return null;
}

/** "What was the rate on D, and is a floor of 1.40% met?": the level in force that day. */
async function levelOn(x: Question, bank: Bank, get: Get, today: string): Promise<Found | null> {
  const line = /\b(floor|cap|ceiling|threshold|strike|above|below|at least|at most|higher than|lower than)\b[^%\d]{0,20}(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/i.exec(x.raw);
  const asksLevel = /\b(what (was|is) the|level of)\b/i.test(x.raw) && /\brate\b|\bdfr\b|\btarget range\b/i.test(x.raw);
  if (!x.day || !(line || asksLevel) || x.day > today) return null;
  const series = await bank.series(get, addDays(x.day, -400), x.day);
  // the Fed's series labels a range, "lower bound" reads its first figure
  const at = series.filter((l) => l.day <= x.day!).at(-1);
  if (!at) return null;
  const value = /\blower (bound|limit)\b/i.test(x.raw) ? Number(at.label.split("–")[0]!.replace("%", "")) : at.value;
  const url = bank.url(addDays(x.day, -400), x.day);
  const stated = `${bank.name}'s ${bank.rate} on ${longDay(x.day)} was ${pct(value)}`;
  const done = (happened: boolean, answer: string): Found => ({ happened, answer: `${answer} ${url}`, reason: stated, date: x.day!, evidence: [{ url, date: x.day!, detail: stated }], confidence: 0.95 });
  if (!line) return done(true, `${pct(value)}. ${stated}.`);
  const kind = line[1]!.toLowerCase();
  const bound = Number(line[2]);
  const met = /floor|at least/.test(kind) ? value >= bound : /cap|ceiling|at most/.test(kind) ? value <= bound : /above|higher/.test(kind) ? value > bound : /below|lower/.test(kind) ? value < bound : value >= bound;
  return done(met, `${met ? "Yes" : "No"}. ${stated}, so the ${/floor|cap|ceiling|threshold|strike/.test(kind) ? kind : `"${kind}"`} of ${pct(bound)} ${met ? "is met" : "is not met"}.`);
}

export async function rateDecision(x: Question, get: Get, today: string): Promise<Found | null> {
  const bank = BANKS.find((b) => b.re.test(x.q));
  if (!bank || !/\b(rates?|dfr|target range|basis points?|bps|bank rate|cash rate|interest|hold|held|cut|cuts|raise[sd]?|hike[sd]?)\b/.test(x.q) || /\b(chair|governor|appoint\w*|resign\w*)\b/.test(x.q)) return null;
  const asLevel = await levelOn(x, bank, get, today);
  if (asLevel) return asLevel;
  const w = window(x);
  if (!w) return unsettled("say which meeting date, month or year is meant");
  if (w.from > today) return unsettled(`${w.said.replace(/^(on|in) /, "")} has not arrived (today is ${today})`);

  const from = addDays(w.from, -20);
  const to = [addDays(w.to, 20), today].sort()[0]!;
  const series = await bank.series(get, from, to);
  if (series.length < 2) return unsettled(`${bank.name} published no rate data for that period`);
  // a date in the question may be the announcement day or a day either side of it in another time zone
  const slack = w.from === w.to ? 1 : 0;
  const changes = changesIn(series, bank.lag).filter((c) => c.decided >= addDays(w.from, -slack) && c.decided <= addDays(w.to, slack));
  const before = series.filter((s) => s.day < addDays(w.from, bank.lag)).at(-1) ?? series[0]!;
  const after = changes.at(-1)?.to ?? series.filter((s) => s.day <= addDays(w.to, bank.lag)).at(-1) ?? before;
  const complete = series.at(-1)!.day >= addDays(w.to, bank.lag);
  const url = bank.url(from, to);

  const described = changes.length
    ? `${bank.name} ${changes.map((c) => `${c.bp < 0 ? "cut" : "raised"} its ${bank.rate} by ${Math.abs(c.bp)} basis points to ${c.to.label} (decided ${longDay(c.decided)})`).join(", then ")}`
    : `${bank.name} left its ${bank.rate} unchanged at ${after.label} ${w.said}`;
  const evidence = [{ url, date: changes.at(-1)?.decided ?? (complete ? w.to : series.at(-1)!.day), detail: `${bank.rate}: ${before.label} before, ${after.label} after` }];
  const done = (happened: boolean): Found => ({
    happened,
    answer: `${x.open ? "" : happened ? "Yes. " : "No. "}${described}.`,
    reason: described,
    date: evidence[0]!.date,
    evidence,
    confidence: 0.95,
  });
  const incomplete = () => unsettled(`no such change has been published yet and the period ${w.said} is not complete (data to ${series.at(-1)!.day})`, evidence);

  const cut = /\b(cut\w*|lower\w*|reduc\w*|decreas\w*|slash\w*)\b/.test(x.q);
  const raise = /\b(rais\w*|hik\w*|increas\w*|lift\w*)\b/.test(x.q);
  const hold = /\b(hold|holds|held|unchanged|pause[sd]?|kept|keep|maintain\w*|steady|leave|left)\b/.test(x.q);
  const amount = /(\d+) ?(basis points?|bps?)\b/.exec(x.q)?.[1] ?? (/\bquarter (of a )?(percentage )?point/.test(x.q) ? "25" : /\bhalf (of )?(a )?(percentage )?point/.test(x.q) ? "50" : null);
  const target = /\bto (\d+(?:\.\d+)?)\s*(%|per ?cent)/i.exec(x.raw)?.[1];

  const named = !/\?|^\s*(did|does|do|will|would|was|were|is|are|has|have)\b/i.test(x.raw);
  if ((x.open || (named && !cut && !raise && !hold && !target)) && !cut && !raise) return changes.length || complete ? done(true) : incomplete();
  if (hold) {
    if (changes.length) return done(x.negated);
    return complete ? done(!x.negated) : incomplete();
  }
  if (!cut && !raise && !target) return changes.length || complete ? (x.open ? done(true) : unsettled(`could not tell what the question claims. ${described}`, evidence)) : incomplete();
  const matching = changes.filter((c) => (!cut || c.bp < 0) && (!raise || c.bp > 0));
  if (matching.length) {
    let ok = true;
    if (amount) {
      const atLeast = /\bat least\b|\bor more\b/.test(x.q);
      // over a whole period the sizes add up; for one meeting there is only one
      const sizes = [...matching.map((c) => Math.abs(c.bp)), Math.abs(matching.reduce((a, c) => a + c.bp, 0))];
      ok = sizes.some((s) => (atLeast ? s >= Number(amount) : s === Number(amount)));
    }
    if (target) ok = ok && matching.some((c) => c.to.label.includes(pct(Number(target))));
    if (!ok && !complete) return incomplete();
    return done(x.negated ? !ok : ok);
  }
  return complete ? done(x.negated) : incomplete();
}
