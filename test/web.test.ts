/** The shared reader and the two general-route guards, against made-up responses; nothing touches the network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { general } from "../src/general/index.ts";
import { HttpError, liveGet, type GetOptions } from "../src/general/web.ts";

const URL_A = "https://en.wikipedia.org/w/api.php?titles=A";

/** A reader over a scripted source, with the waits shortened. */
function reader(script: (call: number, url: string) => Response, options: GetOptions = {}) {
  const calls: { url: string; at: number }[] = [];
  const get = liveGet({
    backoffMs: 5,
    limits: { "en.wikipedia.org": { concurrency: 2, spacingMs: 0 } },
    fetch: (async (url: string) => {
      calls.push({ url, at: Date.now() });
      return script(calls.length, url);
    }) as typeof fetch,
    ...options,
  });
  return { get, calls };
}

const ok = () => new Response("body");
const throttled = (seconds: string) => new Response("", { status: 429, headers: { "retry-after": seconds } });

test("a 429 is retried after the time the source asks for", async () => {
  const { get, calls } = reader((n) => (n === 1 ? throttled("0.2") : ok()));
  assert.equal(await get(URL_A), "body");
  assert.equal(calls.length, 2);
  assert.ok(calls[1]!.at - calls[0]!.at >= 190);
});

test("a wait longer than the budget gives up instead of hammering the source", async () => {
  const { get, calls } = reader(() => throttled("600"), { budgetMs: 100 });
  await assert.rejects(get(URL_A), (e: unknown) => e instanceof HttpError && e.status === 429);
  assert.equal(calls.length, 1);
});

test("identical requests are shared and then cached; a missing page is not retried", async () => {
  const { get, calls } = reader((_, url) => (url.endsWith("gone") ? new Response("", { status: 404 }) : ok()));
  await Promise.all([get(URL_A), get(URL_A), get(URL_A)]);
  await get(URL_A);
  assert.equal(calls.length, 1);
  await assert.rejects(get(`${URL_A}gone`));
  assert.equal(calls.length, 2);
});

test("a host is asked by no more than its limit at once", async () => {
  let active = 0;
  let most = 0;
  const get = liveGet({
    limits: { "en.wikipedia.org": { concurrency: 2, spacingMs: 0 } },
    fetch: (async () => {
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return ok();
    }) as typeof fetch,
  });
  await Promise.all([1, 2, 3, 4, 5].map((n) => get(`${URL_A}${n}`)));
  assert.equal(most, 2);
});

const article = (title: string, text: string) => async (url: string) =>
  JSON.stringify(url.includes("list=search") ? { query: { search: [{ title }] } } : { query: { pages: [{ title, revisions: [{ slots: { main: { content: "" } } }], extract: text }] } });

test("somebody else resigning from a person's cabinet is not that person resigning", async () => {
  const q = "Did Ann Lee resign as prime minister in July 2022?";
  const others = await general(q, article("Ann Lee", "Ann Lee is a former prime minister. On 5 July 2022, Roe and Poe resigned from Lee's cabinet."), "2026-12-23");
  assert.equal(others.happened, null);
  const own = await general(q, article("Ann Lee", "Ann Lee is a former prime minister. On 7 July 2022, Lee resigned as leader of the party."), "2026-12-23");
  assert.equal(own.happened, true);
});

test("a choice about a future event is not reported as not happened yet", async () => {
  const found = await general("Which city was chosen to host the 2032 Summer Olympics?", async () => JSON.stringify({ query: { search: [] } }), "2026-12-23");
  assert.doesNotMatch(found.answer, /not happened yet/);
});
