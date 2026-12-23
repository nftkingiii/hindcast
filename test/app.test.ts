import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { deadlineFrom, parseRule } from "../src/parse.ts";
import { isOfficial, pageDate, type Sources } from "../src/sources.ts";
import { Store } from "../src/store.ts";

let page = { url: "https://www.woolworthsgroup.com.au/update", published: "2026-12-20" as string | null, text: "Online shopping remains unavailable." };
const sources: Sources = {
  async closes() {
    return {
      url: "https://prices.test/WOW",
      bars: [
        { date: "2026-12-01", close: 40 },
        { date: "2026-12-02", close: 41 },
        { date: "2026-12-10", close: 37 },
        { date: "2026-12-15", close: 36 },
        { date: "2026-12-16", close: 39 },
      ],
    };
  },
  async kev() {
    return {
      url: "https://kev.test",
      released: "2026-12-22",
      added: new Map([["CVE-2026-1111", "2026-12-10"]]),
      vendor: new Map([["CVE-2026-1111", "Acme Widget"]]),
    };
  },
  async page() {
    return page;
  },
};

let clock = new Date("2026-12-23T02:00:00Z");
const make = (store = new Store(null)) => createApp(sources, store, () => clock);
const get = async (app: ReturnType<typeof make>, path: string, q: Record<string, string>) =>
  (await app({ method: "GET", path, query: new URLSearchParams(q) })).body as any;
const post = async (app: ReturnType<typeof make>, body: unknown, authorised = true) =>
  (await app({ method: "POST", path: "/batch", query: new URLSearchParams(), body, authorised })).body as any;

test("parses thresholds, moves, KEV and negation", () => {
  const a = parseRule("Woolworths (ASX:WOW) shares will close below A$35.50 by 15 January 2027").rule!;
  assert.deepEqual(a, { type: "asx_close", ticker: "WOW", comparator: "below", price: 35.5, mode: "any", negated: false });
  assert.equal((parseRule("COL.AX will not fall more than 5% by 2027-01-15").rule as any).negated, true);
  assert.equal(parseRule("CVE-2026-1111 will be added to CISA KEV by 2027-01-01").rule!.type, "cisa_kev");
  assert.equal(parseRule("Woolworths sales will fall more than 5% and its shares will drop").rule, null);
  assert.equal(parseRule("Coles will gain customers").rule, null);
  assert.equal(deadlineFrom("x happens before 2027-01-01", undefined, "2026-12-01"), "2026-12-31");
  assert.equal(deadlineFrom("a service reports an outage within 7 days", undefined, "2026-12-01"), "2026-12-08");
});

test("resolves events yes, no and unresolved", async () => {
  const app = make();
  const yes = await get(app, "/resolve", { event: "Was CVE-2026-1111 added to the CISA KEV catalog by 15 December 2026?" });
  assert.equal(yes.outcome, "yes");
  assert.equal(yes.resolved_yes, true);
  const no = await get(app, "/resolve", { event: "Was CVE-2026-2222 added to CISA KEV by 2026-12-15?" });
  assert.equal(no.outcome, "no");
  const other = await get(app, "/resolve", { event: "Will it rain in Perth by 2027-01-01?" });
  assert.equal(other.outcome, "unresolved");
  assert.equal(other.reason, "no rule for this type");
  assert.ok(!("resolved_yes" in other));
  const low = await get(app, "/resolve", { event: "Did WOW shares close below $38 by 16 December 2026?" });
  assert.equal(low.outcome, "yes");
  const on = await get(app, "/resolve", { event: "Did WOW shares close below $38 on 16 December 2026?" });
  assert.equal(on.outcome, "no");
});

test("a forecast recorded in time is scored once its deadline passes; before that it waits", async () => {
  const store = new Store(null);
  clock = new Date("2026-12-02T02:00:00Z");
  const app = make(store);
  const item = { id: "p1", claim: "WOW shares will close below $38 by 2026-12-15", p: 0.7, status: "UNRESOLVED", outcome: null };
  const early = await post(app, { provider: "praman", predictions: [item] });
  assert.equal(early.predictions[0].verdict, "unresolved");
  clock = new Date("2026-12-23T02:00:00Z");
  const late = await post(app, { provider: "praman", predictions: [item] });
  const row = late.predictions[0];
  assert.equal(row.verdict, "correct");
  assert.equal(row.genuine_forecast, true);
  assert.equal(row.brier, 0.09);
  assert.equal(row.made_at, "2026-12-02");
  assert.equal(row.evidence[0].date, "2026-12-10");
  const track = await get(app, "/track-record", {});
  assert.equal(track.providers[0].mean_brier, 0.09);
  assert.deepEqual(track.providers[0].calibration[0], { bucket: "0.7-0.8", n: 1, mean_probability: 0.7, observed_frequency: 1 });
});

test("a back-dated prediction is marked and left out of the track record", async () => {
  clock = new Date("2026-12-23T02:00:00Z");
  const app = make();
  const out = await post(app, [{ claim: "WOW will close below $38 by 2026-12-15", p: 0.99, made_at: "2026-12-01", provider: "x" }]);
  assert.equal(out.predictions[0].genuine_forecast, false);
  assert.equal(out.n, 0);
  const track = await get(app, "/track-record", {});
  assert.equal(track.providers[0].mean_brier, null);
  assert.equal(track.providers[0].not_genuine, 1);
});

test("evidence from before the prediction does not resolve it", async () => {
  const out = await get(make(), "/score", { statement: "CVE-2026-1111 will be added to CISA KEV by 2026-12-20", made_at: "2026-12-12", probability: "0.9" });
  assert.equal(out.verdict, "unresolved");
  assert.match(out.reason, /already true/);
  assert.equal(out.genuine_forecast, false);
});

test("revisions are appended, never overwritten, and survive a restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "hindcast-")), "p.jsonl");
  clock = new Date("2026-12-02T02:00:00Z");
  const app = make(new Store(path));
  const item = { id: "r1", provider: "x", statement: "WOW shares will close above $50 by 2026-12-15", probability: 0.4 };
  await post(app, [item]);
  await post(app, [item]);
  await post(app, [{ ...item, probability: 0.1 }]);
  assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 2);
  clock = new Date("2026-12-23T02:00:00Z");
  const reloaded = make(new Store(path));
  const list = await get(reloaded, "/predictions", { id: "r1" });
  assert.deepEqual(list.predictions[0].revisions.map((r: any) => r.probability), [0.4, 0.1]);
});

test("writes without the token are answered but not stored", async () => {
  const store = new Store(null);
  const out = await post(make(store), [{ claim: "CVE-2026-2222 will be added to CISA KEV by 2027-01-05", p: 0.2 }], false);
  assert.equal(out.persisted, false);
  assert.equal(store.lines.length, 0);
});

test("restoration needs a dated official page; silence is not a no", async () => {
  clock = new Date("2026-12-23T02:00:00Z");
  const q = { event: "Was Woolworths online shopping restored by 19 December 2026?", source_url: page.url };
  assert.equal((await get(make(), "/resolve", q)).outcome, "no");
  page = { ...page, text: "We are working to restore online shopping." };
  assert.equal((await get(make(), "/resolve", q)).outcome, "unresolved");
  page = { ...page, published: "2026-12-18", text: "Online shopping has been restored." };
  assert.equal((await get(make(), "/resolve", q)).outcome, "yes");
  page = { ...page, published: null };
  assert.equal((await get(make(), "/resolve", q)).outcome, "unresolved");
  assert.equal(isOfficial("https://woolworthsgroup.com.au.evil.example/x"), false);
  assert.equal(isOfficial("http://127.0.0.1/x"), false);
  assert.equal(pageDate('<meta property="article:published_time" content="2026-12-16T06:00:00Z">'), "2026-12-16");
});

test("a source failure is an honest unresolved, not an error", async () => {
  const app = createApp({ ...sources, kev: async () => { throw new Error("www.cisa.gov returned 503"); } }, new Store(null), () => clock);
  const reply = await app({ method: "GET", path: "/resolve", query: new URLSearchParams({ event: "Was CVE-2026-1111 in CISA KEV by 2026-12-20?" }) });
  assert.equal(reply.status, 200);
  assert.match((reply.body as any).reason, /503/);
});

test("plural share wording is read as a price prediction", () => {
  assert.equal(parseRule("WOW shares will fall more than 10% by 18 December 2026").rule!.type, "asx_move");
});
