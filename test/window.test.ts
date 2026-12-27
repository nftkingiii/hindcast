import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { windowStart } from "../src/parse.ts";
import type { Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

let asked = 0;
const sources: Sources = {
  async closes() {
    asked++;
    return {
      url: "https://prices.test/WOW",
      bars: [
        { date: "2026-12-01", close: 36 },
        { date: "2026-12-04", close: 41 },
        { date: "2026-12-10", close: 37.5 },
        { date: "2026-12-18", close: 39 },
        { date: "2026-12-22", close: 40 },
      ],
    };
  },
  async kev() {
    throw new Error("not used");
  },
  async page() {
    throw new Error("not used");
  },
};
const app = createApp(sources, new Store(null), () => new Date("2026-12-27T02:00:00Z"));
const ask = async (q: Record<string, string>) => (await app({ method: "GET", path: "/resolve", query: new URLSearchParams(q) })) as { status: number; body: any };
const event = "Will Woolworths (WOW.AX) close below $37 by 18 December 2026?";

test("made_at keeps a close from before the forecast from settling it", async () => {
  assert.equal((await ask({ event })).body.outcome, "yes"); // 36 on 1 December
  const { body } = await ask({ event, made_at: "2026-12-04" });
  assert.equal(body.outcome, "no");
  assert.equal(body.counted_after, "2026-12-04");
  assert.match(body.reason, /from 2026-12-10 to 2026-12-18/);
});

test("the start date can be written in the question", async () => {
  for (const q of [
    "Will WOW.AX close below $37 between 4 December 2026 and 18 December 2026?",
    "Will WOW.AX close below $37 between 4 and 18 December 2026?",
    "Will WOW.AX close below $37 between 4 December and 18 December 2026?",
    "Will WOW.AX close below $37 after 4 December 2026 and by 18 December 2026?",
    "Will WOW.AX close below $37 by 18 December 2026? (forecast made on 4 December 2026)",
    "Forecast made on 4 December 2026: WOW.AX will close below $37 by 18 December 2026.",
  ]) {
    const { body } = await ask({ event: q });
    assert.equal(body.outcome, "no", q + " " + body.reason);
    assert.ok(body.counted_after, q);
  }
  assert.equal((await ask({ event: "Will WOW.AX close below $37 between 1 December 2026 and 18 December 2026?" })).body.outcome, "yes");
});

test("a percentage move is measured from the start date", async () => {
  const { body } = await ask({ event: "Did WOW.AX fall at least 5% between 4 December 2026 and 18 December 2026?" });
  assert.equal(body.outcome, "yes");
  assert.equal(body.resolved_at, "2026-12-10");
});

test("a future deadline is not due yet, and is met early only by a close after the start", async () => {
  const before = asked;
  const far = (await ask({ event: "Will WOW.AX close below $25 by 28 February 2027?" })).body;
  assert.equal(far.outcome, "unresolved");
  assert.match(far.reason, /^not due yet: the deadline 2027-02-28/);
  assert.equal(asked, before);
  const open = (await ask({ event: "Will WOW.AX close below $37 by 28 February 2027?", made_at: "2026-12-04" })).body;
  assert.match(open.reason, /^not due yet/);
  const met = (await ask({ event: "Will WOW.AX close below $38 by 28 February 2027?", made_at: "2026-12-04" })).body;
  assert.equal(met.outcome, "yes");
  assert.equal(met.resolved_at, "2026-12-10");
});

test("a start date that cannot be used is refused", async () => {
  assert.equal((await ask({ event, made_at: "soon" })).status, 400);
  assert.equal((await ask({ event, made_at: "2027-01-05" })).status, 400);
});

test("a date that is not a start is left alone", () => {
  assert.equal(windowStart("Did WOW shares close below $38 on 16 December 2026?").after, null);
  assert.equal(windowStart(event).after, null);
});
