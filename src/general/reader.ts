/**
 * The optional model reading of a general question. It is asked only where the rules answer would be unresolved
 * or rests on one quoted sentence; the figures of the other routes stand. Any doubt leaves the rules answer.
 */
import type { Model, Passage, Reading } from "../gemini.ts";
import { fits, passagesFor } from "./events.ts";
import type { Found } from "./found.ts";
import type { Question } from "./question.ts";
import type { Get } from "./web.ts";

/** Prices and rates come from data series, not prose; a future or timed-out question has nothing to read. */
const NEVER = new Set(["rates", "crypto", "future", "timeout"]);

const instruction = (today: string) =>
  `Today is ${today}. The question asks whether something happened, or asks who, what or which about an event. ` +
  "Set verdict to yes if the passages show it happened as asked, within the date or period asked about; no if they show it " +
  "did not happen then (it was rejected, abandoned, blocked, or the thing was still not so at that time); answered for a who, " +
  "what or which question. Set settled to false and verdict to unsettled if the passages do not settle it. Never predict: if " +
  "the period is not over and it has not happened yet, it is unsettled. answer: one or two plain sentences. date: the day, " +
  "month or year the passages give for what happened, or for a no, for the fact that shows it did not, as YYYY-MM-DD, " +
  "YYYY-MM or YYYY. winner: for a who, what or which question, the name exactly as written in a quote; otherwise empty.";

const FIELDS = { verdict: { type: "string", enum: ["yes", "no", "answered", "unsettled"] }, date: { type: "string" }, winner: { type: "string" } };

/** The last day of the period the question asks about, if it names one. */
function periodEnd(x: Question): string | null {
  if (x.day) return x.day;
  if (x.month) return `${x.month}-31`;
  return x.year ? `${x.year}-12-31` : null;
}

function accept(x: Question, reply: Reading, passages: Passage[], today: string): Found | null {
  if (!reply.settled) return null;
  const verdict = String(reply.verdict);
  const date = String(reply.date ?? "");
  const open = x.open || /^(who|whom|what|which)\b/.test(x.q);
  if (open ? verdict !== "answered" : verdict !== "yes" && verdict !== "no") return null;
  // never yes or no without a date to stand on
  if (!/^(19|20)\d\d(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(date) || date > today) return null;
  const end = periodEnd(x);
  if (verdict === "no" && end && end > today) return null;
  if (verdict === "yes" && date.length === 10 && fits(x, { from: date, to: date }) === false) return null;
  if (verdict === "yes" && x.year && !x.day && Number(date.slice(0, 4)) !== x.year && !x.season) return null;

  const quotes = reply.quotes.map((q) => ({ passage: passages[q.passage - 1]!, quote: q.quote }));
  const winner = String(reply.winner ?? "").trim();
  if (winner && !quotes.some((q) => q.quote.toLowerCase().includes(winner.toLowerCase()))) return null;
  const lead = verdict === "yes" ? "Yes. " : verdict === "no" ? "No. " : "";
  return {
    happened: verdict !== "no",
    answer: `${lead}${reply.answer.replace(/^(yes|no)\b[.,:]?\s*/i, "")} "${quotes[0]!.quote}"`,
    ...(verdict === "answered" && winner ? { winner } : {}),
    reason: `read by a language model; the passage states: "${quotes[0]!.quote}"`,
    date,
    evidence: quotes.map((q) => ({ url: q.passage.url, date, detail: `"${q.quote}"` })),
    confidence: 0.7,
  };
}

export async function modelReading(x: Question, found: Found & { route: string }, get: Get, model: Model, today: string, deadline: number): Promise<(Found & { route: string }) | null> {
  if (NEVER.has(found.route) || (found.route !== "event" && found.happened !== null)) return null;
  // a "will" question is only readable once its deadline has passed
  const end = periodEnd(x);
  if (/^\s*will\b/i.test(x.raw) && (!end || end >= today)) return null;
  // what the rules already quoted comes first, then the articles about the question
  const cited: Passage[] = found.evidence
    .filter((e) => e.detail && !e.detail.startsWith("read: "))
    .map((e) => ({ url: e.url, title: decodeURIComponent(e.url.split("/").pop() ?? "").replace(/_/g, " "), text: e.detail }));
  const articles = await passagesFor(x, get).catch(() => [] as Passage[]);
  const passages = [...cited, ...articles];
  const reply = await model({ instruction: instruction(today), question: x.raw, passages, fields: FIELDS, deadline });
  const read = reply && accept(x, reply, passages, today);
  return read ? { ...read, route: "model" } : null;
}
