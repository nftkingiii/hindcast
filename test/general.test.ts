/** Every general /resolve route against made-up source responses; nothing here touches the network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { general } from "../src/general/index.ts";
import { HttpError, type Get } from "../src/general/web.ts";
import type { Sources } from "../src/sources.ts";

type Fake = { pages?: Record<string, [wikitext: string, text?: string]>; search?: string[]; urls?: [string, unknown][] };

const fake = ({ pages = {}, search = [], urls = [] }: Fake): Get => async (url) => {
  if (url.includes("en.wikipedia.org")) {
    if (url.includes("list=search")) return JSON.stringify({ query: { search: search.map((title) => ({ title })) } });
    const title = new URL(url).searchParams.get("titles")!;
    const p = pages[title];
    return JSON.stringify({ query: { pages: [p ? { title, revisions: [{ slots: { main: { content: p[0] } } }], extract: p[1] ?? "" } : { title, missing: true }] } });
  }
  const hit = urls.find(([part]) => url.includes(part));
  if (!hit) throw new HttpError(404, new URL(url).hostname);
  return typeof hit[1] === "string" ? hit[1] : JSON.stringify(hit[1]);
};

const TODAY = "2026-12-23";
const ask = (q: string, f: Fake) => general(q, fake(f), TODAY);

const worldCup: Fake = {
  pages: {
    "2022 FIFA World Cup final": [
      "{{Infobox football match\n| team1 = [[Argentina national football team|Argentina]]\n| team1score = 3\n| team2 = [[France national football team|France]]\n| team2score = 3\n| details = After extra time<br />Argentina won 4–2 on [[Penalty shoot-out|penalties]]\n| date = {{Start date|2022|12|18|df=y}}\n}}",
      "Argentina won the final 4–2 on penalties following a 3–3 draw after extra time.",
    ],
  },
};

test("sport final: winner, score, quote and source", async () => {
  const who = await ask("Who won the 2022 FIFA World Cup final?", worldCup);
  assert.equal(who.happened, true);
  assert.equal(who.winner, "Argentina");
  assert.match(who.answer, /3–3 France.*4–2 on penalties/);
  assert.match(who.evidence[0]!.detail, /Argentina won the final/);
  assert.match(who.evidence[0]!.url, /2022_FIFA_World_Cup_final/);
  assert.equal((await ask("Did France win the 2022 World Cup final?", worldCup)).happened, false);
  assert.equal((await ask("Did Argentina win the 2022 World Cup?", worldCup)).happened, true);
  assert.equal((await ask("Did Argentina win the 2022 World Cup by more than 2 goals?", worldCup)).happened, null);
});

test("wrong year, wrong sport and future editions are not answered with another event", async () => {
  for (const q of ["Who won the 2023 FIFA World Cup final?", "Who won the 2018 World Cup final?", "Who won the 2022 Rugby World Cup?", "Who won the 2030 World Cup final?", "Who was the top scorer at the 2022 World Cup?"]) {
    const out = await ask(q, worldCup);
    assert.equal(out.happened, null, q);
    assert.equal(out.winner, undefined, q);
  }
});

test("series, tennis and Olympic infoboxes", async () => {
  const ws = await ask("Who won the 2024 World Series?", {
    pages: { "2024 World Series": ["{{Infobox baseball championship series\n| champion = [[x|Los Angeles Dodgers]] (4)\n| runnerup = [[y|New York Yankees]] (1)\n| date = October 25–30\n}}"] },
  });
  assert.equal(ws.winner, "Los Angeles Dodgers");
  assert.match(ws.answer, /series 4–1 over New York Yankees/);
  assert.equal(ws.date, "2024-10-30");
  const tennis: Fake = { pages: { "2024 Wimbledon Championships – Men's singles": ["{{Infobox tennis tournament event|2024|\n| champ = {{flagicon|ESP}} [[Carlos Alcaraz]]\n| runner = [[Novak Djokovic]]\n| score = 6–2, 6–2, 7–6\n}}"] } };
  assert.equal((await ask("Who won the men's singles at Wimbledon 2024?", tennis)).winner, "Carlos Alcaraz");
  assert.equal((await ask("Who won Wimbledon 2024?", tennis)).happened, null);
  const sprint = await ask("Who won the men's 100m at the 2024 Olympics?", {
    pages: { "Athletics at the 2024 Summer Olympics – Men's 100 metres": ["{{Infobox Olympic event\n| dates = 4 August 2024\n| win_value = 9.784\n| gold = [[Noah Lyles]]\n| goldNOC = USA\n}}"] },
  });
  assert.equal(sprint.winner, "Noah Lyles");
  assert.match(sprint.answer, /9\.784/);
});

test("a dated fixture: official MLB results, and a team season article", async () => {
  const mlb: Fake = {
    urls: [["statsapi.mlb.com", { dates: [{ games: [{ status: { abstractGameState: "Final" }, teams: { home: { score: 7, team: { name: "New York Yankees" } }, away: { score: 5, team: { name: "Boston Red Sox" } } } }] }] }]],
  };
  const yes = await ask("Did the New York Yankees beat the Boston Red Sox on 5 July 2024?", mlb);
  assert.equal(yes.happened, true);
  assert.match(yes.answer, /New York Yankees 7, Boston Red Sox 5/);
  const soccer: Fake = {
    search: ["2024–25 Arsenal F.C. season"],
    pages: { "2024–25 Arsenal F.C. season": ["{{football box collapsible\n| date = 16 March 2025\n| team1 = Arsenal\n| score = 1–0\n| team2 = [[Chelsea F.C.|Chelsea]]\n}}"] },
  };
  const out = await ask("Did Chelsea beat Arsenal on 16 March 2025?", soccer);
  assert.equal(out.happened, false);
  assert.equal(out.winner, "Arsenal");
  assert.equal((await ask("Did Arsenal beat Chelsea on 17 March 2025?", soccer)).happened, null);
  assert.equal((await ask("Did Arsenal beat Chelsea in 2025?", soccer)).happened, null);
});

test("Formula One from Jolpica", async () => {
  const f: Fake = {
    urls: [
      ["/2024/8/results", { MRData: { RaceTable: { Races: [{ Results: [{ Driver: { givenName: "Charles", familyName: "Leclerc" }, Constructor: { name: "Ferrari" }, laps: "78" }, { Driver: { givenName: "Oscar", familyName: "Piastri" }, Constructor: { name: "McLaren" } }] }] } } }],
      ["/2024.json", { MRData: { RaceTable: { Races: [{ round: "8", raceName: "Monaco Grand Prix", date: "2024-05-26" }] } } }],
    ],
  };
  const out = await ask("Who won the 2024 Monaco Grand Prix?", f);
  assert.equal(out.winner, "Charles Leclerc");
  assert.match(out.answer, /Ferrari, 78 laps/);
  assert.equal((await ask("Did Piastri win the 2024 Monaco GP?", f)).happened, false);
  assert.equal((await ask("Who won the 2024 Qatar Grand Prix?", f)).happened, null);
});

test("elections and referendums, including a disputed one", async () => {
  const us: Fake = {
    pages: {
      "2024 United States presidential election": [
        "{{Infobox election\n| type = presidential\n| election_date = November 5, 2024\n| nominee1 = '''[[Donald Trump]]'''\n| party1 = Republican Party\n| electoral_vote1 = '''312'''\n| nominee2 = [[Kamala Harris]]\n| party2 = Democratic Party\n| electoral_vote2 = 226\n| after_election = [[Donald Trump]]\n}}",
      ],
    },
  };
  const out = await ask("Who won the 2024 US presidential election?", us);
  assert.equal(out.winner, "Donald Trump");
  assert.match(out.answer, /312 electoral votes/);
  assert.equal((await ask("Did Kamala Harris win the 2024 US presidential election?", us)).happened, false);
  const vote: Fake = {
    pages: {
      "2016 United Kingdom European Union membership referendum": [
        "{{Infobox referendum\n| date = 23 June 2016\n| yes_text = Leave\n| no_text = Remain\n| yes = 17410742\n| no = 16141241\n}}",
      ],
    },
  };
  assert.equal((await ask("Did the UK vote to leave the EU in the 2016 Brexit referendum?", vote)).happened, true);
  assert.equal((await ask("Did the UK vote to remain in the 2016 Brexit referendum?", vote)).happened, false);
  const disputed = await ask("Who won the 2024 Venezuelan presidential election?", {
    search: ["2024 Venezuelan presidential election"],
    pages: { "2024 Venezuelan presidential election": ["{{Infobox election\n| after_election = [[A]]\n}}", "The results were widely disputed by observers."] },
  });
  assert.equal(disputed.happened, null);
  assert.match(disputed.reason, /disputed/);
});

test("central bank decisions from the rate series", async () => {
  const rows = [
    ["2024-08-30", 5.25, 5.5],
    ["2024-09-18", 5.25, 5.5],
    ["2024-09-19", 4.75, 5],
    ["2024-10-22", 4.75, 5],
  ].map(([effectiveDate, targetRateFrom, targetRateTo]) => ({ effectiveDate, targetRateFrom, targetRateTo }));
  const f: Fake = { urls: [["newyorkfed.org", { refRates: rows }]] };
  const out = await ask("Did the Federal Reserve cut rates by 50 basis points in September 2024?", f);
  assert.equal(out.happened, true);
  assert.match(out.answer, /4\.75–5\.00%.*18 September 2024/);
  assert.equal((await ask("Did the Fed hold rates in September 2024?", f)).happened, false);
  assert.equal((await ask("Did the Fed raise rates in September 2024?", f)).happened, false);
  assert.equal((await ask("Did the Fed cut rates in January 2027?", f)).happened, null);
});

test("crypto price levels from daily candles", async () => {
  const bar = { timestamp: String(Date.parse("2024-12-05T00:00:00Z") / 1000), high: "103647", low: "92092", close: "97057" };
  const f: Fake = { urls: [["bitstamp.net", { data: { ohlc: [bar] } }]] };
  assert.equal((await ask("Did Bitcoin close above $100,000 on 5 December 2024?", f)).happened, false);
  assert.equal((await ask("Did Bitcoin reach $100k on 5 December 2024?", f)).happened, true);
  assert.equal((await ask("What was the price of Bitcoin on 5 December 2024?", f)).winner, "$97,057");
});

test("Nobel Prize and a ceremony award", async () => {
  const lit = await ask("Who won the 2024 Nobel Prize in Literature?", {
    urls: [["nobelprize.org", { nobelPrizes: [{ dateAwarded: "2024-10-10", laureates: [{ knownName: { en: "Han Kang" } }] }] }]],
  });
  assert.equal(lit.winner, "Han Kang");
  const oscar: Fake = {
    pages: {
      "96th Academy Awards": [
        "{{Infobox film awards\n| date = March 10, 2024\n}}\n! {{Award category|#F9EFAA|[[Academy Award for Best Picture|Best Picture]]}}\n* '''''[[Oppenheimer (film)|Oppenheimer]]''' – producers'''\n** ''[[Barbie (film)|Barbie]]'' – producers\n|-",
      ],
    },
  };
  assert.equal((await ask("Which film won Best Picture at the 2024 Oscars?", oscar)).winner, "Oppenheimer");
  assert.equal((await ask("Did Barbie win Best Picture at the 2024 Oscars?", oscar)).happened, false);
});

test("launches and software releases", async () => {
  const f: Fake = {
    urls: [
      ["thespacedevs", { results: [{ name: "Starship | Integrated Flight Test 5", net: "2024-10-13T12:25:00Z", status: { abbrev: "Success", name: "Launch Successful" } }] }],
      ["endoflife.date/api/python.json", [{ cycle: "3.13", releaseDate: "2024-10-07", latest: "3.13.1" }]],
    ],
  };
  assert.equal((await ask("Did SpaceX's Starship Flight 5 launch successfully in October 2024?", f)).happened, true);
  assert.equal((await ask("Was Python 3.13 released by 31 October 2024?", f)).happened, true);
  assert.equal((await ask("Was Python 3.13 released before 1 October 2024?", f)).happened, false);
  assert.equal((await ask("Was Python 3.99 released by 31 October 2024?", f)).happened, null);
});

test("other events need a plain dated sentence about the one asked about", async () => {
  const f = (text: string): Fake => ({ search: ["Acquisition of Widgetco by Acme"], pages: { "Acquisition of Widgetco by Acme": ["", text] } });
  const q = "Did Acme complete its acquisition of Widgetco in 2023?";
  const done = await ask(q, f("Acme completed the acquisition of Widgetco on October 13, 2023."));
  assert.equal(done.happened, true);
  assert.match(done.answer, /"Acme completed the acquisition of Widgetco on October 13, 2023\."/);
  assert.equal((await ask(q, f("Acme abandoned its proposed acquisition of Widgetco in December 2023."))).happened, false);
  assert.equal((await ask(q, f("Acme said it would complete the acquisition of Widgetco in 2023."))).happened, null);
  assert.equal((await ask(q, f("Acme completed the acquisition of Widgetco."))).happened, null);
});

test("a named one-off contest must have its whole title in the question", async () => {
  const f: Fake = { search: ["2024 Kentucky Derby"], pages: { "2024 Kentucky Derby": ["{{Infobox horse race\n| date = 4 May 2024\n| winning horse = [[Mystik Dan]]\n}}"] } };
  assert.equal((await ask("Who won the 2024 Kentucky Derby?", f)).winner, "Mystik Dan");
  assert.equal((await ask("Who won the 2024 Epsom Derby?", f)).happened, null);
});

test("/resolve adds winner and answer; a source failure stays a 200; predictions never use these routes", async () => {
  const sources: Sources = {
    closes: async () => ({ url: "", bars: [] }),
    kev: async () => ({ url: "", released: TODAY, added: new Map(), vendor: new Map() }),
    page: async () => ({ url: "", published: null, text: "" }),
    web: fake(worldCup),
  };
  const app = createApp(sources, undefined, () => new Date("2026-12-23T02:00:00Z"));
  const call = async (s: Sources, path: string, q: Record<string, string>) => (await createApp(s, undefined, () => new Date("2026-12-23T02:00:00Z"))({ method: "GET", path, query: new URLSearchParams(q) }));
  const good = (await call(sources, "/resolve", { event: "Who won the 2022 FIFA World Cup final?" })).body as any;
  assert.equal(good.outcome, "yes");
  assert.equal(good.resolved_yes, true);
  assert.equal(good.winner, "Argentina");
  assert.equal(good.resolved_at, "2022-12-18");
  assert.match(good.answer, /Argentina won/);
  const down = await call({ ...sources, web: async () => { throw new HttpError(503, "en.wikipedia.org"); } }, "/resolve", { event: "Who won the 2022 FIFA World Cup final?" });
  assert.equal(down.status, 200);
  assert.match((down.body as any).reason, /503/);
  assert.ok(!("resolved_yes" in (down.body as any)));
  const scored = (await app({ method: "GET", path: "/score", query: new URLSearchParams({ statement: "Argentina won the 2022 FIFA World Cup final by 2022-12-19", probability: "0.9" }) })).body as any;
  assert.equal(scored.verdict, "unresolved");
});

/** A fake article: title -> [infobox, plain text], found by search. */
const article = (title: string, text: string, box = ""): Fake => ({ search: [title], pages: { [title]: [box, text] } });

test("a narrow route with nothing to read hands on to the general one", async () => {
  const f: Fake = {
    ...article("Starship flight test 5", "Starship flight test 5 was the fifth flight test of a SpaceX Starship, and the first catch of a returning Super Heavy booster.", "{{Infobox spaceflight\n| launch_date = {{launch date and time|2024|10|13|12|25}}\n}}"),
    urls: [["thespacedevs", { results: [] }]],
  };
  const out = await ask("Did SpaceX's Starship fifth flight test successfully catch the Super Heavy booster?", f);
  assert.equal(out.route, "event");
  assert.equal(out.happened, true);
});

test("questions without a written date are searched, and dated by the article's summary box", async () => {
  const bridge = article("Harbour Bridge collapse", "The main span of the Harbour Bridge collapsed after a ship struck a pier.", "{{Infobox event\n| date = {{start date|2024|3|26}}\n}}");
  const out = await ask("Did the Harbour Bridge collapse after being struck by a ship?", bridge);
  assert.equal(out.happened, true);
  assert.equal(out.date, "2024-03-26");
  assert.equal((await ask("Did the Harbour Bridge collapse in 2022?", bridge)).happened, null);
});

test("survival is answered from the deaths the article states", async () => {
  const f = article("Coral Air Flight 77", "All 90 people aboard died in the crash of Coral Air Flight 77 on 3 May 2024.");
  assert.equal((await ask("Did the passengers on Coral Air Flight 77 survive the crash?", f)).happened, false);
});

test("a statement about a neighbouring thing is not the answer", async () => {
  const moon = article("Selene programme", "The second lander, Selene-3, successfully landed on the Moon on 23 August 2023.");
  assert.equal((await ask("Did the Selene-2 lander land successfully on the Moon?", moon)).happened, null);
  assert.equal((await ask("Did the Selene-3 lander land successfully on the Moon?", moon)).happened, true);
  const mars = article("Orion II", "The crew of Orion II broke a record set when a rover landed on Mars in 2021.");
  assert.equal((await ask("Will the Orion III crew land on the Moon by 2028?", mars)).happened, null);
  const nancy = article("Nancy Quill", "Quill died in Kent on 20 August 2026.");
  assert.equal((await ask("Did Henry Quill die before 2027?", nancy)).happened, null);
  const court = article("Island asylum plan", "The court ruled in favour of the government on 1 June 2026.");
  assert.equal((await ask("Did the Supreme Court rule the Island asylum plan unlawful?", court)).happened, null);
  const run = article("Kit Rono", "In April 2023, Rono set the course record at the London Marathon.");
  assert.equal((await ask("Did Kit Rono set a marathon world record in Chicago in 2023?", run)).happened, null);
});

test("a law is read from the sentence, or from the Royal Assent field", async () => {
  const box = "{{Infobox UK legislation\n| short_title = Water Safety Act 2023\n| royal_assent = 26 October 2023\n}}";
  const said = await ask("Did the UK Parliament pass the Water Safety Act in 2023?", article("Water Safety Act 2023", "The Water Safety Act 2023 is an act of the Parliament. It was passed on 26 October 2023.", box));
  assert.equal(said.happened, true);
  assert.match(said.answer, /"It was passed on 26 October 2023\."/);
  const field = await ask("Did the UK Parliament pass the Water Safety Act in 2023?", article("Water Safety Act 2023", "The Water Safety Act 2023 is an act of the Parliament about water.", box));
  assert.equal(field.happened, true);
  assert.equal(field.date, "2023-10-26");
});

test("joining and leaving: the right member, the right body, and never without a date", async () => {
  const nato = article("Norland–NATO relations", "Norland has been a member of NATO since 4 April 2023.");
  const joined = await ask("Did Norland join NATO in 2023?", nato);
  assert.equal(joined.happened, true);
  assert.equal(joined.date, "2023-04-04");
  assert.equal((await ask("Did Norland join NATO in 2022?", nato)).happened, null);
  assert.equal((await ask("Did Norland join NATO?", article("Norland–NATO relations", "Norland joined NATO's Partnership for Peace in 1994."))).happened, null);
  assert.equal((await ask("Did Norland join the European Union?", article("Norland and the European Union", "Norland became an associate member of the European Union in 1963."))).happened, null);
  assert.equal((await ask("Did Sudland join NATO?", article("Sudland–NATO relations", "Norland joined NATO in 2023, and Sudland took note."))).happened, null);
  assert.equal((await ask("Did Norland join NATO?", article("Norland–NATO relations", "Norland joined NATO."))).happened, null);
  assert.equal((await ask("Will Norland join the European Union before 2030?", article("Norland and the European Union", "Norland joined the European Union Customs Union in 1995."))).happened, null);
  const left = article("Qland and OPEC", "Qland left OPEC on 1 January 2019.");
  assert.equal((await ask("Did Qland leave OPEC in January 2019?", left)).happened, true);
});

test("companies that fail or are wound up", async () => {
  const bank = article("Collapse of Harbor Bank", "On March 10, 2023, Harbor Bank failed after a bank run.");
  assert.equal((await ask("Did Harbor Bank fail in March 2023?", bank)).happened, true);
  const firm = article("Collapse of Stonegrand Group", "On 29 January 2024, the Hong Kong High Court ordered the immediate liquidation of Stonegrand Group.");
  assert.equal((await ask("Did Stonegrand get ordered into liquidation by a Hong Kong court in January 2024?", firm)).happened, true);
});

test("a rule blocked before its date did not take effect, unless the article also says it did", async () => {
  const q = "Did the FTC ban on noncompete agreements take effect in September 2024?";
  const blocked = article("Federal Trade Commission", "On August 20, 2024, a federal court set aside the FTC's ban on non-compete agreements.");
  assert.equal((await ask(q, blocked)).happened, false);
  const both = article("Federal Trade Commission", "The FTC ban on non-compete agreements took effect in June 2024. On August 20, 2024, a federal court set aside the FTC's ban on non-compete agreements.");
  assert.equal((await ask(q, both)).happened, null);
});

test("a referendum named by its place", async () => {
  const out = await ask("Did Scotland vote for independence in the 2014 referendum?", article("2014 Scottish independence referendum", "", "{{Infobox referendum\n| date = 18 September 2014\n| yes = 1,617,989\n| no = 2,001,926\n}}"));
  assert.equal(out.happened, false);
  assert.equal(out.date, "2014-09-18");
});

test("predictions and passing mentions of an exit are not the exit", async () => {
  const q = "Did Qland leave the eurozone in 2015?";
  for (const text of [
    "In February 2015 a former banker said it was just a matter of time before Qland withdrew from the eurozone.",
    "In 2015 an exit was thought inevitable if Qland left the eurozone.",
  ]) assert.equal((await ask(q, article("Qland withdrawal from the eurozone", text))).happened, null, text);
});
