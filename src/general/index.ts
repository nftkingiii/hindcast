/** Routes a free-text question that none of the mechanical rules cover. Anything unsure stays unresolved. */
import type { Model } from "../gemini.ts";
import { distill } from "./ask.ts";
import { award } from "./awards.ts";
import { cryptoPrice } from "./crypto.ts";
import { bankOfJapan, goldThreshold, tennisRound } from "./direct.ts";
import { PART, settledMarket } from "./markets.ts";
import { reportedEvent } from "./events.ts";
import { formulaOne } from "./f1.ts";
import { fixture } from "./fixtures.ts";
import { unsettled, type Found } from "./found.ts";
import { vote } from "./politics.ts";
import { periodStart, readQuestion, type Question } from "./question.ts";
import { earthquake } from "./quakes.ts";
import { rateDecision } from "./rates.ts";
import { meetings, scoreboard, whenAsked } from "./scoreboard.ts";
import { modelReading } from "./reader.ts";
import { championship, namedContest, olympics } from "./sport.ts";
import { launch, release } from "./tech.ts";
import { longDay } from "./text.ts";
import type { Get } from "./web.ts";

type Route = [string, (x: Question, get: Get, today: string) => Promise<Found | null>];

/** Narrowest first: each returns null when the question is not its kind. */
const ROUTES: Route[] = [
  // first, and it keeps a two-sided question to itself, so no other route answers a different one
  ["score", scoreboard],
  ["tennis", tennisRound],
  ["boj", bankOfJapan],
  ["rates", rateDecision],
  ["gold", goldThreshold],
  ["earthquake", earthquake],
  ["crypto", cryptoPrice],
  ["release", release],
  ["launch", launch],
  ["award", award],
  ["olympics", olympics],
  ["formula-one", formulaOne],
  ["election", vote],
  ["championship", championship],
  ["fixture", fixture],
  ["contest", namedContest],
  ["event", reportedEvent],
];

export async function general(raw: string, get: Get, today: string, budgetMs = 11_000, model?: Model): Promise<Found & { route: string }> {
  const started = Date.now();
  const asked = distill(raw);
  if (asked.direct) return { ...asked.direct, reason: asked.direct.answer, evidence: [], route: "question" };
  // a market title naming two sides and no day fits every game they have played
  const when = asked.teams ? whenAsked(asked.text, today) : null;
  if (asked.teams && !when!.day) return { ...(await meetings(get, asked.teams, today)), route: "score" };
  const full = raw;
  raw = asked.text;
  const x = readQuestion(raw);
  if (asked.ask) {
    const only = readQuestion(asked.ask);
    Object.assign(x, { ask: asked.ask, open: only.open, negated: only.negated });
  }
  const start = periodStart(x);
  // where something will be held is often chosen years ahead: the choice may already be made
  const chosen = /\b(was|were|has|have|had)\b[^?]*\b(chosen|selected|picked|awarded|named|announced|confirmed|elected)\b/i.test(raw);
  if (start && start > today && !chosen) return { ...unsettled(`not happened yet: the question concerns ${longDay(start)} or later and today is ${longDay(today)}`), route: "future" };

  const work = (async () => {
    // a narrow route that found nothing to read hands on to the general one; its reason is kept if that fails too
    let miss: (Found & { route: string }) | null = null;
    for (const [route, run] of ROUTES) {
      if (miss && route !== "event") continue;
      try {
        const found = await run(x, get, today);
        if (!found) continue;
        if (found.miss) miss = { ...found, route };
        else if (!miss || found.happened !== null) return { ...found, route };
      } catch (e) {
        if (miss) break;
        const failed = { ...unsettled(`source unavailable: ${(e as Error).message}`), route };
        if (route === "event") return failed;
        miss = failed;
      }
    }
    return miss ?? { ...unsettled("no source read here settles this question"), route: "none" };
  })();
  let timer: NodeJS.Timeout;
  const late = new Promise<Found & { route: string }>((done) => {
    timer = setTimeout(() => done({ ...unsettled("the sources did not answer in time; ask again"), route: "timeout" }), budgetMs);
  });
  // asked at the same time: how a market with this very title settled
  const within = <T>(p: Promise<T>, ms: number) => {
    let t: NodeJS.Timeout;
    return Promise.race([p.catch(() => null), new Promise<null>((done) => (t = setTimeout(done, Math.max(0, ms), null)))]).finally(() => clearTimeout(t));
  };
  const settled = within(settledMarket(raw, get), budgetMs);
  const primary = Promise.race([work, late]).finally(() => clearTimeout(timer));
  const market = await settled;
  // where the market alone says which part is meant and has settled it, a slow primary source is not waited for long
  const rules =
    market && market.happened !== null && PART.test(raw)
      ? ((await within(primary, 5_000 - (Date.now() - started))) ?? { ...unsettled("the primary source did not answer in time"), route: "timeout" })
      : await primary;
  let best = weigh(raw, rules, market);
  // a market anyone can settle is asked only when nothing else answered
  if (best.happened === null && !market) {
    const user = await within(settledMarket(raw, get, true), budgetMs - (Date.now() - started));
    if (user) best = { ...user, route: "market" };
  }
  if (!model || best.route === "market") return best;
  // the whole answer stays under fifteen seconds
  const deadline = started + 14_000;
  let cut: NodeJS.Timeout;
  const tooLate = new Promise<null>((done) => (cut = setTimeout(done, Math.max(0, deadline - Date.now()), null)));
  const read = await Promise.race([modelReading({ ...x, raw: full }, best, get, model, today, deadline).catch(() => null), tooLate]).finally(() => clearTimeout(cut));
  return read ?? best;
}

/** A primary source comes before a market's settlement, except where only the market says which part is meant. */
function weigh(raw: string, rules: Found & { route: string }, market: Found | null): Found & { route: string } {
  if (!market) return rules;
  const fromMarket = { ...market, route: "market" };
  if (rules.happened === null) return market.happened === null && !PART.test(raw) ? rules : fromMarket;
  if (market.happened === null) return rules;
  // named outcomes ("Up", a team) are compared by the answer's first word or name, yes and no by the verdict
  const agree = market.winner ? rules.answer.toLowerCase().slice(0, 60).includes(market.winner.toLowerCase()) : rules.happened === market.happened;
  if (agree) return { ...rules, answer: `${rules.answer} The market's settlement agrees: ${market.evidence[0]!.url}`, evidence: [...rules.evidence, ...market.evidence] };
  return PART.test(raw) ? fromMarket : rules;
}
