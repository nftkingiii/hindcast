import { createHash } from "node:crypto";
import { datesIn, sydneyDay, toDay } from "./dates.ts";
import { general } from "./general/index.ts";
import { distill } from "./general/ask.ts";
import { deadlineFrom, parseRule, tickersIn, windowStart } from "./parse.ts";
import { settle, type Finding } from "./resolve.ts";
import type { Sources } from "./sources.ts";
import { Store, trackRecord, type Prediction } from "./store.ts";

export type Reply = { status: number; body: unknown };
export type Request = { method: string; path: string; query: URLSearchParams; body?: unknown; authorised?: boolean };

const MAX_BATCH = 100;
/** A question may arrive with its context and resolution rules pasted in. */
const MAX_QUESTION = 4000;

/** The whole question is read; the event name adds only what the question lacks, such as a date or a side. */
export function compose(question: string, event: string): string {
  if (!question) return event;
  const seen = question.toLowerCase();
  const lacking = (event.match(/\b(?:[A-Z][\w'’.-]{2,}|\d{1,4})\b/g) ?? []).some((w) => !seen.includes(w.toLowerCase()));
  return lacking ? `${question} (${event})` : question;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

type Read = { prediction: Prediction; problems: string[] };

/** Accepts our own field names and praman-desk's (claim, p, horizon). Their status and outcome are ignored. */
export function readPrediction(raw: Record<string, unknown>, today: string, provider?: string): Read | null {
  const statement = text(raw.statement ?? raw.claim ?? raw.event, 500);
  if (!statement) return null;
  const problems: string[] = [];

  const given = raw.probability ?? raw.p;
  let probability: number | null = null;
  if (given !== undefined && given !== null && given !== "") {
    const n = Number(given);
    if (Number.isFinite(n) && n >= 0 && n <= 1) probability = n;
    else problems.push("probability must be between 0 and 1; not scored");
  }

  const madeRaw = raw.made_at ?? raw.created_at ?? raw.recorded_at;
  const made = madeRaw ? toDay(madeRaw) : null;
  if (madeRaw && !made) problems.push("made_at is not a date; using today");
  if (made && made > today) problems.push("made_at is in the future; using today");
  const madeDay = made && made <= today ? made : today;

  const dead = raw.deadline ?? (typeof raw.horizon === "string" && toDay(raw.horizon) ? raw.horizon : undefined);
  const deadline = dead ? toDay(dead) : deadlineFrom(statement, raw.horizon, madeDay);
  if (dead && !deadline) problems.push("deadline is not a date");

  const who = text(raw.provider, 80) || provider || "unknown";
  return {
    problems,
    prediction: {
      id: text(raw.id, 80) || createHash("sha256").update(`${statement}|${deadline}`).digest("hex").slice(0, 12),
      provider: who,
      statement,
      probability,
      deadline,
      made: madeDay,
      source_url: text(raw.source_url ?? raw.source, 500) || null,
    },
  };
}

export function createApp(sources: Sources, store = new Store(null), now: () => Date = () => new Date()) {
  async function find(statement: string, url: string | null, after: string | null, deadline: string | null, wait?: boolean): Promise<Finding & { type: string | null }> {
    const none = (reason: string, type: string | null = null) => ({ happened: null, reason, evidence: [], knownBy: null, type });
    const parsed = parseRule(statement, url ?? undefined);
    if (!parsed.rule) return none(parsed.why);
    if (!deadline) return none("no deadline: give a date or a number of days", parsed.rule.type);
    try {
      return { ...(await settle(parsed.rule, after, deadline, sydneyDay(now()), sources, wait)), type: parsed.rule.type };
    } catch (e) {
      return none(`source unavailable: ${(e as Error).message}`, parsed.rule.type);
    }
  }

  async function score(read: Read, persist: boolean) {
    const today = sydneyDay(now());
    const p = read.prediction;
    const stored = persist ? store.record(p, now().toISOString(), today) : null;
    if (persist && !stored) read.problems.push("store is full; not recorded");
    // the day we first saw this wording is the only date we can vouch for
    const seen = stored?.recorded_day ?? today;
    const made = stored?.made ?? p.made;
    const found = await find(p.statement, p.source_url, made, p.deadline);

    const flags: string[] = [];
    if (p.deadline && made >= p.deadline) flags.push("made on or after its deadline");
    if (p.deadline && seen > p.deadline) flags.push("first received after the deadline, so the claimed date cannot be checked");
    else if (found.knownBy && seen >= found.knownBy) flags.push("first received after the outcome was public");
    if (found.knownBy && made >= found.knownBy) flags.push("made after the outcome was public");
    const genuine = flags.length === 0;

    const happened = found.happened;
    const forecastYes = p.probability === null || p.probability >= 0.5;
    const verdict = happened === null ? "unresolved" : happened === forecastYes ? "correct" : "wrong";
    const brier = happened === null || p.probability === null ? null : Math.round((p.probability - (happened ? 1 : 0)) ** 2 * 10_000) / 10_000;

    if (stored && happened !== null) {
      store.resolve({
        id: p.id,
        provider: p.provider,
        revision: stored.revision,
        verdict: verdict as "correct" | "wrong",
        happened,
        genuine,
        brier,
        evidence: found.evidence,
        resolved_at: now().toISOString(),
      });
    }

    return {
      id: p.id,
      provider: p.provider,
      statement: p.statement,
      probability: p.probability,
      made_at: made,
      deadline: p.deadline,
      verdict,
      happened,
      brier,
      genuine_forecast: genuine,
      ...(genuine ? {} : { not_genuine_because: flags, counts_toward_track_record: false }),
      rule: found.type,
      reason: found.reason,
      evidence: found.evidence,
      recorded: stored ? { revision: stored.revision, at: stored.recorded_at } : null,
      ...(read.problems.length ? { notes: read.problems } : {}),
    };
  }

  /** Share-price wording the price rule turned down on purpose stays turned down. */
  function refused(event: string, sourceUrl: string | null): boolean {
    const parsed = parseRule(event, sourceUrl ?? undefined);
    if (parsed.rule) return false;
    if (/compound conditions|needs a dollar threshold|one prediction per CVE/.test(parsed.why)) return true;
    // an organisation's own service coming back is the restoration rule's job; "the cathedral reopened" is not
    return /needs source_url|no rule for this service/.test(parsed.why) && /\b(online shopping|online orders?|e-?commerce|website|loyalty|rewards|payments?|delivery|pick ?up)\b/i.test(event);
  }

  async function generalAnswer(event: string, today: string) {
    const found = await general(event, sources.web!, today, undefined, sources.model);
    // of two named outcomes, "down" and "under" are the no side, so the verdict never contradicts the winner
    if (found.happened !== null && /^(up|over|down|under)$/i.test(found.winner ?? "")) found.happened = /^(up|over)$/i.test(found.winner!);
    const outcome = found.happened === null ? "unresolved" : found.happened ? "yes" : "no";
    return {
      event,
      outcome,
      ...(found.happened === null ? {} : { resolved_yes: found.happened, resolved_at: found.date }),
      ...(found.winner ? { winner: found.winner } : {}),
      sources: [...new Set(found.evidence.map((e) => e.url))],
      evidence: found.evidence,
      answer: found.answer,
      confidence: found.confidence,
      reason: found.reason,
      route: found.route,
      as_of: now().toISOString(),
    };
  }

  /** The EVENT_OUTCOME_RESOLUTION_GENERAL answer: did the event happen? */
  async function resolveEvent(event: string, sourceUrl: string | null, made: string | null = null) {
    const today = sydneyDay(now());
    // questions no mechanical rule covers go to the general routes; scored predictions never do
    let core = event.length > 200 ? distill(event).text : event;
    let after = made;
    if (tickersIn(core).length) {
      const start = windowStart(event);
      const own = windowStart(core);
      if (parseRule(own.text, sourceUrl ?? undefined).rule) {
        core = own.text;
        after ??= own.after ?? start.after;
      }
    }
    const open = sources.web && !refused(core, sourceUrl);
    if (open && !parseRule(core, sourceUrl ?? undefined).rule) {
      const answer = await generalAnswer(event, today);
      return made ? { ...answer, notes: ["made_at applies to share-price, KEV and service-restoration questions only; it was not used here"] } : answer;
    }
    const written = datesIn(core);
    const deadline = written.length ? deadlineFrom(core, undefined, today) : null;
    // "after 4 December 2026" with no later date is not a window
    if (!made && after && (!deadline || after >= deadline)) after = null;
    const found = await find(core, sourceUrl, after, deadline, false);
    // a mechanical rule that could not settle it does not stop the general routes from trying
    // (they do not know the start date, so they are left out when there is one)
    if (found.happened === null && open && !after) {
      const second = await generalAnswer(event, today);
      if (second.outcome !== "unresolved") return second;
    }
    const outcome = found.happened === null ? "unresolved" : found.happened ? "yes" : "no";
    const sourcesUsed = [...new Set(found.evidence.map((e) => e.url))];
    return {
      event,
      outcome,
      ...(found.happened === null ? {} : { resolved_yes: found.happened, resolved_at: found.evidence.at(-1)?.date }),
      sources: sourcesUsed,
      evidence: found.evidence,
      answer: outcome,
      confidence: found.happened === null ? 0 : 0.95,
      reason: found.reason,
      ...(after ? { counted_after: after } : {}),
      as_of: now().toISOString(),
    };
  }

  return async function handle(req: Request): Promise<Reply> {
    const { method, path, query } = req;
    const today = sydneyDay(now());
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;

    if (method === "GET" && path === "/resolve") {
      const whole = text(query.get("question") ?? query.get("q"), MAX_QUESTION);
      const name = text(query.get("event") ?? query.get("claim") ?? query.get("query"), MAX_QUESTION);
      const event = compose(whole, name);
      if (!event) return { status: 400, body: { error: "missing_param", message: "question or event is required" } };
      const madeRaw = query.get("made_at");
      const made = madeRaw ? toDay(madeRaw) : null;
      // a start date that cannot be used is refused, never dropped: without it an earlier price could settle a later forecast
      if (madeRaw && (!made || made > today)) return { status: 400, body: { error: "bad_made_at", message: "made_at must be a date such as 2026-12-04, not in the future" } };
      return { status: 200, body: await resolveEvent(event, query.get("source_url"), made) };
    }

    if (method === "GET" && path === "/score") {
      const read = readPrediction(Object.fromEntries(query), today);
      if (!read) return { status: 400, body: { error: "missing_param", message: "statement is required" } };
      return { status: 200, body: await score(read, false) };
    }

    if (method === "POST" && (path === "/predictions" || path === "/batch")) {
      const items = Array.isArray(req.body) ? req.body : Array.isArray(body.predictions) ? body.predictions : body.claim || body.statement ? [body] : null;
      if (!items) return { status: 400, body: { error: "bad_body", message: "send a prediction, an array, or {predictions: [...]}" } };
      if (items.length > MAX_BATCH) return { status: 400, body: { error: "too_many", message: `at most ${MAX_BATCH} predictions per call` } };
      const provider = text(body.provider, 80) || undefined;
      const persist = req.authorised !== false;
      const results = [];
      let skipped = 0;
      for (const item of items) {
        const read = item && typeof item === "object" ? readPrediction(item as Record<string, unknown>, today, provider) : null;
        if (read) results.push(await score(read, persist));
        else skipped++;
      }
      const scored = results.flatMap((r) => (r.brier !== null && r.genuine_forecast ? [r.brier] : []));
      return {
        status: 200,
        body: {
          ok: true,
          persisted: persist,
          n: scored.length,
          brier: scored.length ? Math.round((scored.reduce((a, b) => a + b, 0) / scored.length) * 10_000) / 10_000 : null,
          excluded_unresolved: results.filter((r) => r.verdict === "unresolved").length,
          skipped_without_claim: skipped,
          formula: "mean((p - o)^2) over resolved, genuine predictions",
          predictions: results,
          as_of: now().toISOString(),
        },
      };
    }

    if (method === "GET" && path === "/predictions") {
      const provider = query.get("provider");
      const id = query.get("id");
      const rows = store
        .all()
        .filter((r) => (!provider || r[0]!.provider === provider) && (!id || r[0]!.id === id))
        .slice(-200)
        .map((revisions) => ({
          revisions,
          resolutions: revisions.flatMap((r) => store.resolution(r.provider, r.id, r.revision) ?? []),
        }));
      return { status: 200, body: { predictions: rows } };
    }

    if (method === "GET" && path === "/track-record") {
      const provider = query.get("provider");
      return {
        status: 200,
        body: {
          providers: trackRecord(store).filter((t) => !provider || t.provider === provider),
          note: "Provider names are self-reported. Verdicts are refreshed when a prediction is submitted again.",
          as_of: now().toISOString(),
        },
      };
    }

    return { status: 404, body: { error: "not_found" } };
  };
}
