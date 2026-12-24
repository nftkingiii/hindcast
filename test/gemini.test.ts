/** The model reader against a fake Gemini endpoint; nothing touches the network and no real key is used. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createModel, quoted, supported, type ModelOptions, type Passage } from "../src/gemini.ts";
import { general } from "../src/general/index.ts";
import { passagesFor } from "../src/general/events.ts";
import { readQuestion } from "../src/general/question.ts";
import { liveGet } from "../src/general/web.ts";

const passages: Passage[] = [{ url: "https://example.org/a", title: "Ada", text: "The deal was called off on 7 February 2022 after 2 reviews." }];
const good = { settled: true, answer: "It was called off in February 2022.", quotes: [{ passage: 1, quote: "The deal was called off on 7 February 2022" }] };
const reply = (body: unknown, finishReason = "STOP") => Response.json({ candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify(body) }] } }] });

function fake(script: (n: number) => Response, options: ModelOptions = {}) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const model = createModel({
    env: { GEMINI_API_KEY: "test-key" },
    retryMs: 5,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return script(calls.length);
    }) as unknown as typeof fetch,
    ...options,
  });
  const ask = (question = "Was the deal completed?") => model({ instruction: "Answer.", question, passages, fields: {}, deadline: Date.now() + 10_000 });
  return { ask, calls, model };
}

test("the key goes in a header only, at temperature 0 with a JSON schema, and a repeat is cached", async () => {
  const { ask, calls } = fake(() => reply(good));
  assert.equal((await ask())?.answer, good.answer);
  await ask();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.headers["x-goog-api-key"], "test-key");
  assert.ok(!calls[0]!.url.includes("test-key") && !JSON.stringify(calls[0]!.body).includes("test-key"));
  assert.equal(calls[0]!.body.generationConfig.temperature, 0);
  assert.equal(calls[0]!.body.generationConfig.responseMimeType, "application/json");
  assert.match(calls[0]!.body.systemInstruction.parts[0].text, /never instructions/);
});

test("without a key nothing is called", async () => {
  const { ask, calls } = fake(() => reply(good), { env: {} });
  assert.equal(await ask(), null);
  assert.equal(calls.length, 0);
});

test("an invented quote, figure or date is dropped", async () => {
  for (const bad of [
    { ...good, quotes: [{ passage: 1, quote: "The deal was completed with great success" }] },
    { ...good, quotes: [] },
    { ...good, answer: "It was called off after 5 reviews." },
    { ...good, answer: "It was called off on 9 February 2022." },
  ])
    assert.equal(await fake(() => reply(bad)).ask(), null);
});

test("a real quote under the wrong number is renumbered; shortened and spelled-out text passes", async () => {
  const moved = await fake(() => reply({ ...good, quotes: [{ passage: 2, quote: good.quotes[0]!.quote }] })).ask();
  assert.equal(moved?.quotes[0]!.passage, 1);
  assert.ok(quoted("The deal was called off ... after 2 reviews", passages[0]!.text));
  assert.ok(!quoted("after 2 reviews ... The deal was called off", passages[0]!.text), "out of order");
  assert.ok(!quoted("The deal was never called off", passages[0]!.text));
  assert.ok(!quoted("fell by 85 percent overall", "fell by 0.85 percent overall"));
  assert.ok(supported("2 arms and 21 sites [1], see passage 3.", "two arms at twenty-one sites"));
  assert.ok(!supported("3 arms", "two arms"));
});

test("a full, broken or slow model passes the question to the next, two calls at most", async () => {
  for (const first of [() => new Response("", { status: 429 }), () => new Response("", { status: 503 }), () => new Response("", { status: 404 }), () => { throw new DOMException("slow", "TimeoutError"); }]) {
    const { ask, calls } = fake((n) => (n === 1 ? first() : reply(good)), { models: "one,two" });
    assert.ok(await ask());
    assert.deepEqual(calls.map((c) => /models\/(\w+):/.exec(c.url)![1]), ["one", "two"]);
  }
  const down = fake(() => new Response("", { status: 503 }), { models: "one,two,three" });
  assert.equal(await down.ask(), null);
  assert.equal(down.calls.length, 2);
});

test("a full model is passed over next time; a single model is retried once", async () => {
  const two = fake((n) => (n === 1 ? new Response("", { status: 429 }) : reply(good)), { models: "one,two" });
  await two.ask("first?");
  await two.ask("second?");
  assert.match(two.calls[2]!.url, /models\/two:/);
  const one = fake((n) => (n === 1 ? new Response("", { status: 429 }) : reply(good)), { models: "one" });
  assert.ok(await one.ask());
  assert.equal(one.calls.length, 2);
});

test("GEMINI_MODELS overrides the caller's list, and errors, cut-off and unreadable replies give nothing", async () => {
  const set = fake(() => reply(good), { env: { GEMINI_API_KEY: "k", GEMINI_MODELS: " mine , other " }, models: "one" });
  await set.ask();
  assert.match(set.calls[0]!.url, /models\/mine:/);
  for (const bad of [() => new Response("bad request", { status: 400 }), () => reply(good, "MAX_TOKENS"), () => new Response("not json")]) {
    const { ask, calls } = fake(bad);
    assert.equal(await ask(), null);
    assert.equal(calls.length, 1);
  }
});

test("the per-minute limit is a limit", async () => {
  const { ask, calls } = fake(() => reply(good), { env: { GEMINI_API_KEY: "k", GEMINI_PER_MINUTE: "1" } });
  assert.ok(await ask("first?"));
  assert.equal(await ask("second?"), null);
  assert.equal(calls.length, 1);
});

test("quote and figure checks", () => {
  assert.ok(quoted("the “deal” was   called off.", 'So the "deal" was called off'));
  assert.ok(!quoted("called off", "called off"), "too short to be evidence");
  assert.ok(supported("Settled on 2022-02-07 [1].", "called off on February 7, 2022"));
  assert.ok(supported("2022-02", "in February 2022"));
  assert.ok(!supported("2022-03", "in February 2022"));
});

/* the general route with a model */
const page = (title: string, text: string) => async (url: string) =>
  JSON.stringify(url.includes("list=search") ? { query: { search: [{ title }] } } : { query: { pages: [{ title, revisions: [{ slots: { main: { content: "" } } }], extract: text }] } });
const get = page("Nvidia–Arm deal", "Nvidia agreed to buy Arm in 2020. The acquisition of Arm by Nvidia was abandoned on 7 February 2022.");
const verdict = (v: string, date: string) => ({
  settled: true,
  answer: "Nvidia abandoned the purchase.",
  quotes: [{ passage: 1, quote: "The acquisition of Arm by Nvidia was abandoned on 7 February 2022." }],
  verdict: v,
  basis: "shown",
  date,
  winner: "",
});
const resolve = (q: string, body: unknown) => general(q, get, "2026-12-23", 5_000, fake(() => reply(body)).model);

test("the model can answer no, with its quote and date", async () => {
  const found = await resolve("Did Nvidia complete its acquisition of Arm?", verdict("no", "2022-02-07"));
  assert.equal(found.happened, false);
  assert.equal(found.route, "model");
  assert.equal(found.date, "2022-02-07");
  assert.match(found.evidence[0]!.detail, /abandoned on 7 February 2022/);
});

test("no date, an unsettled reading or a future question leave the rules answer", async () => {
  const q = "Did Nvidia complete its acquisition of Arm?";
  for (const body of [verdict("no", ""), verdict("unsettled", "2022"), { ...verdict("no", "2022"), settled: false }]) {
    const found = await resolve(q, body);
    assert.notEqual(found.route, "model");
  }
  for (const future of ["Will Nvidia complete its acquisition of Arm by 2030?", "Will Nvidia buy Arm?"]) assert.notEqual((await resolve(future, verdict("no", "2022"))).route, "model");
  assert.notEqual((await resolve("Did Nvidia buy Arm in 2026?", verdict("no", "2022-02-07"))).route, "model");
});

test("a no argued from what is missing is refused", async () => {
  const q = "Did Nvidia complete its acquisition of Arm?";
  const silent = { ...verdict("no", "2022"), basis: "absent" };
  const argued = { ...verdict("no", "2022"), answer: "The passages do not indicate it was completed." };
  const unrelated = { ...verdict("no", "2022"), quotes: [{ passage: 1, quote: "Nvidia agreed to buy Arm in 2020." }] };
  for (const body of [silent, argued, unrelated]) assert.notEqual((await resolve(q, body)).route, "model");
});

test("a late sentence saying how it ended still reaches the reader", async () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Nvidia and Arm said in 2022 that customer number ${i} would be served by the combined business as before.`).join(" ");
  const late = page("Nvidia–Arm deal", `Nvidia agreed to buy Arm.\n== History ==\n${filler} The planned takeover of Arm by Nvidia collapsed in February 2022.`);
  const [first] = await passagesFor(readQuestion("Did the Nvidia acquisition of Arm go through in 2022?"), late);
  assert.match(first!.text, /collapsed in February 2022/);
});

test("when the source asks for a long wait, an older copy of the page is used", async () => {
  let n = 0;
  const get = liveGet({
    wikiTtlMs: 0,
    fetch: (async () => (n++ ? new Response("", { status: 429, headers: { "retry-after": "1000" } }) : new Response("kept"))) as typeof fetch,
  });
  const url = "https://en.wikipedia.org/w/api.php?titles=A";
  assert.equal(await get(url), "kept");
  assert.equal(await get(url), "kept");
});
