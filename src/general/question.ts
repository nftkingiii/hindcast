/** Reading a free-text question: what is asked, about which year or day, and about whom. */
import { addDays, datesIn } from "../dates.ts";
import { fold, MONTHS } from "./text.ts";

export type Question = {
  raw: string;
  /** folded to lower-case words */
  q: string;
  /** "who", "what was the score" rather than a yes/no proposition */
  open: boolean;
  day: string | null;
  month: string | null; // YYYY-MM
  year: number | null;
  season: { from: number; to: number } | null;
  /** how a written date bounds the event */
  bound: "by" | "before" | "on" | null;
  women: boolean;
  negated: boolean;
  /** the sentence stating the proposition, when the request says more than that */
  ask?: string;
};

export function readQuestion(raw: string): Question {
  const text = raw.trim();
  const dates = datesIn(text);
  let day = dates.at(-1)?.day ?? null;
  const before = dates.length ? text.slice(0, dates.at(-1)!.index) : "";
  let bound: Question["bound"] = !day ? null : /\b(before)\s*$/i.test(before) ? "before" : /\b(by|until|no later than|as of|end of)\s*$/i.test(before) ? "by" : "on";
  if (day && /\b(by|before)\s+(the\s+)?end of\s/i.test(text.slice(0, dates.at(-1)!.index + dates.at(-1)!.length))) bound = "by";
  // "by June 2024" and "before 2026" are deadlines too
  const rough = new RegExp(`\\b(by|before)\\s+(the end of\\s+)?(?:(${MONTHS.join("|")})\\s+)?((?:19|20)\\d\\d)\\b`, "i").exec(text);
  if (!day && rough) {
    const [, word, end, name, y] = rough;
    const m = name ? MONTHS.findIndex((n) => n.toLowerCase() === name.toLowerCase()) : -1;
    // "before the end of 2021" takes in all of 2021
    bound = end ? "by" : (word!.toLowerCase() as "by" | "before");
    day = new Date(Date.UTC(Number(y), bound === "by" ? (name ? m + 1 : 12) : name ? m : 0, bound === "by" ? 0 : 1)).toISOString().slice(0, 10);
  }

  let month: string | null = null;
  const my = new RegExp(`\\b(${MONTHS.join("|")})\\s*,?\\s+((?:19|20)\\d\\d)\\b`, "i").exec(text);
  if (my && !day) month = `${my[2]}-${String(MONTHS.findIndex((m) => m.toLowerCase() === my[1]!.toLowerCase()) + 1).padStart(2, "0")}`;

  let season: Question["season"] = null;
  const s = /\b((?:19|20)\d\d)\s*[-–\/]\s*(\d{4}|\d{2})\b(?![-\/]\d)/.exec(text);
  if (s) {
    const from = Number(s[1]);
    const to = s[2]!.length === 4 ? Number(s[2]) : Math.floor(from / 100) * 100 + Number(s[2]);
    if (to === from + 1) season = { from, to };
  }

  let stripped = text;
  for (const d of [...dates].reverse()) stripped = stripped.slice(0, d.index) + " " + stripped.slice(d.index + d.length);
  if (season) stripped = stripped.replace(s![0], " ");
  const years = [...new Set([...stripped.matchAll(/\b(19[0-9]{2}|20[0-9]{2})\b(?!\s*(?:points?|votes|seats|runs))/g)].map((m) => Number(m[1])))];
  if (my && !day) years.splice(0, years.length, Number(my[2]));
  const year = years.length === 1 ? years[0]! : day ? Number(day.slice(0, 4)) : (season?.to ?? null);

  const q = fold(text);
  const open =
    /^(who|whom|what|which|how (many|much|did))\b/.test(q) ||
    /\b(who (won|was|is|got|took)|what was|which (team|party|country|candidate|film|driver|player))\b/.test(q) ||
    /^(name|give|tell)\b/.test(q) ||
    /^(winner|result|outcome|score)\b/.test(q);

  return {
    raw: text,
    q,
    open,
    day,
    month,
    year,
    season,
    bound,
    women: /\b(women|womens|ladies|female|femmes|wta|wnba)\b/.test(q),
    negated: /\b(not|never|fail(s|ed)? to)\b|n't\b/i.test(text),
  };
}

/** The first day after which the period named in the question is over, or null if none is named. */
export function periodStart(x: Question): string | null {
  if (x.day) return x.bound === "on" ? x.day : null;
  if (x.month) return `${x.month}-01`;
  if (x.year) return `${x.season ? x.season.from : x.year}-01-01`;
  return null;
}

/** For a proposition: who is said to have done it. "Did the Chiefs win …" -> "Chiefs". */
export function subjectOf(x: Question): { subject: string; verb: "win" | "lose" | "beat"; object: string | null } | null {
  if (x.open) return null;
  const m =
    /^(?:(?:did|has|have|does|will|was it true that)\s+)?(?:the\s+)?(.{2,60}?)\s+(?:(?:has |have |will |did )?(?:not |never )?)(wins?|won|beats?|beaten|defeat(?:s|ed)?|loses?|lost|lifts?|lifted|take|takes|took|claims?|claimed|retains?|retained|become|became)\b\s*(.*)$/i.exec(
      (x.ask ?? x.raw).replace(/^[^:?]{0,120}:\s*(?=(?:did|has|will|does|was)\b)/i, "").replace(/[?.]+$/, "").replace(/n't\b/g, " not"),
    );
  if (!m) return null;
  const subject = m[1]!.replace(/\s+(not|never)$/i, "").trim();
  const v = m[2]!.toLowerCase();
  if (/^(beat|defeat)/.test(v)) {
    const object = /^(?:the\s+)?(.{2,60}?)(?=\s+(?:\d+\s*[-–]\s*\d+|in|on|at|to|by|for|during)\b|$)/i.exec(m[3]!)?.[1] ?? null;
    return { subject, verb: "beat", object };
  }
  if (/^(los|lost)/.test(v)) return { subject, verb: "lose", object: null };
  return { subject, verb: "win", object: null };
}

/** Conditions on top of "did X win": a margin, a manner, a number. We do not judge these from a winner alone. */
export function extraCondition(x: Question): boolean {
  return /\b(penalt\w+|shootout|extra time|overtime|straight sets|in (three|four|five|six|seven) (sets|games)|sweep|swept|by (more|at least|fewer|less|a margin|\d)|margin|at least|popular vote and|more than|fewer than|less than|over \d|under \d|points?|goals?|wickets?|runs|seconds?|record|clean sheet|hat trick|majority|landslide|percent|consecutive|in a row|back to back|first time|unbeaten|undefeated)\b|%/.test(
    x.q,
  );
}

export const dayAfter = (d: string) => addDays(d, 1);
