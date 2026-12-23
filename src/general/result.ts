/** Reading who won, and by what, from the infobox of an article about one contest. */
import { datesIn } from "../dates.ts";
import { resultSentence, type Result } from "./found.ts";
import { first, infobox, plain, type Page } from "./wiki.ts";

const num = (v: string | undefined): number | null => {
  const m = /^\s*(\d+)/.exec(plain(v));
  return m ? Number(m[1]) : null;
};

const dayOf = (v: string | undefined): string | null => {
  const s = plain(v);
  // "4 August 2024 (final)" in a list of rounds: the last date written is the deciding one
  return datesIn(s).at(-1)?.day ?? null;
};

/** A date range with no year, such as "June 6–17", read against the year of the event. */
const rangeEnd = (v: string | undefined, year: number | null): string | null => {
  const s = plain(v);
  if (!year) return null;
  const full = datesIn(s).at(-1)?.day;
  if (full) return full;
  const m = /([A-Z][a-z]+)\s+\d{1,2}\s*[–-]\s*(?:([A-Z][a-z]+)\s+)?(\d{1,2})/.exec(s);
  return m ? (datesIn(`${m[3]} ${m[2] ?? m[1]} ${year}`)[0]?.day ?? null) : null;
};

const realName = (s: string) => (s && !/^(tbd|tba|to be|unknown|none|vacant|n\/a|\?)/i.test(s) ? s : null);

/** `women` picks the field to read where one article reports both races. */
export function contestResult(p: Page, event: string, women: boolean | null = null): Result | null {
  const box = infobox(p.wikitext);
  if (!box) return null;
  const { f, kind } = box;
  const year = Number(/\b(19|20)\d\d\b/.exec(p.title)?.[0] ?? f.year ?? 0) || null;
  const out = (winner: string | null, others: string[], figure: string, date: string | null, aliases: string[] = []): Result => ({
    event,
    winner,
    others: others.filter(Boolean),
    figure,
    date,
    url: p.url,
    quote: winner ? resultSentence(p, winner) : undefined,
    aliases,
  });

  // American football: two sides with quarter or total points
  if (f.visitor && f.home) {
    const total = (side: string) => {
      const given = num(f[`${side}_total`]);
      if (given !== null) return given;
      const quarters = [1, 2, 3, 4, 5, 6].map((i) => num(f[`${side}_qtr${i}`])).filter((n): n is number => n !== null);
      return quarters.length >= 4 ? quarters.reduce((a, b) => a + b, 0) : null;
    };
    const a = first(f.visitor);
    const b = first(f.home);
    const [x, y] = [total("visitor"), total("home")];
    if (x === null || y === null || x === y) return out(null, [a, b], "", dayOf(f.date));
    const [w, l] = x > y ? [a, b] : [b, a];
    return out(w, [l], `${w} ${Math.max(x, y)}–${Math.min(x, y)} ${l}`, dayOf(f.date));
  }

  // cricket
  if (f.team1 && f.team2 && /limited|cricket|twenty20|final/.test(kind) && /won (by|on)|wickets|runs|super over/i.test(plain(f.details ?? f.result))) {
    const a = first(f.team1);
    const b = first(f.team2);
    const detail = plain(f.details ?? f.result);
    // team names are sometimes templates that carry no text, so the result line is read first
    const w = /(?:^|[.;] )([^.;]+?) won (?:by|on|the)\b/i.exec(detail)?.[1] ?? [a, b].find((t) => t && detail.toLowerCase().startsWith(t.toLowerCase())) ?? null;
    const named = a && b;
    const [one, two] = [plain(f.team1score ?? f.score1 ?? f.team1score1), plain(f.team2score ?? f.score2 ?? f.team2score1)];
    const score = named && one && two ? `${a} ${one}, ${b} ${two}; ${detail}` : detail;
    return out(w, named ? [w === a ? b : a] : [], score, dayOf(f.date));
  }

  // a single match with goals or points
  if (f.team1 && f.team2 && f.team1score !== undefined && f.team2score !== undefined) {
    const a = first(f.team1);
    const b = first(f.team2);
    const [x, y] = [num(f.team1score), num(f.team2score)];
    if (x === null || y === null) return out(null, [a, b], "", dayOf(f.date));
    const details = plain(f.details);
    let w: string | null = x > y ? a : y > x ? b : null;
    let figure = `${a} ${x}–${y} ${b}`;
    if (details) figure += `; ${details}`;
    if (!w) {
      const pens = /([^;]+?) won (\d+)\s*[–-]\s*(\d+) on/i.exec(details);
      w = pens ? ([a, b].find((t) => pens[1]!.toLowerCase().includes(t.toLowerCase())) ?? null) : null;
    }
    return out(w, w ? [w === a ? b : a] : [a, b], figure, dayOf(f.date));
  }

  // a series with team totals (Stanley Cup Final)
  if (f.team1 && f.team2 && f.team1_tot !== undefined) {
    const a = first(f.team1);
    const b = first(f.team2);
    const [x, y] = [num(f.team1_tot?.replace(/'/g, "")), num(f.team2_tot?.replace(/'/g, ""))];
    if (x === null || y === null || x === y || Math.max(x, y) < 4) return out(null, [a, b], "", null);
    const [w, l] = x > y ? [a, b] : [b, a];
    const date = [7, 6, 5, 4].map((i) => dayOf(f[`date${i}`])).find(Boolean) ?? rangeEnd(f.dates ?? f.date, year);
    return out(w, [l], `series ${Math.max(x, y)}–${Math.min(x, y)} over ${l}`, date);
  }

  // champion and runner-up: playoff series, tennis, golf
  const champ = f.champion ?? f.champ ?? f.champions ?? f.champion_other;
  const runner = f.runnerup ?? f.runner_up ?? f.runner ?? f.second ?? f["runners-up"];
  if (champ !== undefined) {
    const w = realName(first(champ));
    const l = first(runner);
    let figure = plain(f.score);
    const games = /\((\d)\)/.exec(plain(champ))?.[1] ?? (/^\d$/.test(plain(f.champion_games)) ? plain(f.champion_games) : null);
    const lost = /\((\d)\)/.exec(plain(runner))?.[1] ?? (/^\d$/.test(plain(f.runnerup_games)) ? plain(f.runnerup_games) : null);
    if (games && lost) figure = `series ${games}–${lost}`;
    if (l && figure) figure += ` over ${l}`;
    else if (l) figure = `runner-up ${l}`;
    const date = dayOf(f.date) ?? rangeEnd(f.date ?? f.dates, year);
    return out(w, [l], figure, date);
  }

  // Olympic and other medal events
  if (f.gold !== undefined) {
    const w = realName(first(f.gold));
    const value = plain(f.win_value);
    const country = plain(f.goldnoc);
    return out(w, [first(f.silver), first(f.bronze)], [country, value && `winning mark ${value}`].filter(Boolean).join(", "), dayOf(f.dates ?? f.date), country ? [country] : []);
  }

  // team golf: two sides and their points
  if (f.home && f.away && f.home_score !== undefined && f.away_score !== undefined) {
    const [a, b] = [first(f.home), first(f.away)];
    const [x, y] = [Number.parseFloat(plain(f.home_score)), Number.parseFloat(plain(f.away_score))];
    const said = plain(f.result);
    const w = x > y ? a : y > x ? b : ([a, b].find((t) => said.startsWith(t)) ?? null);
    return out(w, w ? [w === a ? b : a] : [a, b], `${a} ${plain(f.home_score)}, ${b} ${plain(f.away_score)}`, dayOf(f.date ?? f.dates) ?? rangeEnd(f.dates, year));
  }

  if (f.winning_horse !== undefined) {
    return out(realName(first(f.winning_horse)), [], [f.winning_jockey && `ridden by ${first(f.winning_jockey)}`, plain(f.winning_time)].filter(Boolean).join(", "), dayOf(f.date));
  }

  // a road race with separate men's and women's winners
  if (f.men !== undefined && f.women !== undefined && women !== null) {
    const side = women ? "women" : "men";
    return out(realName(first(f[side])), [], plain(f[`${side}_win_value`]), dayOf(f.date));
  }

  // some award infoboxes name the winner only under the picture
  const caption = /award/.test(kind) && !/women|kopa|yashin|coach|club|gerd|socrates/i.test(event) ? /winner,?\s+\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/i.exec(f.caption ?? "")?.[1] : undefined;
  if (caption && f.winner === undefined) return out(caption, [], "", dayOf(f.date));
  // or only in the caption of a photograph: "[[Name]], winner of the 2024 Booker Prize"
  if (/award/.test(kind) && f.winner === undefined) {
    const title = p.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pictured = new RegExp(`\\[\\[(?:[^\\]|]*\\|)?([^\\]|]+)\\]\\],? (?:the )?winner of the ${title}`, "i").exec(p.wikitext)?.[1];
    if (pictured) return out(pictured, [], "", dayOf(f.date));
  }

  // a plain winner field: Eurovision, stage races, many awards
  const winnerField = f.winner ?? f.winners ?? (/cycling/.test(kind) ? f.first : undefined);
  if (winnerField !== undefined) {
    const w = realName(first(winnerField));
    // in a stage race "second" may name a jersey classification, not the runner-up
    const l = /cycling/.test(kind) ? "" : first(f.second ?? runner);
    return out(w, [l], plain(f.score ?? f.winning_score ?? (/cycling/.test(kind) ? undefined : f.points)), dayOf(f.date ?? f.dates));
  }
  return null;
}
