/** Nobel Prizes from the Nobel Foundation's API; film, music and television awards from the ceremony article. */
import { answerFrom, unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { datesIn } from "../dates.ts";
import { fold } from "./text.ts";
import { getJson, type Get } from "./web.ts";
import { infobox, page, plain, stripNoise } from "./wiki.ts";

const NOBEL: [RegExp, string, string][] = [
  [/\bliterature\b/, "lit", "Literature"],
  [/\bchemistry\b/, "che", "Chemistry"],
  [/\bphysics\b/, "phy", "Physics"],
  [/\b(medicine|physiology)\b/, "med", "Physiology or Medicine"],
  [/\bpeace\b/, "pea", "Peace"],
  [/\b(economic\w*)\b/, "eco", "Economic Sciences"],
];

async function nobel(x: Question, get: Get, today: string): Promise<Found> {
  const category = NOBEL.find(([re]) => re.test(x.q));
  if (!category) return unsettled("say which Nobel Prize category is meant");
  if (!x.year) return unsettled("say which year's Nobel Prize is meant");
  const url = `https://api.nobelprize.org/2.1/nobelPrizes?nobelPrizeYear=${x.year}&nobelPrizeCategory=${category[1]}`;
  const prize = (await getJson(get, url)).nobelPrizes?.[0];
  const names: string[] = (prize?.laureates ?? []).map((l: any) => l.knownName?.en ?? l.fullName?.en ?? l.orgName?.en).filter(Boolean);
  const event = `the ${x.year} Nobel ${category[2] === "Peace" ? "Peace Prize" : `Prize in ${category[2]}`}`;
  if (!names.length) return unsettled(`no laureate is published for ${event}`, [{ url, date: "", detail: event }]);
  const motivation = prize.laureates[0].motivation?.en;
  return answerFrom(
    x,
    {
      event,
      winner: names.join(" and "),
      aliases: names,
      figure: motivation ? `"${motivation}"` : "",
      date: prize.dateAwarded ?? null,
      url,
      confidence: 0.98,
      sentence: `${names.join(" and ")} ${names.length > 1 ? "were" : "was"} awarded ${event}`,
    },
    today,
  );
}

const ordinal = (n: number) => `${n}${[, "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;

/** name, the year the first ceremony would have been "0th", article title */
const CEREMONIES: [RegExp, number, (n: string) => string, string][] = [
  [/\b(oscars?|academy awards?)\b/, 1928, (n) => `${n} Academy Awards`, "Academy Awards"],
  [/\bgolden globes?\b/, 1943, (n) => `${n} Golden Globe Awards`, "Golden Globe Awards"],
  [/\bgrammys?\b|\bgrammy awards?\b/, 1958, (n) => `${n} Annual Grammy Awards`, "Grammy Awards"],
  [/\bemmys?\b|\bemmy awards?\b/, 1948, (n) => `${n} Primetime Emmy Awards`, "Primetime Emmy Awards"],
  [/\bbaftas?\b/, 1947, (n) => `${n} British Academy Film Awards`, "British Academy Film Awards"],
];

/** The bold entry listed first under a category heading is the winner. */
export function categoryWinner(wikitext: string, category: string): { winner: string; line: string; others: string[] } | null {
  const lines = stripNoise(wikitext).split("\n");
  const want = fold(category);
  const isHeading = (l: string) => /^\s*(!|\|(?![-}])|\{\{\s*award category)/i.test(l) || /\{\{\s*award category/i.test(l);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!isHeading(l) || /^\s*\*/.test(l)) continue;
    const label = fold(plain(l.replace(/\{\{\s*award category\s*\|[^|]*\|/gi, "").replace(/\}\}/g, "")).replace(/^[!|]\s*/, "").replace(/^.*\|/, ""));
    if (![want, `best ${want}`, `${want} in a leading role`].includes(label)) continue;
    const listed: string[] = [];
    let winnerLine = "";
    for (let j = i + 1; j < lines.length && j < i + 25; j++) {
      const row = lines[j]!;
      if (/^\s*(!|\|-|\|\}|\{\{\s*award category)/i.test(row)) break;
      if (!/^\s*\*/.test(row)) continue;
      if (!winnerLine) {
        if (!row.includes("'''")) return null; // nominations are listed but none is marked
        winnerLine = row;
      } else listed.push(row);
    }
    if (!winnerLine) continue;
    const clean = (r: string) => plain(r.replace(/^\s*\*+\s*/, "")).replace(/\s*[‡†]\s*/g, " ").trim();
    const head = (r: string) => clean(r).split(/\s+[–—]\s+|\s+-\s+/)[0]!.replace(/^"|"$/g, "").trim();
    const line = clean(winnerLine);
    return { winner: head(winnerLine), line, others: listed.map(head) };
  }
  return null;
}

async function ceremony(x: Question, get: Get, today: string, c: (typeof CEREMONIES)[number]): Promise<Found> {
  const [, base, title, name] = c;
  const numbered = /\b(\d{1,3})(st|nd|rd|th)\b/.exec(x.q)?.[1];
  const year = x.day ? Number(x.day.slice(0, 4)) : x.year;
  const n = numbered ? Number(numbered) : year ? year - base : null;
  if (!n) return unsettled(`say which year's ${name} is meant`);
  if (numbered && year && n !== year - base) return unsettled(`the ${ordinal(n)} ${name} were not held in ${year}`);
  const category = /\b(best [a-z][a-z ]*?)(?= (at|in|of|for|from|award|oscar|golden|grammy|emmy|bafta|the|this|that|during|go|goes|went|to|was|is)\b|$| \d)/.exec(x.q)?.[1]
    ?? /\b(album of the year|record of the year|song of the year|outstanding [a-z ]+? series)\b/.exec(x.q)?.[1];
  if (!category) return unsettled("name the award category");
  const p = await page(get, title(ordinal(n)));
  if (!p) return unsettled(`no article found for the ${ordinal(n)} ${name}`);
  const box = infobox(p.wikitext);
  const date = datesIn(plain(box?.f.date ?? box?.f.awarded_date)).at(-1)?.day ?? null;
  if (date && date > today) return unsettled(`the ${p.title} are on ${date}`, [{ url: p.url, date, detail: p.title }]);
  const found = categoryWinner(p.wikitext, category);
  const label = category.replace(/\b\w/g, (ch) => ch.toUpperCase()).replace(/\b(Of|The|In|A|An)\b/g, (w) => w.toLowerCase());
  if (!found) return unsettled(`the winner of ${label} could not be read from the ${p.title} article`, [{ url: p.url, date: date ?? "", detail: p.title }]);
  return answerFrom(
    x,
    {
      event: `${label} at the ${p.title}`,
      winner: found.winner,
      others: found.others,
      figure: found.line,
      date,
      url: p.url,
      sentence: `${found.line.length <= 120 ? found.line : found.winner} won ${label} at the ${p.title}`,
    },
    today,
  );
}

export async function award(x: Question, get: Get, today: string): Promise<Found | null> {
  if (/\b(nominat\w*|host\w*|perform\w*|present\w*)\b/.test(x.q)) return null;
  if (/\bnobel\b/.test(x.q)) return nobel(x, get, today);
  const c = CEREMONIES.find(([re]) => re.test(x.q));
  return c ? ceremony(x, get, today, c) : null;
}
