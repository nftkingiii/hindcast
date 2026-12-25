/**
 * Reads what a long or oddly worded request is asking: the proposition inside pasted context, a quoted market
 * title, a three-way match outcome, a market title that shortens team names, and records the request supplies.
 */
import { datesIn } from "../dates.ts";
import { teamsIn } from "./fixtures.ts";
import { TEAMS } from "./teams.ts";
import { longDay } from "./text.ts";

export type Asked = {
  /** what the routes search and read */
  text: string;
  /** the sentence that states the proposition, where it is one of several */
  ask?: string;
  /** set when the request itself settles it, or cannot be settled as written */
  direct?: { happened: boolean | null; answer: string; winner?: string; confidence: number };
  /** a "A at B Winner?" market title with its team names written out */
  teams?: { away: string; home: string };
};

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Sentences, not split after "vs.", "St." or a decimal point. */
const split = (s: string) => clean(s).split(/(?<=[.?!])(?<!\b(?:vs?|St|No|Mr|Dr|Jr|U\.S|U\.K|a\.m|p\.m)\.)\s+(?=["'“(]?[A-Z0-9])/);

// ---- records and rules written in the request ----

const SAYS_SUPPLIED = /\b(record|report|statement|text|data|figure|rule)s?\b[^.:"“]{0,30}\b(quoted|supplied|provided|below|here|above)\b|\b(quoted|supplied|provided) (below|here|record|text)\b|\b(based on|according to) (this|the (?:quoted|supplied|provided|following))\b/i;
const NUMBER = "\\$?(\\d[\\d,]*(?:\\.\\d+)?)\\s?(%|[a-zA-Z°]{1,12})?";

function fromSupplied(raw: string): Asked["direct"] | undefined {
  if (!SAYS_SUPPLIED.test(raw)) return undefined;
  const quotes = [...raw.matchAll(/["“]([^"”]{10,600})["”]/g)].map((m) => m[1]!);
  if (quotes.length !== 1) return undefined;
  const record = quotes[0]!;
  const rest = raw.replace(record, " ");
  const basis = "Going only by the record quoted in the question, which was not checked independently";
  const done = (happened: boolean) => ({ happened, answer: `${happened ? "Yes" : "No"}. ${basis}: "${clean(record)}"`, confidence: 0.6 });

  const score = /([A-Z][\w.'’ ]*?)\s+(\d{1,3})\s*[-–]\s*(\d{1,3})\s+([A-Z][\w.'’ ]*?)\s*(?:[.,;]|$)/.exec(record);
  const beat = /\b(?:did|has|will)\s+(?:the )?(.{2,40}?)\s+(?:beat|defeat)\s+(?:the )?(.{2,40}?)\s*\?/i.exec(rest);
  if (score && beat) {
    const [, a, x, y, b] = score;
    const is = (n: string, m: string) => clean(n).toLowerCase() === clean(m).toLowerCase();
    if (is(a!, beat[1]!) && is(b!, beat[2]!)) return done(Number(x) > Number(y));
    if (is(b!, beat[1]!) && is(a!, beat[2]!)) return done(Number(y) > Number(x));
    return undefined;
  }

  const rules = [...rest.matchAll(new RegExp(`\\b(above|over|more than|greater than|exceed(?:s|ed)?|at least|below|under|less than|fewer than|at most)\\s+${NUMBER}`, "gi"))];
  if (rules.length !== 1 || /\b(not|unless|except)\b/i.test(rest)) return undefined;
  const [, word, level, unit] = rules[0]!;
  if (!unit) return undefined;
  let body = record;
  for (const d of [...datesIn(record)].reverse()) body = body.slice(0, d.index) + " " + body.slice(d.index + d.length);
  const values = [...body.matchAll(new RegExp(NUMBER, "g"))].filter((m) => m[2]?.toLowerCase() === unit.toLowerCase());
  if (values.length !== 1) return undefined;
  const value = Number(values[0]![1]!.replace(/,/g, ""));
  const at = Number(level!.replace(/,/g, ""));
  const w = word!.toLowerCase();
  return done(w === "at least" ? value >= at : w === "at most" ? value <= at : /below|under|less|fewer/.test(w) ? value < at : value > at);
}

// ---- market titles that shorten team names: "Chicago C at Milwaukee Winner?" ----

const SHORT: Record<string, string[]> = {
  "Chicago C": ["Chicago Cubs"], "Chicago WS": ["Chicago White Sox"], "New York Y": ["New York Yankees"], "New York M": ["New York Mets"],
  "Los Angeles D": ["Los Angeles Dodgers"], "Los Angeles A": ["Los Angeles Angels"], "New York R": ["New York Rangers"], "New York I": ["New York Islanders"],
  "Los Angeles L": ["Los Angeles Lakers"], "Los Angeles C": ["Los Angeles Clippers", "Los Angeles Chargers"], "New York G": ["New York Giants"],
  "New York J": ["New York Jets"], "Los Angeles R": ["Los Angeles Rams"], "A's": ["Athletics"],
};

function titleTeams(raw: string): Asked | null {
  const name = "([A-Z][\\w.'’]*(?: [A-Z][\\w.'’]*){0,3})";
  const m = new RegExp(`${name}\\s+at\\s+${name}\\s+(Winner\\?|game\\b)`).exec(raw);
  if (!m) return null;
  const lead = /^(?:(?:market|question|title|kalshi)\s*:\s*|resolve\s*:?\s*|the )/i;
  const [away, home] = [m[1]!.replace(lead, ""), m[2]!];
  const fits = (n: string) => TEAMS.filter((t) => (SHORT[n] ?? []).includes(t.name) || t.name === n || t.aliases.includes(n));
  const pairs = fits(away).flatMap((a) => fits(home).filter((h) => h.pool === a.pool && h.name !== a.name && h.pool !== "soccer").map((h) => [a, h] as const));
  const hint = /\b(mlb|baseball)\b/i.test(raw) ? "mlb" : /\bnba\b|basketball/i.test(raw) ? "nba" : /\bnfl\b/i.test(raw) ? "nfl" : /\bnhl\b|hockey/i.test(raw) ? "nhl" : null;
  const here = hint ? pairs.filter(([a]) => a.pool === hint) : pairs;
  // a shortened name is only written for one league's sides; two plain cities are never guessed between leagues
  if (here.length !== 1) return null;
  const [a, h] = here[0]!;
  let text = raw.replace(m[0], `${a.name} at ${h.name} ${m[3]}`);
  for (const [from, to] of [[away, a.name], [home, h.name]] as const) text = text.replace(new RegExp(`(?<![\\w-])${from}(?![\\w'-])(?! (?:${to.slice(from.length).trim() || "\\0"}))`, "g"), to);
  return { text: clean(text), ...(m[3] === "game" ? {} : { teams: { away: a.name, home: h.name } }) };
}

// ---- three-way match outcomes ----

function threeWay(raw: string): Asked | null {
  const win = /(?:^|[.:;?!]\s+)(?:outcome(?: to resolve)?\s*:\s*)?([A-Z][\w.'’& -]{1,45}?)\s+wins? (?:this|the) match outright\b/i.exec(raw);
  const draw = /\b(?:match|game)\s+(?:ends?|finish(?:es)?)\s+(?:in )?(?:a )?(?:draw|level)\b|\bdraw (?:is the result )?at full[- ]time\b/i.test(raw);
  if (!win && !draw) return null;
  const pair = teamsIn(raw.replace(/\b(?:outcome(?: to resolve)?|match|fixture)\s*:/gi, ". "));
  const day = datesIn(raw).at(-1)?.day;
  if (pair.length !== 2 || !day) {
    const missing = [pair.length !== 2 && "both teams", !day && "the date"].filter(Boolean).join(" and ");
    return { text: raw, direct: { happened: null, answer: `unresolved: the question does not say which match is meant; give ${missing}`, confidence: 0 } };
  }
  const league = /\b(Premier League|Champions League|La Liga|Serie A|Bundesliga|Ligue 1|Europa League|Conference League|FA Cup|MLS)\b/i.exec(raw)?.[1];
  const where = `on ${longDay(day)}${league ? ` (${league}, soccer)` : " (soccer)"}`;
  const [a, b] = pair as [string, string];
  if (!win) return { text: `Did ${a} vs ${b} ${where} end in a draw at full time?` };
  const subject = clean(win[1]!);
  const other = [a, b].find((t) => !t.toLowerCase().includes(subject.toLowerCase()) && !subject.toLowerCase().includes(t.toLowerCase()));
  if (!other) return null;
  return { text: `Did ${subject} beat ${other} at full time ${where}?` };
}

// ---- a proposition inside pasted context ----

const BOILER = /^(?:prediction market(?: resolution)?(?: request)?|resolution request|please (?:resolve|verify)[^.?]{0,40}|(?:primary |official |resolution )?source\s*:|primary source\b|resolv\w+ (?:from|using|with|per|according)\b|use\b[^.?]{0,40}\bsources?\b|cite\b|return\b|answer (?:yes|no|with)\b|otherwise\b|it resolves\b|this (?:market|contract) (?:will )?resolves?\b|the (?:market|contract) (?:will )?resolves?\b|resolves? (?:to )?(?:yes|no)\b|(?:resolution )?rules?\s*:)/i;
/** A rule that adds a condition must stay, so that the condition is seen. */
const ADDS = /\b(not|unless|except|only if|more than|fewer than|less than|at least|above|below|margin|penalt\w+|extra time|by \d)\b|%/i;
const QUESTION = /^(?:(?:question|outcome(?: to resolve)?|market|event|contract)\s*:\s*)?((?:did|does|do|will|was|were|is|are|has|have|can|who|what|which)\b.*\?)$|(?::\s*)((?:did|does|will|was|were|is|has|have|who|what|which)\b[^:]*\?)$/i;

/** A title quoted or written inside a longer request, which a market is settled under. */
function quotedTitle(raw: string): string | null {
  const quoted = /(?:market|question|title|contract)\s*:?\s*["“]([^"”]{10,200})["”]/i.exec(raw)?.[1];
  if (quoted && /up or down|winner|\bvs\.?\s|o\/u|spread:/i.test(quoted)) return quoted;
  return null;
}

/** A name of a contest with no verb and no question: it asks who won. */
const bare = (s: string) =>
  s.length < 140 &&
  !/\?\s*$/.test(s) &&
  !/^\s*(did|does|do|will|is|are|was|were|has|have|can|who|what|which|when|how|resolve|name)\b/i.test(s) &&
  !/\b(won|wins?|winner|beat\w*|defeat\w*|lose[sd]?|lost|become\w*|became|pass\w*|approv\w*|reach\w*|exceed\w*|above|below|more than|at least|launch\w*|releas\w*|not|vs\.?|at)\b|\sv\s/i.test(s) &&
  // a name followed by some other fact of the contest is not a question about who won it
  !/\b(turnout|attendance|mvp|half-?time|debates?|date|hosts?|venue|schedule|odds|tickets?|margin|score|seats|votes?|draw)\b/i.test(s) &&
  /\b(election|referendum|final|finals|super bowl|world series|world cup|champions league|stanley cup|championship|prize|eurovision|olympics?)\b/i.test(s);

export function distill(input: string): Asked {
  const raw = clean(input);
  const supplied = fromSupplied(raw);
  if (supplied) return { text: raw, direct: supplied };
  const title = quotedTitle(raw);
  if (title) return { text: title };
  const short = titleTeams(raw);
  if (short) return short;
  const three = threeWay(raw);
  if (three) return three;

  // "who won, and does 'X wins it' resolve YES or NO?": the quoted proposition is what is settled
  const stated = [...raw.matchAll(/(?:^|[\s(:])["“'‘]([A-Z][^"”“]{5,160}?\b(?:wins?|won|beats?|defeats?)\b[^"”“]{0,120}?)["”'’](?=[\s,.;:?)]|$)/g)].map((m) => m[1]!);
  if (stated.length === 1 && /\b(yes or no|resolves?)\b/i.test(raw)) return { text: raw, ask: stated[0]! };

  const sentences = split(raw);
  if (sentences.length < 2) return { text: bare(raw) ? `Who won the ${raw.replace(/^the /i, "").replace(/\.$/, "")}?` : raw };
  const kept = sentences.filter((s) => !BOILER.test(s) || (ADDS.test(s) && !/^(primary |official |resolution )?source/i.test(s)));
  if (!kept.length) return { text: raw };
  const question = kept.findLast((s) => QUESTION.test(s));
  const label = /^(?:question|market|event|contract|outcome(?: to resolve)?)\s*:\s*/i;
  let body = kept.map((s) => s.replace(label, ""));
  const asks = question?.replace(label, "");
  // a long paste: the question and the sentences around it that carry names and dates
  if (body.join(" ").length > 320 && asks) {
    let size = asks.length;
    body = body.filter((s) => {
      if (s === asks) return true;
      if (size + s.length > 320 || !(datesIn(s).length || /\b(19|20)\d\d\b|(?:\s[A-Z]\w+){2}/.test(s))) return false;
      size += s.length + 1;
      return true;
    });
  }
  const text = clean(body.join(" "));
  return asks && text !== asks ? { text, ask: asks } : { text };
}
