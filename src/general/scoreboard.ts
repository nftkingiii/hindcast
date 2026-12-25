/**
 * The result of one match, read from a scoreboard: NHL and MLB from the leagues' own services, then
 * TheSportsDB (documented API, free key "123", 30 requests a minute). Tried first when a question names
 * two sides. An answer is given only for a match between exactly those sides, on the date asked.
 */
import { datesIn } from "../dates.ts";
import { fixture, mlb, nhl, teamsIn } from "./fixtures.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { TEAMS, type Pool, type Team } from "./teams.ts";
import { longDay, MONTHS, sameName } from "./text.ts";
import { getJson, type Get } from "./web.ts";

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ø/g, "o");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const HINTS: [RegExp, Pool][] = [
  [/\bwnba\b/i, "wnba"],
  [/\bnba\b|(?<!college )(?<!ncaa )\bbasketball\b(?![\s\S]*\bwnba\b)/i, "nba"],
  [/\b(nfl|super bowl)\b/i, "nfl"],
  [/\b(nhl|hockey)\b/i, "nhl"],
  [/\b(mlb|baseball)\b/i, "mlb"],
  [/\b(premier league|epl|la ?liga|serie a|bundesliga|ligue 1|mls|champions league|europa league|conference league|uefa|fa cup|efl|copa del rey|soccer|football club)\b/i, "soccer"],
];
/** A league a static list cannot cover: the names are taken as written. */
const COLLEGE = /\b(ncaa|ncaaf|ncaab|college (football|basketball))\b/i;

export interface Side {
  team: Team;
  /** where each mention starts and ends in the question */
  spans: [number, number][];
}

interface Readings {
  /** the one reading of the names, when there is only one */
  decided: [Side, Side] | null;
  /** a pair for each league the names fit */
  pairs: [Side, Side][];
  /** leagues where one name fits two sides, such as "New York" */
  vague: Pool[];
}

function readings(raw: string): Readings {
  const text = plain(raw);
  const taken: [number, number][] = [];
  const found = new Map<string, { at: [number, number]; alias: string; teams: Team[] }>();
  const aliases = new Map<string, Team[]>();
  for (const t of TEAMS) for (const a of t.aliases) aliases.set(a, [...(aliases.get(a) ?? []), t]);
  // longest names first, so "New York City FC" is not read as "New York"
  for (const [alias, teams] of [...aliases].sort((a, b) => b[0].length - a[0].length)) {
    for (const m of text.matchAll(new RegExp(`(?<![\\w-])${escape(alias)}(?![\\w-])`, "g"))) {
      const at: [number, number] = [m.index, m.index + alias.length];
      if (taken.some(([a, b]) => at[0] < b && a < at[1])) continue;
      taken.push(at);
      found.set(`${at[0]}`, { at, alias, teams });
    }
  }
  const hinted = HINTS.filter(([re]) => re.test(raw)).map(([, p]) => p);
  const pairs: [Side, Side][] = [];
  const named: [Side, Side][] = [];
  const vague: Pool[] = [];
  for (const pool of hinted.length ? hinted : (["nba", "wnba", "nfl", "nhl", "mlb", "soccer"] as Pool[])) {
    const here = new Map<string, Side>();
    const loose: { at: [number, number]; teams: Team[] }[] = [];
    // sides called by something narrower than their city
    const exact = new Set<string>();
    for (const { at, alias, teams } of [...found.values()].sort((a, b) => a.at[0] - b.at[0])) {
      const fits = teams.filter((t) => t.pool === pool);
      if (fits.length > 1) loose.push({ at, teams: fits });
      if (fits.length !== 1) continue;
      const t = fits[0]!;
      if (pool === "soccer" || !t.name.startsWith(`${alias} `)) exact.add(t.name);
      here.set(t.name, { team: t, spans: [...(here.get(t.name)?.spans ?? []), at] });
    }
    if (here.size === 2) {
      // "did New York win" after "Rangers at Kraken" is the Rangers
      for (const { at, teams } of loose) {
        const meant = teams.filter((t) => here.has(t.name));
        if (meant.length === 1) here.get(meant[0]!.name)!.spans.push(at);
      }
      const pair = [...here.values()] as [Side, Side];
      pairs.push(pair);
      if (exact.size === 2) named.push(pair);
    } else if (here.size === 1 && loose.length) vague.push(pool);
  }
  const decided = named.length === 1 ? named[0]! : pairs.length === 1 && !vague.length ? pairs[0]! : null;
  return { decided, pairs, vague };
}

/** The sides named, when exactly two of one kind of team are; null otherwise. */
export function sides(raw: string): [Side, Side] | "ambiguous" | null {
  const { decided, pairs, vague } = readings(raw);
  return decided ?? (pairs.length || vague.length ? "ambiguous" : null);
}

/** Whether a league plays at that time of year. */
function inSeason(pool: Pool, when: When): boolean {
  const month = Number((when.day ?? when.month!).slice(5, 7));
  const day = when.day ? Number(when.day.slice(8)) : 1;
  if (pool === "nba") return month >= 10 || month <= 6;
  if (pool === "nhl") return month >= 9 || month <= 6;
  if (pool === "nfl") return month >= 8 || month <= 2;
  if (pool === "mlb") return (month >= 3 && month <= 10) || (month === 11 && day <= 7);
  if (pool === "wnba") return month >= 5 && month <= 10;
  return true;
}

export interface When {
  day: string | null;
  /** YYYY-MM when only the month was given */
  month: string | null;
}

const SHORT_MONTH = MONTHS.map((m) => m.slice(0, 3));
const MONTH = `(${MONTHS.join("|")}|${SHORT_MONTH.join("|")}|Sept)\\.?`;
const monthNumber = (word: string) => SHORT_MONTH.findIndex((m) => word.slice(0, 3).toLowerCase() === m.toLowerCase()) + 1;
const two = (n: number) => String(n).padStart(2, "0");

/** The date a question means. A date without its year is the latest past day that fits. */
export function whenAsked(raw: string, today: string): When {
  const full = datesIn(raw).at(-1)?.day;
  if (full) return { day: full, month: null };
  const thisYear = Number(today.slice(0, 4));
  const year = /\b(20\d\d)\b/.exec(raw)?.[1];
  const m = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\d)`).exec(raw) ?? null;
  const r = m ? null : new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?![a-z])`).exec(raw);
  if (m || r) {
    const [month, date] = m ? [monthNumber(m[1]!), Number(m[2])] : [monthNumber(r![2]!), Number(r![1])];
    const day = (y: number) => `${y}-${two(month)}-${two(date)}`;
    if (year) return { day: day(Number(year)), month: null };
    return { day: day(day(thisYear) < today ? thisYear : thisYear - 1), month: null };
  }
  const only = new RegExp(`\\b${MONTH}(?![a-z])(?:\\s+(20\\d\\d))?`).exec(raw);
  // "may" the verb is not a month
  if (only && (only[1] !== "May" || only[2])) {
    const month = monthNumber(only[1]!);
    const y = only[2] ? Number(only[2]) : `${thisYear}-${two(month)}` <= today.slice(0, 7) ? thisYear : thisYear - 1;
    return { day: null, month: `${y}-${two(month)}` };
  }
  return { day: null, month: null };
}

export interface Match {
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  /** the date where the match was played */
  day: string;
  /** the same in UTC, which is what the source is searched by */
  utc?: string;
  /** earlier meetings in the same month, when only a month was asked about */
  others?: Match[];
  league: string;
  state: "final" | "live" | "unplayed" | "off";
  extra: string;
  url: string;
}

const KEY = () => process.env.SPORTSDB_KEY || "123";
const POOL_SPORT: Record<Pool, [string, RegExp]> = {
  nba: ["Basketball", /^NBA\b/],
  wnba: ["Basketball", /^WNBA\b/],
  nfl: ["American Football", /^NFL\b/],
  nhl: ["Ice Hockey", /^NHL\b/],
  mlb: ["Baseball", /^MLB\b/],
  soccer: ["Soccer", /./],
};

async function sportsdb(get: Get, home: string, away: string, filter: string): Promise<(Match & { sport: string })[]> {
  const name = (s: string) => plain(s).replace(/\s+/g, "_");
  const url = `https://www.thesportsdb.com/api/v1/json/${KEY()}/searchevents.php?e=${encodeURIComponent(`${name(home)}_vs_${name(away)}`)}${filter}`;
  const data = await getJson(get, url);
  return (data.event ?? []).map((e: any) => {
    const status = String(e.strStatus ?? "");
    const scored = e.intHomeScore != null && e.intAwayScore != null && e.intHomeScore !== "";
    const done = /^(FT|AOT|AP|AET|PEN|FINAL|Match Finished|Finished)/i.test(status) || (!status && scored);
    // the source leaves its "postponed" mark on matches that were later played, so a full-time score wins
    const off = /postpon|cancel|abandon|^(PST|CANC|ABD|AWD|WO)$/i.test(status) || (e.strPostponed === "yes" && !(done && scored));
    return {
      home: String(e.strHomeTeam),
      away: String(e.strAwayTeam),
      homeScore: scored ? Number(e.intHomeScore) : null,
      awayScore: scored ? Number(e.intAwayScore) : null,
      // without a local time the source repeats the UTC date, and a US evening game is a day earlier there
      day:
        /^(NBA|WNBA|NFL|NHL|MLB)\b/.test(String(e.strLeague)) && !e.strTimeLocal && e.strTime && String(e.strTime) < "08:00" && (e.dateEventLocal || e.dateEvent) === e.dateEvent
          ? shift(String(e.dateEvent), -1)
          : String(e.dateEventLocal || e.dateEvent),
      utc: String(e.dateEvent),
      league: String(e.strLeague ?? "").replace(/^(English|Spanish|Italian|German|French|American) (?=.*(League|Liga|Serie|Ligue|Bundesliga|Soccer))/, ""),
      sport: String(e.strSport ?? ""),
      state: off ? "off" : done && scored ? "final" : !status || /^(NS|TBD|Not Started)$/i.test(status) ? "unplayed" : "live",
      extra: /^(AOT)$/i.test(status) ? "after overtime" : /^(AET)$/i.test(status) ? "after extra time" : /^(AP|PEN)$/i.test(status) ? "after a shoot-out" : "",
      url,
    };
  });
}

const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 864e5).toISOString().slice(0, 10);

/** Both sides must be the ones asked about: a route never answers about a different match. */
const between = (m: { home: string; away: string }, names: [string, string]) =>
  (same(m.home, names[0]) && same(m.away, names[1])) || (same(m.home, names[1]) && same(m.away, names[0]));
function same(a: string, b: string): boolean {
  if (plain(a).toLowerCase() === plain(b).toLowerCase()) return true;
  const team = (n: string) => TEAMS.filter((t) => t.aliases.some((x) => x.toLowerCase() === plain(n).toLowerCase())).map((t) => `${t.pool}:${t.name}`);
  const known = team(a);
  return team(b).length || known.length ? team(b).some((t) => known.includes(t)) : sameName(plain(a), plain(b));
}

async function official(get: Get, pool: Pool, day: string, names: [string, string]): Promise<Match | null> {
  const load = pool === "nhl" ? nhl : pool === "mlb" ? mlb : null;
  if (!load) return null;
  const games = (await load(get, day).catch(() => [])).filter((g) => between(g, names));
  if (games.length !== 1) return null;
  const g = games[0]!;
  const how = /, (OT|SO)$/.exec(g.note)?.[1];
  return {
    home: names.find((n) => same(g.home, n))!,
    away: names.find((n) => same(g.away, n))!,
    homeScore: g.final ? g.homeScore : null,
    awayScore: g.final ? g.awayScore : null,
    day,
    league: pool.toUpperCase(),
    state: g.final ? "final" : "unplayed",
    extra: how === "OT" ? "after overtime" : how === "SO" ? "after a shoot-out" : "",
    url: g.url,
  };
}

/** The latest finished match of the two in a month, from the league's own schedule. */
async function officialMonth(get: Get, pool: "nhl" | "mlb", month: string, names: [string, string], today: string): Promise<Match | null> {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const found: Match[] = [];
  const add = (day: string, home: string, away: string, hs: number, as: number, extra: string, url: string) => {
    if (day.startsWith(month) && day < today && between({ home, away }, names))
      found.push({ home: names.find((n) => same(home, n))!, away: names.find((n) => same(away, n))!, homeScore: hs, awayScore: as, day, league: pool.toUpperCase(), state: "final", extra, url });
  };
  try {
    if (pool === "mlb") {
      const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${month}-01&endDate=${month}-${last}`;
      for (const d of (await getJson(get, url)).dates ?? [])
        for (const g of d.games ?? [])
          if (g.status.abstractGameState === "Final" && typeof g.teams.home.score === "number")
            add(d.date, g.teams.home.team.name, g.teams.away.team.name, g.teams.home.score, g.teams.away.score, "", url);
    } else {
      const name = (t: any) => [t.placeName?.default, t.commonName?.default].filter(Boolean).join(" ").replace(/^(.+) \1/, "$1");
      for (let start = 1; start <= last; start += 7) {
        const url = `https://api-web.nhle.com/v1/schedule/${month}-${two(start)}`;
        for (const d of (await getJson(get, url)).gameWeek ?? [])
          for (const g of d.games ?? []) {
            const how = g.gameOutcome?.lastPeriodType;
            if (/^(OFF|FINAL)$/.test(g.gameState))
              add(d.date, name(g.homeTeam), name(g.awayTeam), g.homeTeam.score, g.awayTeam.score, how === "OT" ? "after overtime" : how === "SO" ? "after a shoot-out" : "", url);
          }
      }
    }
  } catch {
    return null;
  }
  const [latest, ...others] = found.sort((a, b) => b.day.localeCompare(a.day));
  return latest ? { ...latest, others } : null;
}

/** The match asked about, or why there is none to report. */
async function lookUp(get: Get, pool: Pool | null, order: [string, string], fixed: boolean, when: When, today: string, date: number | null): Promise<Match | string> {
  const fits = (m: Match & { sport: string }) => between(m, order) && (!pool || (m.sport === POOL_SPORT[pool][0] && POOL_SPORT[pool][1].test(m.league)));
  const [home, away] = order;
  const orders: [string, string][] = [
    [home, away],
    [away, home],
  ];
  if (when.day) {
    if (pool) {
      const own = await official(get, pool, when.day, order);
      if (own) return own;
    }
    // US evenings fall on the next day in UTC, so look a day either side; the likeliest first, as requests are few
    const [day, next, last] = [when.day, shift(when.day, 1), shift(when.day, -1)];
    const [as, swapped] = orders as [[string, string], [string, string]];
    const tries: [[string, string], string][] = fixed
      ? [[as, day], [as, next], [as, last], [swapped, day]]
      : [[as, day], [swapped, day], [as, next], [swapped, next], [as, last], [swapped, last]];
    let near: Match | null = null;
    for (const [[h, a], d] of tries) {
      // a match found a day early is kept while the next day is tried, in case the sides met twice
      if (near && d !== next) continue;
      const hit = (await sportsdb(get, h, a, `&d=${d}`)).find((m) => fits(m) && (m.utc ?? m.day) === d);
      if (hit?.day === when.day) return hit;
      near ??= hit ?? null;
    }
    if (near) return near;
    return `no match between ${home} and ${away} on or next to ${longDay(when.day)} was found`;
  }
  if (when.month && (pool === "nhl" || pool === "mlb")) {
    const own = await officialMonth(get, pool, when.month, order, today);
    if (own) return own;
  }
  // no day given: each way round, this season and then the one before
  const year = Number((when.month ?? today).slice(0, 4));
  const split = pool !== "nfl" && pool !== "mlb" && pool !== "wnba";
  const from = split && Number((when.month ?? today).slice(5, 7)) < 7 ? year - 1 : year;
  for (const y of [from, from - 1]) {
    const season = split ? `${y}-${y + 1}` : `${y}`;
    const all: Match[] = [];
    for (const [h, a] of orders) all.push(...(await sportsdb(get, h, a, `&s=${season}`)).filter(fits));
    const played = all
      .filter((m) => m.state === "final" && m.day < today && (!when.month || m.day.startsWith(when.month)) && (!date || Number(m.day.slice(8)) === date))
      .sort((a, b) => b.day.localeCompare(a.day));
    if (played[0]) return played[0];
    if (when.month) break;
  }
  return `no completed match between ${home} and ${away}${when.month ? ` in ${MONTHS[Number(when.month.slice(5)) - 1]} ${when.month.slice(0, 4)}` : ""} was found`;
}

const UNIT: Record<string, string> = { nba: "points", wnba: "points", nfl: "points", nhl: "goals", mlb: "runs", soccer: "goals" };
const NUMBER = "(\\d+(?:\\.\\d+)?)";

/** What the question asks of a finished match: the answer, and yes or no where it is that kind of question. */
export function verdict(x: Question, m: Match, asked: [Side, Side] | null, names: [string, string], unit: string): { happened: boolean; lead: string } | string {
  const q = plain(x.raw);
  const lower = q.toLowerCase();
  if (/\b(half[- ]?time|first half|second half|quarter|first period|1st|scor(?:ed|es) first|first (?:goal|touchdown|basket)|who scored|assists|rebounds|yards|corners|cards)\b/.test(lower))
    return "only the final score is read, not parts of the match or player figures";
  const hs = m.homeScore!;
  const as = m.awayScore!;
  const of = (name: string) => (same(m.home, name) ? hs : as);
  const other = (name: string) => (same(m.home, name) ? as : hs);
  const total = hs + as;

  // where each asked side is mentioned, in the question's own order
  const mentions = names
    .flatMap((name, i) => (asked ? asked[i]!.spans : [...q.matchAll(new RegExp(escape(plain(name)), "gi"))].map((s) => [s.index, s.index + s[0].length] as [number, number])).map(([a, b]) => ({ name, a, b })))
    .sort((p, r) => p.a - r.a);
  // "did City avoid defeat": one word of a name, where the other side's name lacks it
  names.forEach((name, i) => {
    for (const word of plain(name).split(" ")) {
      if (word.length < 4 || plain(names[1 - i]!).split(" ").includes(word)) continue;
      for (const s of q.matchAll(new RegExp(`\\b${escape(word)}\\b`, "g")))
        if (!mentions.some((m) => s.index < m.b && m.a < s.index + word.length)) mentions.push({ name, a: s.index, b: s.index + word.length });
    }
  });
  mentions.sort((p, r) => p.a - r.a);
  const before = (at: number) => mentions.filter((s) => s.b <= at).at(-1)?.name ?? null;
  const after = (at: number) => mentions.find((s) => s.a >= at)?.name ?? null;

  // in football "full time" is the ninety minutes: a match that went to extra time or penalties was level then
  if (/\bat full[- ]time\b/.test(lower) && /extra time|shoot-out/.test(m.extra)) {
    const draw = /\bdraw\b/.test(lower);
    return { happened: draw, lead: `${draw ? "Yes" : "No"}. It was level at full time.` };
  }

  const regulation = /\b(in regulation|regulation time|in 90 minutes|in normal time)\b/.test(lower);
  if (regulation && m.extra && /\b(beat|win|won|defeat)/.test(lower))
    return { happened: false, lead: "No. It was level after regulation time." };

  // how much one side scored: "did X score more than 17.5 points", "at least one goal"
  const own = /\bscor\w*\s+(more than|over|at least|fewer than|less than|under)\s+(\d+(?:\.5)?|one|two|three|four|five)\b|\bscor\w*\s+(a|\d+)\s+or more\b/.exec(lower);
  if (own && !/\b(both|combined|total)\b[^.?:]{0,25}$/.test(lower.slice(0, own.index)) && before(own.index)) {
    const team = before(own.index)!;
    const word = own[2] ?? own[3]!;
    const n = ({ a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 } as Record<string, number>)[word] ?? Number(word);
    const how = own[1] ?? "at least";
    const yes = how === "at least" ? of(team) >= n : /more|over/.test(how) ? of(team) > n : of(team) < n;
    return { happened: yes, lead: `${yes ? "Yes" : "No"}. ${team} scored ${of(team)}.` };
  }

  // "laying 1.5" is -1.5 and "getting 1.5" is +1.5
  const worded = q.replace(/\b(?:laying|giving) (\d+(?:\.\d+)?)/i, "-$1 spread").replace(/\b(?:getting|receiving) (\d+(?:\.\d+)?)/i, "+$1 spread");
  const spread = /(?<![\d/])([+-]\d+(?:\.\d+)?)(?![\d-])/.exec(worded);
  if (spread && /\b(cover\w*|spread|side|handicap|line)\b/.test(lower)) {
    const team = before(spread.index) ?? after(spread.index) ?? names[0];
    const margin = of(team) - other(team);
    const net = margin + Number(spread[1]);
    if (!net) return `${team} ${spread[1]} is a push at this score`;
    const how = margin > 0 ? `won by ${margin}` : margin < 0 ? `lost by ${-margin}` : "drew";
    return { happened: net > 0, lead: `${net > 0 ? "Yes" : "No"}. ${team} ${how}, so ${spread[1]} ${net > 0 ? "covered" : "did not cover"}.` };
  }

  if (/\bboth (teams|sides) (to )?scor/.test(lower)) {
    const yes = hs > 0 && as > 0;
    return { happened: yes, lead: yes ? "Yes, both sides scored." : "No, one side did not score." };
  }

  const margin = new RegExp(`\\b(?:margin[^.?]{0,25}?|by )${NUMBER}(?: (?:or more|or greater|plus)|\\+)|\\b(?:at least|more than|over) ${NUMBER}[- ](?:point|goal|run)s? (?:margin|win)|\\bby (?:at least|more than|over) ${NUMBER}\\b`).exec(lower);
  if (margin) {
    const need = Number(margin[1] ?? margin[2] ?? margin[3]);
    const strict = /more than|over/.test(margin[0]) && !/or more|at least/.test(margin[0]);
    // "did X win by N or more" is about X; "was the margin N or more" is about either side
    const acted = /\b(win|won|beat|defeat\w*)\b/.exec(lower);
    const team = acted && !/margin of victory|winning margin/.test(lower) ? before(acted.index) : null;
    const by = team ? of(team) - other(team) : Math.abs(hs - as);
    const yes = strict ? by > need : by >= need;
    return { happened: yes, lead: `${yes ? "Yes" : "No"}. The margin was ${Math.abs(hs - as)}${team && by < 0 ? `, against ${team}` : ""}.` };
  }

  const sumAsked = /\b(total|totals|combined|altogether|in all|aggregate|over\/under|o\/u)\b|\b(over|under) \d+\.5\b/.test(lower);
  const forOne = new RegExp(`\\b(?:(?:points?|goals?|runs?) (?:total |count )?(?:for|by|did)|total for|how many (?:points|goals|runs) did|final points count for)\\b`).exec(lower);
  // "settle the 220.5 total for A/B" is both sides' sum
  if (forOne && !/\d+\.5[ -](?:\w+ )?total/.test(lower)) {
    const team = after(forOne.index) ?? before(forOne.index) ?? names[0];
    return { happened: true, lead: `${team} scored ${of(team)} ${of(team) === 1 ? unit.slice(0, -1) : unit}.` };
  }
  if (sumAsked) {
    const line = /\b(?:over|under|line|total of|total)\s+(?:the )?(\d+\.5)\b|\b(\d+\.5)\b(?=[ -]?(?:total|points|goals|runs|line))/.exec(lower) ?? /(\d+\.5)/.exec(lower);
    if (line) {
      const at = Number(line[1] ?? line[2]);
      const went = total > at ? "over" : "under";
      const open = /\b(over|under)\/(under|over)\b|which side|over or under/.test(lower);
      const said = /\b(more than|over|above|exceed\w*|clear\w*)\s+(?:the )?\d+\.5|\b(?:go(?:es)?|went|finish\w*|land\w*) over\b/.test(lower)
        ? "over"
        : /\b(fewer than|less than|under|below)\s+(?:the )?\d+\.5|\b(?:go(?:es)?|went|finish\w*|land\w*|stay\w*) under\b/.test(lower)
          ? "under"
          : null;
      const side = open ? null : said;
      return { happened: side ? side === went : true, lead: `${side ? (side === went ? "Yes. " : "No. ") : ""}${total} combined, ${went} ${at}.` };
    }
    return { happened: true, lead: `${total} combined ${unit}.` };
  }

  const winner = hs > as ? m.home : as > hs ? m.away : null;
  if (/\b(end\w* (?:in )?a draw|was (?:it )?a draw|did .{0,60}\bdraw\b|finish\w* level|draw with|drew with|end\w* level|tied?\?)/.test(lower))
    return { happened: !winner, lead: winner ? "No, it was not a draw." : "Yes, it was a draw." };

  // a yes-or-no about one side winning or losing
  const undefeated = /\b(avoid\w* (?:a )?(?:defeat|losing|loss)|unbeaten|not lose)\b/.exec(lower);
  const subjectOfIt = undefeated && before(undefeated.index);
  if (subjectOfIt) {
    const yes = of(subjectOfIt) >= other(subjectOfIt);
    return { happened: yes, lead: yes ? "Yes." : "No." };
  }
  const favour = /\b(?:win|victory) for /.exec(lower);
  const verb = /\b(beat|beats|defeat|defeats|defeated|win|won|wins|victory|prevail\w*|lose|loses|lost)\b/.exec(lower);
  const market = /\bP1\b[\s\S]*\bP2\b/.test(x.raw);
  const yesNo = market || favour || (verb && (/\b(did|will|has|have|was|is|can|whether|if|to|resolve)\b/.test(lower.slice(0, verb.index)) || /\?\s*$/.test(x.raw))) ;
  const open = /\bwho\b|\bwhich (team|side|club)\b|\bwhat (was|were|is) the (result|score|final)/.test(lower) && !/\b(yes or no|resolve (it )?yes)\b/.test(lower);
  if (yesNo && !open) {
    const subject = favour ? after(favour.index) : (before(verb!.index) ?? null);
    if (subject) {
      const losing = !favour && /^(lose|loses|lost)$/.test(verb![1]!);
      const yes = (losing ? of(subject) < other(subject) : of(subject) > other(subject)) !== /\b(fail\w* to|not) (beat|win|defeat)/.test(lower);
      const did = of(subject) > other(subject) ? "won" : of(subject) < other(subject) ? "lost" : "drew";
      const lead = yes ? "Yes." : did === "drew" ? "No, a draw." : "No.";
      return { happened: yes, lead: market ? `${yes ? "P1" : "P2"}. ${lead}` : lead };
    }
  }
  if (/\b(finished|over\b(?! \d)|complete\w*|been played|status|ended)\b/.test(lower)) return { happened: true, lead: "Yes, finished." };
  // a statement that one side won is a proposition, never just a request for the score
  if (verb && !open && /\b(wins?|beats?|defeats?)\b/.test(lower) && !/\bwinner\b/.test(lower)) return "could not tell which side the proposition is about";
  return { happened: true, lead: winner ? (/\bwinner\?/.test(lower) ? `${winner} won.` : "") : "A draw." };
}

/** A question about something other than one match, even though it names two sides. */
const OTHER = /\b(trade[ds]?|sign(?:ed|s|ing)?|transfer\w*|hire[ds]?|fire[ds]?|injur\w*|suspend\w*|attendance|tickets?|odds|merge\w*|acquire\w*|champions?(?! league)|championship|title|playoff series|series|season|standings?|table|super bowl|world series|stanley cup|finals)\b/i;

/** Looks the two sides up in their league. */
async function meeting(x: Question, get: Get, today: string, named: [Side, Side] | null, names: [string, string], when: When): Promise<Match | string> {
  const pool = named ? named[0].team.pool : null;
  const [first, second] = named ? [named[0].spans[0]!, named[1].spans[0]!] : [null, null];
  const gap = first && second ? plain(x.raw).slice(first[1], second[0]) : "";
  const awayFirst = /^\W*(?:\bat\b|@)/i.test(gap);
  const homeFirst = /^\W*(?:\(?host(?:s|ed|ing)\b)/i.test(gap);
  // "A vs B" puts the home side first in football; "at", "@" and "hosting" say which it is
  const order: [string, string] = awayFirst ? [names[1], names[0]] : [names[0], names[1]];
  // "on the 7th": the month is not said, so only a meeting on that day of a month will do
  const nth = when.day || when.month ? null : /\bon the (\d{1,2})(?:st|nd|rd|th)\b/i.exec(x.raw);
  return lookUp(get, pool, order, awayFirst || homeFirst || pool === "soccer", when, today, nth ? Number(nth[1]) : null);
}

const bothNames = (pair: [Side, Side]): [string, string] => [pair[0].team.name, pair[1].team.name];
const UNCLEAR = "those names fit more than one team; give both team names and the league";
/** Words that make a question with two city names one about a match. */
const PLAYED = /\b(vs?\.?|at|won|win|wins|beat|score\w*|result|final|game|match|played|cover\w*)\b|@/i;

export async function scoreboard(x: Question, get: Get, today: string): Promise<Found | null> {
  const read = readings(x.raw);
  const unclear = !read.decided && (read.pairs.length > 0 || read.vague.length > 0);
  const college = !read.decided && !unclear && COLLEGE.test(x.raw) ? teamsIn(x.raw) : [];
  if (!read.decided && !unclear && college.length !== 2) return null;
  if (OTHER.test(x.raw)) return null;

  const when = whenAsked(x.raw, today);
  if (when.day && when.day > today) return unsettled(`${longDay(when.day)} has not come yet`);
  let named = read.decided;
  let match: Match | string | null = null;
  try {
    if (unclear) {
      // a date or month leaves only the leagues then playing, and of those the one with such a match
      if (!(when.day || when.month) || !PLAYED.test(x.raw)) return unsettled(UNCLEAR);
      const playing = read.pairs.filter((p) => inSeason(p[0].team.pool, when));
      if (!playing.length || read.vague.some((p) => inSeason(p, when))) return unsettled(UNCLEAR);
      if (playing.length === 1) named = playing[0]!;
      else {
        const met: { pair: [Side, Side]; match: Match }[] = [];
        for (const pair of playing) {
          const found = await meeting(x, get, today, pair, bothNames(pair), when);
          if (typeof found !== "string") met.push({ pair, match: found });
        }
        if (met.length !== 1) return unsettled(UNCLEAR);
        named = met[0]!.pair;
        match = met[0]!.match;
      }
    }
  } catch (e) {
    return unsettled(`the scoreboard could not be read: ${(e as Error).message}`);
  }
  const names: [string, string] = named ? bothNames(named) : [college[0]!, college[1]!];
  const pool = named ? named[0].team.pool : null;
  const unit = UNIT[pool ?? (/basketball|ncaab/i.test(x.raw) ? "nba" : "nfl")]!;
  try {
    match ??= await meeting(x, get, today, named, names, when);
  } catch (e) {
    match = `the scoreboard could not be read: ${(e as Error).message}`;
  }
  if (typeof match === "string") {
    // the season articles know some matches the scoreboard does not
    const other = when.day ? await fixture({ ...x, day: when.day, bound: "on" }, get, today).catch(() => null) : null;
    return other && other.happened !== null ? other : unsettled(match);
  }
  const league = match.league;
  const first2 = [
    { name: match.home, score: match.homeScore },
    { name: match.away, score: match.awayScore },
  ].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const line = match.homeScore === null || match.awayScore === null ? `${match.away} at ${match.home}` : first2.map((t) => `${t.name} ${t.score}`).join(", ");
  const stated = `${line}${match.extra ? ` ${match.extra}` : ""} (${league}, ${longDay(match.day)})`;
  const evidence = [{ url: match.url, date: match.day, detail: stated }];
  if (match.state !== "final") {
    const why = match.state === "off" ? "was postponed or called off" : match.state === "live" ? "is not finished yet" : "has no final score in the source";
    return unsettled(`${match.away} at ${match.home} (${league}, ${longDay(match.day)}) ${why}`, evidence);
  }
  if (match.others?.length) {
    const all = [...match.others].reverse().concat(match);
    const list = all.map((m) => `${m.home} ${m.homeScore}, ${m.away} ${m.awayScore} on ${longDay(m.day)}`).join("; ");
    const text = `They met ${all.length} times that month: ${list}.`;
    // a yes or no depends on which of them is meant
    if (/^\W*(did|was|is|has|have|will|resolve)\b|\b(cover|over|under)\b/i.test(x.raw)) return unsettled(`give the date. ${text}`, evidence);
    return { happened: true, answer: text, reason: text, date: match.day, evidence, confidence: 0.9 };
  }
  const said = verdict(x, match, named || null, names, unit);
  if (typeof said === "string") return unsettled(`${said}. Final score: ${stated}`, evidence);
  const won = match.homeScore! > match.awayScore! ? match.home : match.awayScore! > match.homeScore! ? match.away : null;
  const moved = when.day && when.day !== match.day ? ` The source dates it ${longDay(match.day)}.` : "";
  const latest = when.day ? "" : when.month ? " This is the latest meeting found in that month." : " This is the most recent meeting found.";
  const answer = `${said.lead ? `${said.lead} ` : ""}${stated}.${moved}${latest}`;
  return { happened: said.happened, ...(won ? { winner: won } : {}), answer, reason: stated, date: match.day, evidence, confidence: match.url.includes("thesportsdb") ? 0.9 : 0.97 };
}

/** "A at B Winner?" with no date: the latest games that fit, with their results, never one picked among them. */
export async function meetings(get: Get, teams: { away: string; home: string }, today: string): Promise<Found> {
  const pool = TEAMS.find((t) => t.name === teams.home)!.pool;
  const names: [string, string] = [teams.home, teams.away];
  let games: Match[] = [];
  try {
    if (pool === "mlb") {
      const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${shift(today, -300)}&endDate=${today}&fields=dates,date,games,status,abstractGameState,teams,home,away,team,name,score`;
      for (const d of (await getJson(get, url)).dates ?? [])
        for (const g of d.games ?? [])
          if (g.status.abstractGameState === "Final" && g.teams.home.team.name === teams.home && g.teams.away.team.name === teams.away)
            games.push({ home: teams.home, away: teams.away, homeScore: g.teams.home.score, awayScore: g.teams.away.score, day: d.date, league: "MLB", state: "final", extra: "", url });
    } else {
      const year = Number(today.slice(0, 4));
      const split = pool !== "nfl" && pool !== "wnba";
      for (const y of [year, year - 1]) {
        const season = split ? `${Number(today.slice(5, 7)) < 7 ? y - 1 : y}-${Number(today.slice(5, 7)) < 7 ? y : y + 1}` : `${y}`;
        games = (await sportsdb(get, names[0], names[1], `&s=${season}`)).filter((m) => m.sport === POOL_SPORT[pool][0] && between(m, names) && m.state === "final" && m.day < today);
        if (games.length) break;
      }
    }
  } catch (e) {
    return unsettled(`the scoreboard could not be read: ${(e as Error).message}`);
  }
  const latest = games.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 4);
  if (!latest.length) return unsettled(`no finished game of ${teams.away} at ${teams.home} was found; give its date`);
  const list = latest.map((m) => `${longDay(m.day)}: ${m.away} ${m.awayScore}, ${m.home} ${m.homeScore}`).join("; ");
  return unsettled(`the title gives no date and more than one game fits; say which date is meant. Latest ${teams.away} at ${teams.home} results: ${list}`, [{ url: latest[0]!.url, date: latest[0]!.day, detail: list }]);
}
