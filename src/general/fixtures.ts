/**
 * One match on one day. MLB and NHL from the leagues' own stats services; everything else from the
 * fixture lists in a team's Wikipedia season article.
 */
import { datesIn } from "../dates.ts";
import { answerFrom, missed, unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { longDay, MONTHS, sameName } from "./text.ts";
import { getJson, type Get } from "./web.ts";
import { fields, first, page, plain, search, stripNoise, templateAt } from "./wiki.ts";

/** The side or sides named in a fixture question. */
export function teamsIn(raw: string): string[] {
  let s = raw.replace(/[?]+$/, "");
  for (const d of datesIn(s).reverse()) s = s.slice(0, d.index) + " | " + s.slice(d.index + d.length);
  s = s.replace(/\b(19|20)\d\d([-–]\d\d)?\b/g, "|");
  const NAME = "((?:[A-Z0-9][\\w.'&’-]*)(?:\\s+(?:(?:de|of|and|&)\\s+)?[A-Z0-9][\\w.'&’-]*){0,4})";
  const clean = (n: string) => n.replace(/^(The|Did|Was|Who|What|In|On)\s+/g, "").replace(/['’]s$/, "").replace(/\s+(Did|Win|Beat|Game|Match|NBA|NFL|MLB|NHL)$/g, "").trim();
  const pair =
    new RegExp(`${NAME}\\s+(?:vs?\\.?|versus|against|beat|beats|defeat(?:ed)?|play(?:ed)? (?:against )?|draw with|drew with|lose to|lost to|host(?:ed)?)\\s+(?:the\\s+)?${NAME}`).exec(s) ??
    new RegExp(`[Bb]etween\\s+(?:the\\s+)?${NAME}\\s+and\\s+(?:the\\s+)?${NAME}`).exec(s);
  if (pair) return [clean(pair[1]!), clean(pair[2]!)].filter(Boolean);
  const one = new RegExp(`(?:\\bDid|\\bdid|\\bWill)\\s+(?:the\\s+)?${NAME}\\s+(?:win|lose|draw)\\b`).exec(s);
  return one ? [clean(one[1]!)] : [];
}

type Game = { home: string; away: string; homeScore: number; awayScore: number; url: string; note: string; final: boolean };

export async function mlb(get: Get, day: string): Promise<Game[]> {
  const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${day}`;
  const data = await getJson(get, url);
  return (data.dates?.[0]?.games ?? []).map((g: any) => ({
    home: g.teams.home.team.name,
    away: g.teams.away.team.name,
    homeScore: g.teams.home.score,
    awayScore: g.teams.away.score,
    final: g.status.abstractGameState === "Final" && typeof g.teams.home.score === "number",
    url,
    note: "MLB",
  }));
}

export async function nhl(get: Get, day: string): Promise<Game[]> {
  const url = `https://api-web.nhle.com/v1/score/${day}`;
  const data = await getJson(get, url);
  const name = (t: any) => [t.placeName?.default, t.commonName?.default ?? t.name?.default].filter(Boolean).join(" ").replace(/^(.+) \1/, "$1");
  return (data.games ?? []).map((g: any) => ({
    home: name(g.homeTeam),
    away: name(g.awayTeam),
    homeScore: g.homeTeam.score,
    awayScore: g.awayTeam.score,
    final: /^(OFF|FINAL)$/.test(g.gameState),
    url,
    note: g.gameOutcome?.lastPeriodType && g.gameOutcome.lastPeriodType !== "REG" ? `NHL, ${g.gameOutcome.lastPeriodType}` : "NHL",
  }));
}

/** Season labels a team article may use for a day: European and US winter leagues span two years. */
export function seasonsFor(day: string): string[] {
  const y = Number(day.slice(0, 4));
  const from = Number(day.slice(5, 7)) >= 7 ? y : y - 1;
  return [`${from}–${String(from + 1).slice(2)}`, String(y), ...(Number(day.slice(5, 7)) <= 2 ? [String(y - 1)] : [])];
}

/** Matches on `day` listed in a season article, from both fixture templates and game-log tables. */
export function gamesIn(wikitext: string, day: string, club: string, url: string): Game[] {
  const w = stripNoise(wikitext);
  const games: Game[] = [];
  for (const m of w.matchAll(/\{\{\s*(football ?box[^|{}]*|footballbox[^|{}]*)(?=\|)/gi)) {
    const body = templateAt(w, m.index);
    if (!body) continue;
    const f = fields(body);
    if (datesIn(plain(f.date))[0]?.day !== day) continue;
    const score = /(\d+)\s*[–-]\s*(\d+)/.exec(plain(f.score));
    const pens = plain(f.penaltyscore);
    games.push({
      home: first(f.team1),
      away: first(f.team2),
      homeScore: score ? Number(score[1]) : 0,
      awayScore: score ? Number(score[2]) : 0,
      final: !!score,
      url,
      note: pens ? `penalties ${pens}` : "",
    });
  }
  if (games.length) return games;

  const month = MONTHS[Number(day.slice(5, 7)) - 1]!;
  const d = Number(day.slice(8));
  const written = new RegExp(`(\\b${month.slice(0, 3)}[a-z]*\\.?\\s+${d}\\b(?!\\d)|\\b${d}\\s+${month.slice(0, 3)}[a-z]*\\b)`, "i");
  for (const row of w.split(/\n\s*\|-/)) {
    if (!written.test(row)) continue;
    const nba = /\{\{\s*NBA game\s*\|[^{}]*?pf\s*=\s*(\d+)[^{}]*?pa\s*=\s*(\d+)/i.exec(row) ?? null;
    const wl = /\b(W|L|T)\b'*\s*(?:\|\s*)?(\d+)\s*[–-]\s*(\d+)/.exec(plain(row));
    if (!nba && !wl) continue;
    let us = nba ? Number(nba[1]) : Number(wl![2]);
    let them = nba ? Number(nba[2]) : Number(wl![3]);
    // the letter, not the order of the figures, says who won
    if (!nba && ((wl![1] === "W" && us < them) || (wl![1] === "L" && us > them))) [us, them] = [them, us];
    const links = [...row.matchAll(/\[\[([^\]|#]+)(?:\|([^\]]*))?\]\]/g)].map((l) => l[1]!.replace(/^\d{4}([–-]\d\d)?\s+/, "").replace(/\s+season$/i, ""));
    // a link to the other side's season article names the opponent; event and venue links do not
    const seasons = [...row.matchAll(/\[\[\d{4}(?:[–-]\d\d)?\s+([^\]|#]+?)\s+season[|\]]/g)].map((l) => l[1]!);
    const opponent = seasons.find((l) => !sameName(l, club)) ?? links.find((l) => !/\(|stadium|arena|center|centre|field|garden|overtime|bowl|forum/i.test(l) && !sameName(l, club));
    if (opponent) games.push({ home: club, away: opponent, homeScore: us, awayScore: them, final: true, url, note: "" });
  }
  return games;
}

async function fromSeasonArticles(get: Get, teams: string[], day: string, q: string): Promise<Game[]> {
  const sportWord = /\b(nfl|nba|mlb|nhl|rugby|cricket)\b/.exec(q)?.[1] ?? "";
  for (const team of teams) {
    for (const season of seasonsFor(day).slice(0, 2)) {
      const hits = await search(get, `${season} ${team} season ${sportWord}`.trim(), 5);
      const title = hits.find((t) => {
        const m = /^(\d{4}(?:–\d\d)?) (.+) season$/.exec(t);
        return m && m[1] === season && sameName(m[2]!.replace(/ (F\.?C\.?|A\.?F\.?C\.?)$/, ""), team) && !/women/i.test(t);
      });
      if (!title) continue;
      const p = await page(get, title);
      if (!p) continue;
      const club = title.replace(/^\S+ /, "").replace(/ season$/, "").replace(/ (F\.C\.|A\.F\.C\.)$/, "");
      const games = gamesIn(p.wikitext, day, club, p.url);
      if (games.length) return games;
    }
  }
  return [];
}

export async function fixture(x: Question, get: Get, today: string): Promise<Found | null> {
  const teams = teamsIn(x.raw);
  if (!teams.length || !/\b(beat|beats|win|won|lose|lost|score|result|defeat\w*|draw|drew|match|game|play\w*)\b/.test(x.q)) return null;
  if (!x.day || x.bound !== "on") {
    return teams.length === 2 ? unsettled(`give the date of the ${teams[0]} v ${teams[1]} match; the sides may have met more than once`) : null;
  }
  const day = x.day;
  if (day >= today) return unsettled(`${day} is not over yet (today is ${today})`);

  const played = (g: Game) => teams.every((t) => sameName(t, g.home) || sameName(t, g.away));
  // one bare nickname with no sport named ("Giants") could be any of several leagues
  const vague = teams.length === 1 && teams[0]!.split(" ").length === 1;
  const official: [RegExp, (g: Get, d: string) => Promise<Game[]>][] = [
    [/\b(mlb|baseball|runs|innings)\b/, mlb],
    [/\b(nhl|hockey|ice)\b/, nhl],
  ];
  const named = official.filter(([re]) => re.test(x.q));
  const other = /\b(nfl|nba|wnba|soccer|football|basketball|cricket|rugby|premier|liga|league cup|champions league)\b/.test(x.q);
  const services = named.length ? named : other || vague ? [] : official;
  let games: Game[] = [];
  for (const [, load] of services) {
    games = (await load(get, day).catch(() => [])).filter(played);
    if (games.length) break;
  }
  if (!games.length && !vague) games = (await fromSeasonArticles(get, teams, day, x.q)).filter(played);

  if (!games.length) return missed(`no match between those sides on ${longDay(day)} was found in the sources read`);
  if (games.length > 1) return unsettled(`more than one match fits on ${longDay(day)}; name the sport and both sides`);
  const g = games[0]!;
  if (!g.final) return unsettled(`the source shows no final score for ${g.away} v ${g.home} on ${longDay(day)}`, [{ url: g.url, date: day, detail: "not final" }]);
  const [w, ws, l, ls] = g.homeScore >= g.awayScore ? [g.home, g.homeScore, g.away, g.awayScore] : [g.away, g.awayScore, g.home, g.homeScore];
  const score = `${w} ${ws}–${ls} ${l}${g.note ? ` (${g.note})` : ""}`;
  if (ws === ls && !/penalties/.test(g.note)) {
    const said = `${g.home} ${g.homeScore}–${g.awayScore} ${g.away} on ${longDay(day)} was a draw`;
    const claim = /\bdr[ae]w\b/.test(x.q) ? !x.negated : x.open ? true : x.negated;
    return { happened: claim, answer: `${said}.`, reason: said, date: day, evidence: [{ url: g.url, date: day, detail: said }], confidence: 0.9 };
  }
  let winner = w;
  if (ws === ls) {
    const pens = /penalties (\d+)\D+(\d+)/.exec(g.note);
    if (!pens) return unsettled(`${score}: the shoot-out winner is not readable`);
    winner = Number(pens[1]) > Number(pens[2]) ? g.home : g.away;
  }
  return answerFrom(
    x,
    {
      event: `the match against ${winner === w ? l : w}`,
      winner,
      others: [winner === g.home ? g.away : g.home],
      figure: score,
      date: day,
      url: g.url,
      sentence: `${winner} won on ${longDay(day)}: ${score}`,
      confidence: /wikipedia/.test(g.url) ? 0.85 : 0.97,
    },
    today,
  );
}

