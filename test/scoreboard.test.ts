/** The scoreboard route, against responses shaped like TheSportsDB's and the NHL's. No network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { earthquake } from "../src/general/quakes.ts";
import { general } from "../src/general/index.ts";
import { readQuestion } from "../src/general/question.ts";
import { sides, whenAsked } from "../src/general/scoreboard.ts";
import { HttpError, type Get } from "../src/general/web.ts";

const TODAY = "2026-12-23";
type Row = [home: string, away: string, hs: number | null, as: number | null, day: string, status?: string, league?: string, sport?: string];

/** Answers like searchevents.php: "Home_vs_Away", filtered by &d= or &s=, one result. */
function board(rows: Row[], asked: string[] = []): Get {
  return async (url) => {
    asked.push(url);
    const u = new URL(url);
    if (u.hostname !== "www.thesportsdb.com") throw new HttpError(404, u.hostname);
    const hit = rows.find(([h, a, , , day]) => u.searchParams.get("e") === `${h}_vs_${a}`.replace(/ /g, "_") && (!u.searchParams.get("d") || u.searchParams.get("d") === day));
    if (!hit) return JSON.stringify({ event: null });
    const [strHomeTeam, strAwayTeam, intHomeScore, intAwayScore, dateEvent, strStatus = "FT", strLeague = "NBA", strSport = "Basketball"] = hit;
    return JSON.stringify({ event: [{ strHomeTeam, strAwayTeam, intHomeScore, intAwayScore, dateEvent, strStatus, strLeague, strSport }] });
  };
}

const PISTONS: Row = ["Detroit Pistons", "Los Angeles Lakers", 116, 121, "2026-11-08"];
const ELCHE: Row = ["Elche", "Real Betis", 0, 2, "2026-11-08", "FT", "Spanish La Liga", "Soccer"];
const ask = async (q: string, rows: Row[] = [PISTONS, ELCHE]) => general(q, board(rows), TODAY);

test("a date without its year is the latest past one", () => {
  assert.equal(whenAsked("Lakers at Pistons, Nov 8", TODAY).day, "2026-11-08");
  assert.equal(whenAsked("Warriors @ Lakers, 21 Oct", TODAY).day, "2026-10-21");
  assert.equal(whenAsked("on 30 December", TODAY).day, "2025-12-30");
  assert.deepEqual(whenAsked("the November game", TODAY), { day: null, month: "2026-11" });
  assert.deepEqual(whenAsked("Lakers may win", TODAY), { day: null, month: null });
});

test("nicknames, cities and ambiguity", () => {
  const names = (q: string) => (sides(q) as { team: { name: string } }[]).map((s) => s.team.name);
  assert.deepEqual(names("Warriors @ Lakers"), ["Golden State Warriors", "Los Angeles Lakers"]);
  assert.deepEqual(names("Kings at Lakers total"), ["Sacramento Kings", "Los Angeles Lakers"]);
  assert.deepEqual(names("New York City FC and Inter Miami"), ["New York City FC", "Inter Miami"]);
  assert.equal(sides("New York against Boston"), "ambiguous");
  assert.equal(sides("Who became prime minister?"), null);
});

test("terse, spread, total, margin, team points and status questions", async () => {
  const cases: [string, boolean, RegExp][] = [
    ["Lakers at Pistons, Nov 8. Who won?", true, /^Los Angeles Lakers 121, Detroit Pistons 116 \(NBA, 8 November 2026\)\.$/],
    ["Did the Pistons beat the Lakers on Nov 8?", false, /^No\. Los Angeles Lakers 121/],
    ["I hold the Elche -1.5 side on Elche vs Real Betis. Did Elche cover?", false, /lost by 2.*most recent/],
    ["Settle the 220.5 total for Lakers at Pistons, Nov 8", true, /237 combined, over 220\.5/],
    ["Lakers at Pistons, Nov 8: did the total stay under 220.5?", false, /^No\. 237 combined/],
    ["Lakers at Pistons on Nov 8, margin 6 or more?", false, /^No\. The margin was 5/],
    ["Did the Lakers score more than 120.5 points at the Pistons on Nov 8?", true, /Lakers scored 121/],
    ["Elche vs Real Betis: did both teams score?", false, /one side did not score/],
    ["Elche against Real Betis: complete or not?", true, /^Yes, finished\./],
  ];
  for (const [q, happened, answer] of cases) {
    const found = await ask(q);
    assert.equal(found.happened, happened, q);
    assert.match(found.answer, answer, q);
    assert.equal(found.route, "score", q);
  }
});

test("the source's date is looked for a day either side and stated", async () => {
  const found = await ask("Lakers at Pistons, Nov 7. Who won?");
  assert.match(found.answer, /dates it 8 November 2026/);
});

test("an unplayed, missing or other-period match is never answered, and no other route takes it", async () => {
  const lyon: Row = ["Lyon", "Lens", null, null, "2027-02-13", "NS", "French Ligue 1", "Soccer"];
  const other = await ask("Result of the October 2026 Ligue 1 game between Lyon and Lens?", [lyon]);
  assert.equal(other.happened, null);
  assert.equal(other.route, "score");
  const later = await ask("Lakers at Pistons, Nov 8. Who won?", [["Detroit Pistons", "Los Angeles Lakers", null, null, "2026-11-08", "NS"]]);
  assert.equal(later.happened, null);
  const half = await ask("Who led at half-time, Lakers at Pistons, Nov 8?");
  assert.equal(half.happened, null);
});

test("requests stay few", async () => {
  const asked: string[] = [];
  await general("Lakers at Pistons, Nov 8. Who won?", board([PISTONS], asked), TODAY);
  assert.equal(asked.filter((u) => u.includes("thesportsdb")).length, 1);
});

test("a worldwide earthquake count, with the bound as worded", async () => {
  const urls: string[] = [];
  const get: Get = async (url) => (urls.push(url), JSON.stringify({ count: 0 }));
  const q = "Was there an earthquake of magnitude greater than 7.0 anywhere in the world between October 15 and October 31, 2026 (UTC)?";
  const found = await earthquake(readQuestion(q), get, TODAY);
  assert.equal(found!.happened, false);
  assert.match(urls[0]!, /starttime=2026-10-15&endtime=2026-11-01&minmagnitude=7\.01/);
  assert.equal(await earthquake(readQuestion("Was there an earthquake in Japan on 3 May 2026?"), get, TODAY), null);
});

test("unbeaten, a P1 or P2 market, and a day given without its month", async () => {
  const avoid = await ask("Lakers at Pistons, Nov 8: did the Pistons avoid defeat?");
  assert.equal(avoid.happened, false);
  assert.match(avoid.answer, /^No\./);
  const market = await ask("UMA proposal: resolve market 'Los Angeles Lakers beat Detroit Pistons, Nov 8' to P1 (Yes) or P2 (No).");
  assert.match(market.answer, /^P1\. Yes\./);
  const other = await ask("Which side won Lakers vs Pistons on the 7th?");
  assert.equal(other.happened, null);
});

test("city names are read when only one league fits, and part of a name counts as that side", async () => {
  const celtics: Row = ["Boston Celtics", "Milwaukee Bucks", 117, 97, "2026-11-08"];
  const boston = await ask("Did Boston beat Milwaukee on November 8, 2026?", [celtics]);
  assert.equal(boston.happened, true);
  assert.match(boston.answer, /^Yes\. Boston Celtics 117/);
  assert.equal(sides("New York against Boston"), "ambiguous");
  assert.equal((await ask("Carolina vs Chicago, who won?")).happened, null);
  const kraken: Row = ["Seattle Kraken", "New York Rangers", 3, 4, "2026-11-07", "FT", "NHL", "Ice Hockey"];
  const rangers = await ask("Rangers at Kraken on 7 Nov: did New York win?", [kraken]);
  assert.match(rangers.answer, /^Yes\. New York Rangers 4/);
  const forest: Row = ["Nottingham Forest", "Manchester City", 3, 1, "2026-11-07", "FT", "English Premier League", "Soccer"];
  const city = await ask("Man City at Nottingham Forest 7 Nov: did City avoid defeat?", [forest]);
  assert.equal(city.happened, false);
  assert.match(city.answer, /^No\. Nottingham Forest 3/);
});

test("a market answers only for its own title, settled, and never from a price", async () => {
  const market = (question: string, prices: string[], status = "resolved", outcomes = ["BIG Academy", "KUUSAMO.gg"]) => ({ question, outcomes: JSON.stringify(outcomes), outcomePrices: JSON.stringify(prices), umaResolutionStatus: status, closed: status === "resolved", closedTime: "2026-05-07" });
  const from = (markets: object[]): Get => async (url) => {
    if (!url.includes("gamma-api")) throw new HttpError(404, "none");
    return JSON.stringify({ events: [{ slug: "e", markets }] });
  };
  const title = "Counter-Strike: BIG Academy vs KUUSAMO.gg - Map 1 Winner Resolution";
  const name = "Counter-Strike: BIG Academy vs KUUSAMO.gg - Map 1 Winner";
  const found = await general(title, from([market(name, ["1", "0"]), market(name.replace("Map 1", "Map 2"), ["0", "1"])]), TODAY);
  assert.match(found.answer, /^BIG Academy\. Polymarket settled/);
  assert.equal((await general(title, from([market(name, ["0.99", "0.01"], "proposed")]), TODAY)).happened, null);
  assert.equal((await general(title, from([market(name, ["1", "0"]), market(name, ["0", "1"])]), TODAY)).happened, null);
});

test("the ECB table is read by effective date, and a floor is judged on the day", async () => {
  const row = (y: string, d: string, v: string) => `<tr><td><strong>${y}</strong></td><td>${d}</td><td>${v}</td><td>-</td></tr>`;
  const page = `<table>${row("2026", "17 Jun.", "2.25")}${row("2025", "11 Jun.", "2.00")}${row("", "23 Apr.", "2.25")}</table>`;
  const get: Get = async (url) => {
    if (!url.includes("ecb.europa.eu")) throw new HttpError(404, "none");
    return page;
  };
  const found = await general("What was the European Central Bank DFR on 2026-02-10, and does that settle a contract with a floor of 1.40% as YES (floor met) or NO?", get, TODAY);
  assert.equal(found.happened, true);
  assert.match(found.answer, /^Yes\. .*2\.00%, so the floor of 1\.40% is met/);
});
