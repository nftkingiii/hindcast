/** The answer shape every general route returns, and how a known winner answers the question asked. */
import type { Evidence } from "../resolve.ts";
import { longDay, nameWords, sameName, sentences, words } from "./text.ts";
import { extraCondition, subjectOf, type Question } from "./question.ts";
import type { Page } from "./wiki.ts";

export type Found = {
  happened: boolean | null;
  answer: string;
  winner?: string;
  reason: string;
  date?: string;
  evidence: Evidence[];
  confidence: number;
  /** the route found nothing to read, so the general route may still try */
  miss?: boolean;
};

export const unsettled = (reason: string, evidence: Evidence[] = []): Found => ({
  happened: null,
  answer: `unresolved: ${reason}`,
  reason,
  evidence,
  confidence: 0,
});

export const missed = (reason: string, evidence: Evidence[] = []): Found => ({ ...unsettled(reason, evidence), miss: true });

export type Result = {
  event: string;
  winner: string | null;
  /** other sides known to have taken part and not won */
  others?: string[];
  /** score, margin or vote figure, as the source gives it */
  figure?: string;
  date?: string | null;
  url: string;
  quote?: string;
  /** other names the winner goes by (a party, a country, a driver's team) */
  aliases?: string[];
  confidence?: number;
  /** words to use instead of "<winner> won <event>" */
  sentence?: string;
};

const mentions = (x: Question, name: string): boolean => {
  const all = nameWords(name);
  if (!all.length) return false;
  const q = words(x.q);
  if (all.every((w) => q.includes(w))) return true;
  // a surname or a nickname: the last word, when it is distinctive enough
  const last = all.at(-1)!;
  return all.length > 1 && last.length > 3 && !/^(united|city|party|states|africa|zealand|korea)$/.test(last) && q.includes(last);
};

export function answerFrom(x: Question, r: Result, today: string): Found {
  const date = r.date ?? undefined;
  const evidence: Evidence[] = [{ url: r.url, date: date ?? "", detail: r.quote ? `"${r.quote}"` : `${r.event}: ${r.figure ?? r.winner ?? ""}` }];
  if (date && date > today) return unsettled(`${r.event} is dated ${date}, which has not passed`, evidence);
  if (date && x.day && x.bound === "on" && Math.abs(Date.parse(date) - Date.parse(x.day)) > 86_400_000) {
    return unsettled(`${r.event} was on ${date}, not ${x.day}; the question may mean a different event`, evidence);
  }
  if (!r.winner) return unsettled(`the source names no winner of ${r.event}${r.figure ? ` (${r.figure})` : ""}`, evidence);

  const figure = r.figure ? ` (${r.figure})` : "";
  const on = date ? ` on ${longDay(date)}` : "";
  const said = r.sentence ?? `${r.winner} won ${r.event}${on}${figure}`;
  const done = (happened: boolean, answer: string): Found => ({
    happened,
    answer,
    winner: r.winner!,
    reason: said,
    date,
    evidence,
    confidence: r.confidence ?? 0.9,
  });
  const late = date && x.day && ((x.bound === "by" && date > x.day) || (x.bound === "before" && date >= x.day));
  if (x.open) {
    if (late) return unsettled(`${r.event} took place on ${date}, after the date in the question`, evidence);
    return done(true, `${said}.`);
  }

  const winners = [r.winner, ...(r.aliases ?? [])];
  const others = r.others ?? [];
  const won = (n: string) => winners.some((w) => sameName(w, n));
  const lost = (n: string) => others.some((w) => sameName(w, n));
  const subj = subjectOf(x);
  let claim: boolean | null = null;
  if (subj) {
    if (won(subj.subject)) claim = subj.verb === "lose" ? false : true;
    else if (lost(subj.subject)) claim = subj.verb === "lose" ? (others.length === 1 ? true : null) : false;
    // a clearly named side that is not the winner did not win, when the event has one winner
    else if (subj.verb === "win" && /^[A-Z0-9][\w.'’-]*(\s+(de |van |of )?[A-Z0-9][\w.'’-]*){0,4}$/.test(subj.subject) && !/\b(Which|Who|It|He|She|They|Anyone|Team)\b/.test(subj.subject) && !winners.some((w) => mentions(x, w))) claim = false;
    if (claim === true && subj.verb === "beat" && subj.object) claim = lost(subj.object) ? true : null;
    if (claim === false && subj.verb === "beat" && !(lost(subj.subject) && subj.object && won(subj.object))) claim = null;
  } else {
    const w = winners.some((n) => mentions(x, n));
    const l = others.some((n) => mentions(x, n));
    if (w && !l) claim = true;
    else if (l && !w) claim = false;
  }
  if (claim === null) return { ...unsettled(`could not tell which side the proposition is about. ${said}`, evidence), answer: `${said}. Which side the proposition means could not be told, so it is left unresolved.`, winner: r.winner };
  // a margin or manner on top of the win is not judged here
  if (claim && extraCondition(x) && !/\b(medal|title)\b/.test(x.q)) {
    return { ...unsettled(`${said}, but the extra condition in the question is not checked`, evidence), winner: r.winner };
  }
  if (late) claim = false;
  if (x.negated) claim = !claim;
  return done(claim, `${claim ? "Yes" : "No"}. ${said}.`);
}

/** The sentence of an article that states the result, quoted exactly. */
export function resultSentence(page: Page, winner: string): string | undefined {
  const last = nameWords(winner).at(-1) ?? "";
  return sentences(page.text).find(
    (s) => words(s).includes(last) && /\b(won|wins|defeated|defeating|beat|beating|gold medal|(was|were) (elected|awarded|crowned))\b/i.test(s),
  );
}
