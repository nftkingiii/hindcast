/** Routes a free-text question that none of the mechanical rules cover. Anything unsure stays unresolved. */
import type { Model } from "../gemini.ts";
import { award } from "./awards.ts";
import { cryptoPrice } from "./crypto.ts";
import { reportedEvent } from "./events.ts";
import { formulaOne } from "./f1.ts";
import { fixture } from "./fixtures.ts";
import { unsettled, type Found } from "./found.ts";
import { vote } from "./politics.ts";
import { periodStart, readQuestion, type Question } from "./question.ts";
import { earthquake } from "./quakes.ts";
import { rateDecision } from "./rates.ts";
import { scoreboard } from "./scoreboard.ts";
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
  ["rates", rateDecision],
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

export async function general(raw: string, get: Get, today: string, budgetMs = 55_000, model?: Model): Promise<Found & { route: string }> {
  const started = Date.now();
  const x = readQuestion(raw);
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
  const rules = await Promise.race([work, late]).finally(() => clearTimeout(timer));
  if (!model) return rules;
  // the whole answer stays within about a minute, well inside the node's 90 seconds
  const deadline = started + 60_000;
  let cut: NodeJS.Timeout;
  const tooLate = new Promise<null>((done) => (cut = setTimeout(done, Math.max(0, deadline - Date.now()), null)));
  const read = await Promise.race([modelReading(x, rules, get, model, today, deadline).catch(() => null), tooLate]).finally(() => clearTimeout(cut));
  return read ?? rules;
}
