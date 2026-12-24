/** Finals, championships, league titles and Olympic events: find the one article for that edition and read its infobox. */
import { answerFrom, missed, resultSentence, unsettled, type Found, type Result } from "./found.ts";
import { teamsIn } from "./fixtures.ts";
import type { Question } from "./question.ts";
import { contestResult } from "./result.ts";
import type { Get } from "./web.ts";
import { first, infobox, page, search } from "./wiki.ts";

type Edition = { titles: string[]; name: string } | { ask: string };

type Competition = { re: RegExp; not?: RegExp; edition: (x: Question, endYear: number | null) => Edition };


const needYear = (name: string): Edition => ({ ask: `say which year or edition of ${name} is meant` });

const yearly =
  (name: string, titles: (y: number, x: Question) => string[]): Competition["edition"] =>
  (x, y) =>
    y ? { name: `the ${y} ${name}`, titles: titles(y, x) } : needYear(name);

const season =
  (league: string, calendar = false): Competition["edition"] =>
  (x, y) => {
    if (!y) return needYear(league);
    const from = x.season?.from ?? y - 1;
    const span = `${from}–${String(from + 1).slice(2)}`;
    return { name: calendar ? `the ${y} ${league}` : `the ${span} ${league}`, titles: [calendar ? `${y} ${league}` : `${span} ${league}`] };
  };

const ROMAN: [number, string][] = [[100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
export const roman = (n: number) => ROMAN.reduce((out, [v, s]) => { while (n >= v) (out += s, (n -= v)); return out; }, "");
const unroman = (s: string) => {
  const v: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  return [...s].reduce((sum, ch, i) => sum + (v[s[i + 1] ?? ""]! > v[ch]! ? -v[ch]! : v[ch]!), 0);
};

const superBowl: Competition["edition"] = (x, y) => {
  const m = /\bsuper ?bowl (?!in\b)([ivxlc]+|\d{1,2})\b/.exec(x.q);
  const numbered = m ? (/\d/.test(m[1]!) ? Number(m[1]) : unroman(m[1]!)) : null;
  // "Super Bowl 2024" was played in 2024; "the 2023 season Super Bowl" was too
  const played = y && new RegExp(`\\b${x.season?.from ?? y} (nfl )?season\\b`).test(x.q) && !x.season ? y + 1 : y;
  const byYear = played && played >= 1967 ? played - 1966 : null;
  if (numbered && byYear && numbered !== byYear) return { ask: `Super Bowl ${roman(numbered)} was not played in ${played}` };
  const n = numbered ?? byYear;
  if (!n) return needYear("the Super Bowl");
  return { name: `Super Bowl ${roman(n)}`, titles: [n === 50 ? "Super Bowl 50" : `Super Bowl ${roman(n)}`] };
};

const slam = (name: string): Competition["edition"] => (x, y) => {
  if (!y) return needYear(name);
  const doubles = /\bdoubles\b/.test(x.q);
  const men = /\b(mens|gentlemens|atp)\b/.test(x.q);
  if (doubles) return { ask: "doubles titles are not covered" };
  if (!x.women && !men) return { ask: `say men's or women's singles for ${name} ${y}` };
  const draw = x.women ? "Women's singles" : "Men's singles";
  return { name: `the ${y} ${name} ${draw.toLowerCase()} title`, titles: [`${y} ${name} – ${draw}`] };
};

const COMPETITIONS: Competition[] = [
  { re: /\bsuper ?bowl\b/, edition: superBowl },
  { re: /\bworld series\b/, not: /poker/, edition: yearly("World Series", (y) => [`${y} World Series`]) },
  { re: /\bwnba (finals?|championship|title)\b/, edition: yearly("WNBA Finals", (y) => [`${y} WNBA Finals`]) },
  { re: /\bnba (finals?|championship|title|champions?)\b/, not: /conference|cup/, edition: yearly("NBA Finals", (y) => [`${y} NBA Finals`]) },
  { re: /\bstanley cup\b/, edition: yearly("Stanley Cup Final", (y) => [`${y} Stanley Cup Final`, `${y} Stanley Cup Finals`]) },
  { re: /\bclub world cup\b/, edition: yearly("FIFA Club World Cup final", (y) => [`${y} FIFA Club World Cup final`]) },
  { re: /\bt20 world cup\b|\btwenty20 world cup\b|\bworld t20\b/, edition: yearly("T20 World Cup final", (y, x) => (x.women ? [`${y} ICC Women's T20 World Cup final`] : [`${y} ICC Men's T20 World Cup final`, `${y} ICC T20 World Cup final`, `${y} ICC World Twenty20 final`])) },
  { re: /\brugby\b.*\bworld cup\b|\bworld cup\b.*\brugby\b/, not: /sevens|league/, edition: yearly("Rugby World Cup final", (y, x) => [x.women ? `${y} Women's Rugby World Cup final` : `${y} Rugby World Cup final`]) },
  { re: /\b(cricket|odi|icc)\b.*\bworld cup\b|\bworld cup\b.*\bcricket\b/, not: /t20|twenty20|under/, edition: yearly("Cricket World Cup final", (y, x) => [x.women ? `${y} Women's Cricket World Cup final` : `${y} Cricket World Cup final`]) },
  {
    re: /\bworld cup\b/,
    not: /cricket|icc|odi|t20|twenty20|rugby|hockey|basketball|netball|club|ski|esports|under|u\d\d|qualif/,
    edition: (x, y) => {
      if (!y) return needYear("the World Cup");
      if (!x.women && y % 4 !== 2) return { ask: `no FIFA men's World Cup was held in ${y}; name the sport and competition` };
      return { name: `the ${y} FIFA ${x.women ? "Women's " : ""}World Cup final`, titles: [`${y} FIFA ${x.women ? "Women's " : ""}World Cup final`] };
    },
  },
  { re: /\bchampions league\b/, not: /afc|caf|concacaf|asian|cricket|twenty20|t20|hockey|basketball/, edition: (x, y) => {
    const name = `UEFA ${x.women ? "Women's " : ""}Champions League final`;
    return y ? { name: `the ${y} ${name}`, titles: [`${y} ${name}`] } : needYear(name);
  } },
  { re: /\beuropa league\b/, edition: yearly("UEFA Europa League final", (y) => [`${y} UEFA Europa League final`]) },
  { re: /\bconference league\b/, edition: yearly("UEFA Conference League final", (y) => [`${y} UEFA Conference League final`, `${y} UEFA Europa Conference League final`]) },
  { re: /\b(uefa )?(womens )?euros?\b(?!\s*(to|\d{1,3}\b))|\beuropean championship\b/, not: /athletics|swimming|central bank|dollar|under|u\d\d|qualif/, edition: yearly("European Championship final", (y, x) => [x.women ? `UEFA Women's Euro ${y} final` : `UEFA Euro ${y} final`]) },
  { re: /\bcopa america\b/, edition: yearly("Copa América final", (y) => [`${y} Copa América final`]) },
  { re: /\bafrica cup of nations\b|\bafcon\b/, edition: (_x, y) => {
    // the edition is named for its planned year and has sometimes been played early the next
    if (!y) return needYear("the Africa Cup of Nations");
    return { name: `the ${y} Africa Cup of Nations final`, titles: [`${y} Africa Cup of Nations final`, ...(y === 2024 || y === 2022 ? [`${y - 1} Africa Cup of Nations final`] : [])] };
  } },
  { re: /\basian cup\b/, not: /cricket/, edition: yearly("AFC Asian Cup final", (y) => [`${y} AFC Asian Cup final`]) },
  { re: /\bfa cup\b/, edition: yearly("FA Cup final", (y, x) => [x.women ? `${y} Women's FA Cup final` : `${y} FA Cup final`]) },
  { re: /\b(efl|league|carabao) cup\b/, edition: yearly("EFL Cup final", (y) => [`${y} EFL Cup final`]) },
  { re: /\b(indian premier league|ipl)\b/, not: /auction/, edition: yearly("Indian Premier League final", (y) => [`${y} Indian Premier League final`]) },
  { re: /\bchampions trophy\b/, not: /hockey/, edition: yearly("ICC Champions Trophy final", (y) => [`${y} ICC Champions Trophy final`]) },
  { re: /\bworld test championship\b/, edition: yearly("World Test Championship final", (y) => [`${y} ICC World Test Championship final`]) },
  { re: /\bwimbledon\b/, edition: slam("Wimbledon Championships") },
  { re: /\baustralian open\b/, not: /golf/, edition: slam("Australian Open") },
  { re: /\b(french open|roland garros)\b/, edition: slam("French Open") },
  { re: /\bus open\b/, not: /golf|cup/, edition: (x, y) => (/\b(tennis|singles)\b/.test(x.q) ? slam("US Open")(x, y) : { ask: "say whether the US Open tennis (men's or women's singles) or golf is meant" }) },
  { re: /\bmasters( tournament)?\b/, not: /tennis|snooker|darts|atp|1000|degree/, edition: yearly("Masters Tournament", (y) => [`${y} Masters Tournament`]) },
  { re: /\bpga championship\b/, not: /bmw|womens/, edition: yearly("PGA Championship", (y) => [`${y} PGA Championship`]) },
  { re: /\bthe open championship\b/, edition: yearly("Open Championship", (y) => [`${y} Open Championship`]) },
  { re: /\btour de france\b/, edition: (x, y) => {
    const name = x.women || /femmes/.test(x.q) ? "Tour de France Femmes" : "Tour de France";
    return y ? { name: `the ${y} ${name}`, titles: [`${y} ${name}`] } : needYear(name);
  } },
  { re: /\beurovision\b/, not: /junior/, edition: yearly("Eurovision Song Contest", (y) => [`Eurovision Song Contest ${y}`]) },
  { re: /\bpremier league\b/, not: /indian|darts|scottish|russian|cup/, edition: season("Premier League") },
  { re: /\bla liga\b/, edition: season("La Liga") },
  { re: /\bserie a\b/, not: /brazil/, edition: season("Serie A") },
  { re: /\bbundesliga\b/, not: /2|austrian|frauen/, edition: season("Bundesliga") },
  { re: /\bligue 1\b/, edition: season("Ligue 1") },
  { re: /\bmls cup\b/, edition: yearly("MLS Cup", (y) => [`MLS Cup ${y}`]) },
];

/** Words showing that the question is about who won, not about some other fact of the event. */
const RESULT = /\b(won|win|wins|winner|winners|champion|champions|beat|beats|beaten|defeat\w*|lost|lose|score|result|title|lift\w*|trophy|gold|medal|victory|take|took|claim\w*|retain\w*|outcome|runner up)\b/;
const OTHER_FACT = /\b(mvp|most valuable|top scor\w*|golden (boot|ball|glove)|who scored|did \w+( \w+)? score|host\w*|attendance|referee|halftime|half time|coach|manager|captain|man of the match|player of|qualif\w+|draw (date|for)|ticket)\b/;
const EARLIER_ROUND = /\b(semi ?finals?|quarter ?finals?|group stage|round of|first leg|second leg|game (\d|one|two|three|four|five|six|seven)\b|matchday|conference finals?|play ?offs?)\b/;

export const finalYear = (x: Question): number | null => x.season?.to ?? (x.day ? Number(x.day.slice(0, 4)) : x.year);

const titleFits = (found: string, asked: string, x: Question) =>
  // a redirect may rename a page but must not move to another year or another gender's draw
  (asked.match(/\b(19|20)\d\d(–\d\d)?\b/g) ?? []).every((y) => found.includes(y)) && (x.women || !/women|ladies|femmes/i.test(found));

/** Result of the first of these articles that exists and reads as a contest. */
export async function fromTitles(x: Question, get: Get, titles: string[], name: string, today: string): Promise<Found> {
  for (const title of titles) {
    const p = await page(get, title);
    if (!p || !titleFits(p.title, title, x)) continue;
    const result = contestResult(p, name);
    if (!result?.winner) return unsettled(`the article on ${name} records no winner yet`, [{ url: p.url, date: "", detail: p.title }]);
    return report(x, result, today);
  }
  return missed(`no article found for ${name}`);
}

export function report(x: Question, r: Result, today: string): Found {
  if (x.open && /\b(lost|loser|runner up|runners up)\b/.test(x.q) && r.others?.length === 1) {
    const base = answerFrom(x, r, today);
    if (base.happened === null) return base;
    const said = `${r.others[0]} was runner-up: ${base.reason}`;
    return { ...base, answer: `${said}.`, reason: said };
  }
  if (x.open && /\b(bronze|silver|third|second place)\b/.test(x.q)) return unsettled("only the winner is read, not the other places");
  return answerFrom(x, r, today);
}

export async function championship(x: Question, get: Get, today: string): Promise<Found | null> {
  const c = COMPETITIONS.find((c) => c.re.test(x.q) && !c.not?.test(x.q));
  if (!c) return null;
  if (/\b(at least|exactly|more than|fewer than)\s+(one|two|three|four|five|six|seven|\d+)\s+games?\b|\b(go to|last)\b.{0,20}\bgames\b/.test(x.q)) return unsettled("how many games a series took is not judged");
  if (/\b(mvp|most valuable player)\b/.test(x.q)) return mostValuable(x, get, c.edition(x, finalYear(x)), today);
  if (!RESULT.test(x.q) || OTHER_FACT.test(x.q) || EARLIER_ROUND.test(x.q)) return null;
  // a single league fixture is not a question about the title
  if (x.day && /premier league|la liga|serie a|bundesliga|ligue 1/.test(x.q)) return null;
  // "... between Arsenal and Porto on <day>" is one match, not the title
  if (x.day && x.bound === "on" && !/\bfinals?\b|super bowl/.test(x.q) && teamsIn(x.raw).length === 2) return null;
  const edition = c.edition(x, finalYear(x));
  if ("ask" in edition) return unsettled(edition.ask);
  return fromTitles(x, get, edition.titles, edition.name, today);
}

async function mostValuable(x: Question, get: Get, edition: Edition, today: string): Promise<Found> {
  if ("ask" in edition) return unsettled(edition.ask);
  for (const title of edition.titles) {
    const p = await page(get, title);
    if (!p || !titleFits(p.title, title, x)) continue;
    const mvp = first(infobox(p.wikitext)?.f.mvp);
    if (!mvp) break;
    const event = `the most valuable player award of ${edition.name}`;
    return answerFrom(x, { event, winner: mvp.replace(/,.*$/, ""), url: p.url, quote: resultSentence(p, mvp), sentence: `${mvp} was named most valuable player of ${edition.name}` }, today);
  }
  return unsettled(`no most valuable player is recorded for ${edition.name}`);
}

const DISCIPLINES: [RegExp, string, string][] = [
  [/\bmarathon\b/, "Athletics", "marathon"],
  [/\blong jump\b/, "Athletics", "long jump"],
  [/\btriple jump\b/, "Athletics", "triple jump"],
  [/\bhigh jump\b/, "Athletics", "high jump"],
  [/\bpole vault\b/, "Athletics", "pole vault"],
  [/\bshot put\b/, "Athletics", "shot put"],
  [/\bdiscus\b/, "Athletics", "discus throw"],
  [/\bjavelin\b/, "Athletics", "javelin throw"],
  [/\bhammer\b/, "Athletics", "hammer throw"],
  [/\bdecathlon\b/, "Athletics", "decathlon"],
  [/\bheptathlon\b/, "Athletics", "heptathlon"],
];
const TEAM_SPORTS: [RegExp, string][] = [
  [/\bbasketball\b/, "Basketball"],
  [/\b(football|soccer)\b/, "Football"],
  [/\bwater polo\b/, "Water polo"],
  [/\bhandball\b/, "Handball"],
  [/\bhockey\b/, "Field hockey"],
  [/\bvolleyball\b/, "Volleyball"],
  [/\brugby( sevens)?\b/, "Rugby sevens"],
];

export async function olympics(x: Question, get: Get, today: string): Promise<Found | null> {
  if (!/\bolympic/.test(x.q) || !RESULT.test(x.q)) return null;
  const year = finalYear(x);
  if (!year) return unsettled("say which Olympic Games are meant");
  const games = `${year} ${/\bwinter\b/.test(x.q) || year % 4 === 2 ? "Winter" : "Summer"} Olympics`;
  if (/\b(medal table|most (gold )?medals)\b/.test(x.q)) return medalTable(x, get, games, today);
  const men = /\b(mens|men)\b/.test(x.q);
  let sport = "";
  let event = "";
  const dash = /\b(\d{2,5}) ?(m|metres?|meters?)\b( (hurdles|freestyle|backstroke|butterfly|breaststroke|individual medley|steeplechase))?/.exec(x.q.replace(/(\d) (\d{3})\b/g, "$1$2"));
  if (/relay|4 ?x ?\d|mixed/.test(x.q)) return null;
  if (dash) {
    const stroke = dash[4];
    sport = stroke && !/hurdles|steeplechase/.test(stroke) ? "Swimming" : "Athletics";
    const n = Number(dash[1]).toLocaleString("en-US");
    event = sport === "Swimming" ? `${n.replace(",", "")} metre ${stroke}` : stroke === "steeplechase" ? "3000 metres steeplechase" : `${n} metres${stroke ? ` ${stroke}` : ""}`;
  }
  const d = DISCIPLINES.find(([re]) => re.test(x.q));
  if (!event && d) [, sport, event] = d;
  const team = TEAM_SPORTS.find(([re]) => re.test(x.q));
  if (!event && team) (sport = team[1]), (event = "tournament");
  if (!event) return null;
  if (!men && !x.women) return unsettled(`say men's or women's ${sport.toLowerCase()} ${event === "tournament" ? "" : event}`.trim());
  const gender = x.women ? "Women's" : "Men's";
  return fromTitles(x, get, [`${sport} at the ${games} – ${gender} ${event}`], `the ${gender.toLowerCase()} ${event === "tournament" ? sport.toLowerCase() : event} at the ${games}`, today);
}

async function medalTable(x: Question, get: Get, games: string, today: string): Promise<Found> {
  const p = await page(get, `${games} medal table`);
  if (!p) return unsettled(`no medal table found for the ${games}`);
  const top = /\b((?:The )?[A-Z][\w ]+?) (?:topped|led|finished (?:at the )?top of) the medal table\b[^.]*\./.exec(p.text);
  if (!top) return unsettled(`the ${games} medal table article does not state who topped it`, [{ url: p.url, date: "", detail: p.title }]);
  const winner = top[1]!.replace(/^.*?\bThe /, "").replace(/^the /i, "");
  return answerFrom(x, { event: `the ${games} medal table`, winner, url: p.url, quote: top[0], sentence: `${winner} topped the ${games} medal table` }, today);
}

/** An article found by search whose whole title is contained in the question, so it cannot be another event. */
const LOOSE = new Set(["the", "of", "at", "in", "and", "a", "championships", "championship", "tournament", "final", "finals", "song", "contest", "annual", "open", "race"]);

export async function namedContest(x: Question, get: Get, today: string): Promise<Found | null> {
  const year = finalYear(x);
  if (!year || !RESULT.test(x.q) || OTHER_FACT.test(x.q) || EARLIER_ROUND.test(x.q)) return null;
  // one article cannot be assumed to cover a side category of an award
  if (/\b(kopa|yashin|coach|young|rookie)\b/.test(x.q)) return null;
  const asked = new Set(x.q.split(" "));
  const hits = await search(get, keywords(x), 8);
  for (const title of hits) {
    const t = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
    if (!t.includes(String(year)) || !t.every((w) => asked.has(w) || LOOSE.has(w))) continue;
    if (t.filter((w) => !LOOSE.has(w) && w !== String(year)).length === 0) continue;
    const p = await page(get, title);
    const gender = x.women ? true : /\b(men|mens)\b/.test(x.q) ? false : null;
    const result = p && contestResult(p, `the ${p.title}`, gender);
    if (result?.winner) return report(x, result, today);
  }
  return null;
}

export const keywords = (x: Question): string =>
  x.raw
    .replace(/[?"“”]/g, " ")
    .replace(/^\s*(who|what|which|did|has|have|was|is|will|does|were|are)\b/i, " ")
    .replace(/\b(won|win|wins|winner of|the|a|an|did|was)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

