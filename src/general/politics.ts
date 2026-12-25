/** Elections and referendums, read from the result fields of the Wikipedia article on that vote. */
import { answerFrom, missed, resultSentence, unsettled, type Found } from "./found.ts";
import { subjectOf, type Question } from "./question.ts";
import { datesIn } from "../dates.ts";
import { fold, longDay, sameName, sentences, words } from "./text.ts";
import type { Get } from "./web.ts";
import { fields, first, infobox, page, plain, search, templateAt, type Page } from "./wiki.ts";

/** Country as written -> the words an article title may use for it. */
const PLACES: Record<string, string[]> = {
  "united states": ["united states"], us: ["united states"], usa: ["united states"], american: ["united states"],
  "united kingdom": ["united kingdom"], uk: ["united kingdom"], british: ["united kingdom"], britain: ["united kingdom"],
  france: ["french"], germany: ["german"], india: ["indian"], canada: ["canadian"], australia: ["australian"],
  nigeria: ["nigerian"], kenya: ["kenyan"], ghana: ["ghanaian"], "south africa": ["south african"], mexico: ["mexican"],
  brazil: ["brazilian"], argentina: ["argentine"], chile: ["chilean"], colombia: ["colombian"], venezuela: ["venezuelan"],
  japan: ["japanese"], "south korea": ["south korean"], taiwan: ["taiwanese"], indonesia: ["indonesian"],
  philippines: ["philippine"], pakistan: ["pakistani"], bangladesh: ["bangladeshi"], turkey: ["turkish"], iran: ["iranian"],
  israel: ["israeli"], italy: ["italian"], spain: ["spanish"], portugal: ["portuguese"], poland: ["polish"],
  romania: ["romanian"], netherlands: ["dutch"], ireland: ["irish"], russia: ["russian"], ukraine: ["ukrainian"],
  "new zealand": ["new zealand"], moldova: ["moldovan"], georgia: ["georgian"], austria: ["austrian"], greece: ["greek"],
  sweden: ["swedish"], norway: ["norwegian"], denmark: ["danish"], senegal: ["senegalese"], malawi: ["malawian"],
  "sri lanka": ["sri lankan"], scotland: ["scottish"], wales: ["welsh"], catalonia: ["catalan"], quebec: ["quebec"],
  switzerland: ["swiss"], "new caledonia": ["new caledonian"], bougainville: ["bougainvillean"], "puerto rico": ["puerto rican"], uruguay: ["uruguayan"], ecuador: ["ecuadorian"], peru: ["peruvian"], bolivia: ["bolivian"],
};

/** The question's words, with each country also in the forms titles use. */
function askedWords(x: Question): Set<string> {
  // "Italy's" is Italy
  const q = fold(x.raw.replace(/['’]s\b/g, "")).replace(/\b(australians|americans|canadians|indians|germans|italians|nigerians|kenyans|chileans|brazilians)\b/g, (w) => w.slice(0, -1));
  const out = new Set(q.split(" "));
  for (const [name, forms] of Object.entries(PLACES)) {
    const all = [name, ...forms];
    if (all.some((n) => ` ${q} `.includes(` ${n} `))) for (const n of all) for (const w of n.split(" ")) out.add(w);
  }
  if (/\bbrexit\b/.test(x.q)) for (const w of ["united", "kingdom", "european", "union", "membership", "referendum"]) out.add(w);
  return out;
}

const STATES = "Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming".split(",");

/** A US state the question is about: a vote there is not the national one. */
const stateIn = (x: Question): string | undefined =>
  [...STATES].sort((a, b) => b.length - a.length).find((s) => new RegExp(`\\b${s}\\b`).test(x.raw.replace(/Washington,? D\.?C\.?/g, "")));

const KINDS = ["presidential", "senate", "gubernatorial", "mayoral", "primary", "primaries", "leadership", "by", "runoff", "regional", "local", "municipal", "european"];
const GENERIC = new Set(["election", "elections", "referendum", "general", "parliamentary", "legislative", "federal", "states", "the", "of", "in", "and", "on", "for", "a", "to", "national", "snap", "state", "house", "representatives", "constitutional", "membership", "city", "united"]);

/** `loose` lets a title carry words the question did not use, once something else ties it to the question. */
export function voteTitleFits(title: string, x: Question, year: number, loose = false): boolean {
  const t = words(title);
  if (!t.includes(String(year)) || !/election|referendum/.test(title.toLowerCase())) return false;
  const asked = askedWords(x);
  const askedKind = (k: string) =>
    asked.has(k) || (k === "presidential" && /\bpresiden/.test(x.q)) || (k === "gubernatorial" && /\bgovernor/.test(x.q)) || (k === "mayoral" && /\bmayor/.test(x.q)) || (k === "senate" && /\bsenat/.test(x.q));
  const state = stateIn(x);
  if (state && !new RegExp(`\\b${state}\\b`).test(title)) return false;
  for (const k of KINDS) if (t.includes(k) && !askedKind(k)) return false;
  // a presidential question is never answered from a parliamentary vote held the same year, or the reverse
  if (/\bpresiden/.test(x.q) && /legislative|parliamentary|senate/.test(title.toLowerCase())) return false;
  if (/\b(legislative|parliament\w*)\b/.test(x.q) && t.includes("presidential")) return false;
  if (loose) return true;
  // every other word of the title must come from the question, or it is a different vote
  return t.every((w) => w === String(year) || GENERIC.has(w) || KINDS.includes(w) || asked.has(w)) && t.some((w) => asked.has(w) && !GENERIC.has(w) && w !== String(year));
}

async function findVote(x: Question, get: Get, year: number): Promise<Page | null> {
  const referendum = /\b(referendum|brexit)\b/.test(x.q);
  const kind = referendum ? "referendum" : "election";
  const hint = x.raw
    .replace(/[?]/g, "")
    .replace(/^(who|what|which|did|was|has)\b/i, "")
    .replace(/\b(won|win|the|pass(ed)?|approved?|rejected?|succeed(ed)?|fail(ed)?|(19|20)\d\d|referendum|election)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const places = Object.entries(PLACES).find(([n]) => ` ${x.q} `.includes(` ${n} `))?.[1][0];
  const guesses: string[] = [];
  const state = stateIn(x);
  if (state && /\bpresiden/.test(x.q)) guesses.push(`${year} United States presidential election in ${state}`);
  if (places && !referendum) {
    const country = places === "united states" ? "United States" : places === "united kingdom" ? "United Kingdom" : places.replace(/\b\w/g, (c) => c.toUpperCase());
    if (/\bpresiden/.test(x.q)) guesses.push(`${year} ${country} presidential election`);
    else if (!/\b(senate|governor|mayor|primary)\b/.test(x.q)) guesses.push(`${year} ${country} general election`, `${year} ${country} federal election`, `${year} ${country} parliamentary election`, `${year} ${country} legislative election`);
  }
  if (/\bbrexit\b/.test(x.q)) guesses.push("2016 United Kingdom European Union membership referendum");
  for (const title of guesses) {
    const p = await page(get, title);
    if (p && voteTitleFits(p.title, x, year) && infobox(p.wikitext)) return p;
  }
  for (const query of [`${year} ${hint} ${kind}`, `${hint} ${kind} ${year}`]) {
    const title = (await search(get, query, 8)).find((t) => voteTitleFits(t, x, year));
    if (title) return page(get, title);
  }

  const hits = (await search(get, `${year} ${hint} ${kind}`, 8)).filter((t) => voteTitleFits(t, x, year, true));
  if (referendum) {
    // "the 2023 Voice referendum": the country and every distinctive word of the question are in the title
    const asked = askedWords(x);
    const places = new Set(Object.entries(PLACES).flatMap(([n, forms]) => [n, ...forms]).flatMap((n) => n.split(" ")));
    const distinct = x.q.split(" ").filter((w) => w.length > 3 && !GENERIC.has(w) && !places.has(w.replace(/s$/, "")) && !places.has(w) && !/^(did|does|was|pass\w*|approv\w*|reject\w*|vote\w*|fail\w*|won|win|held|result|outcome|australians?|americans?|people|voters?|\d+)$/.test(w));
    const title = distinct.length ? hits.find((t) => distinct.every((w) => words(t).includes(w)) && words(t).some((w) => asked.has(w) && !GENERIC.has(w) && w !== String(year))) : undefined;
    return title ? page(get, title) : null;
  }
  // no country given: accept the one vote of that year and kind in which the named candidate stood
  const named = subjectOf(x)?.subject;
  if (!named || !/\bpresiden/.test(x.q)) return null;
  const matches: Page[] = [];
  for (const title of hits.filter((t) => /presidential election$/.test(t)).slice(0, 3)) {
    const p = await page(get, title);
    const box = p && infobox(p.wikitext);
    if (box && sides(box.f).some((s) => s.name && sameName(s.name, named))) matches.push(p);
  }
  return matches.length === 1 ? matches[0]! : null;
}

type Side = { name: string; party: string; figure: string; seats: number | null };

function sides(f: Record<string, string>): Side[] {
  const out: Side[] = [];
  for (let i = 1; i <= 9; i++) {
    const name = first(f[`nominee${i}`] ?? f[`candidate${i}`] ?? f[`leader${i}`]);
    const party = first(f[`party${i}`] ?? f[`alliance${i}`]);
    if (!name && !party) continue;
    const electoral = first(f[`electoral_vote${i}`]);
    const votes = first(f[`popular_vote${i}`]);
    const share = first(f[`percentage${i}`]);
    const seats = first(f[`seats${i}`]);
    out.push({
      name,
      party,
      seats: /^\d/.test(seats) ? Number(/^\d+/.exec(seats.replace(/,/g, ""))![0]) : null,
      figure: [electoral && `${electoral} electoral votes`, seats && `${seats} seats`, votes && `${votes} votes`, share && (share.includes("%") ? share : `${share}%`)]
        .filter(Boolean)
        .join(", "),
    });
  }
  return out;
}

function electionResult(x: Question, p: Page, today: string): Found {
  let box = infobox(p.wikitext);
  const here = [{ url: p.url, date: "", detail: p.title }];
  // a combined "general election" article carries the presidential result in a box of its own
  if (box && /\bpresiden/.test(x.q) && !box.f.after_election) {
    for (const m of p.wikitext.matchAll(/\{\{\s*infobox election/gi)) {
      const body = templateAt(p.wikitext, m.index);
      const f = body ? fields(body) : null;
      if (f?.after_election && /presidential/i.test(`${f.type} ${f.election_name}`)) {
        box = { kind: box.kind, f: { ...f, election_date: f.election_date ?? box.f.election_date ?? "" } };
        break;
      }
    }
  }
  if (!box) return unsettled(`${p.title} has no result table`, here);
  // where the article itself says the result is disputed, sources conflict
  const dispute = sentences(p.text.slice(0, 5000)).find((s) => /\b(disputed (results?|election|outcome)|results? (was|were|is|are|remains?) (widely |hotly )?(disputed|contested|rejected)|not recogni[sz]ed?[^.]{0,40}(results?|victory)|election was annulled|results? (were|was) annulled)\b/i.test(s));
  if (dispute) return unsettled(`the result is disputed: "${dispute}"`, [{ url: p.url, date: "", detail: `"${dispute}"` }]);
  const date = datesIn(plain(box.f.election_date ?? box.f.date)).at(-1)?.day ?? null;
  if (date && date > today) return unsettled(`the vote is on ${longDay(date)}, which has not passed`, here);
  let winner = first(box.f.after_election ?? box.f.elected_president ?? box.f.elected_members);
  if (!winner || /^(tbd|tba|to be|vacant|none)/i.test(winner)) return unsettled(`${p.title} does not yet record who was elected`, here);
  const all = sides(box.f);
  let mine = all.find((s) => s.name && sameName(s.name, winner));
  // a parliament is won by seats; the person who later takes office may belong to a smaller party
  const chamber = !/presidential|gubernatorial|mayoral/i.test(p.title) && /parliamentary|legislative/i.test(plain(box.f.type) || p.title.replace(/general|federal/i, "legislative"));
  const top = [...all].sort((a, b) => (b.seats ?? -1) - (a.seats ?? -1))[0];
  let led = "";
  if (chamber) {
    if (!top?.seats) {
      if (!mine) return unsettled(`${p.title} gives no seat totals to say who won`, here);
    } else if (!mine || (mine.seats ?? 0) < top.seats) {
      led = `${winner} took office`;
      winner = top.party || top.name;
      mine = top;
    }
  }
  const party = mine?.party || first(box.f.after_party);
  // the popular vote can go the other way from the office
  if (/\bpopular vote\b/.test(x.q)) {
    const votes = (s: Side) => Number(/([\d,]+) votes/.exec(s.figure.replace(/electoral votes/g, ""))?.[1]?.replace(/,/g, "") ?? 0);
    const most = [...all].sort((a, b) => votes(b) - votes(a))[0];
    if (!most || !votes(most) || !most.name) return unsettled(`${p.title} gives no popular vote to compare`, here);
    const said = `${most.name} won the popular vote in the ${p.title} with ${votes(most).toLocaleString("en-US")} votes`;
    return answerFrom(x, { event: `the popular vote in the ${p.title}`, winner: most.name, others: all.filter((s) => s !== most).map((s) => s.name), date, url: p.url, sentence: said }, today);
  }
  const bar = /\b(at least|more than|over|fewer than|less than|under|at most|exactly)\s+(\d{1,3})\s+(?:or more\s+)?electoral (?:college )?votes\b/i.exec(x.raw);
  if (bar && !x.open) {
    // the claim is about one candidate's count: judged only when exactly one of them is named
    const about = all.filter((s) => s.name && words(x.ask ?? x.raw).includes(words(s.name).at(-1)!));
    const count = Number(/^(\d+) electoral votes/.exec(about[0]?.figure ?? "")?.[1] ?? NaN);
    if (about.length === 1 && Number.isFinite(count)) {
      const level = Number(bar[2]);
      const w = bar[1]!.toLowerCase();
      const met = w === "at least" ? count >= level : w === "at most" ? count <= level : w === "exactly" ? count === level : /fewer|less|under/.test(w) ? count < level : count > level;
      const happened = x.negated ? !met : met;
      const said = `${about[0]!.name} won ${count} electoral votes in the ${p.title}`;
      return { happened, winner, answer: `${happened ? "Yes" : "No"}. ${said}; ${winner} won the election.`, reason: said, date: date ?? undefined, evidence: [{ url: p.url, date: date ?? "", detail: said }], confidence: 0.9 };
    }
  }
  const rival = all.find((s) => s !== mine && s.name);
  const figure = [led ? `most seats${led ? `; ${led}` : ""}` : party, mine?.figure, rival && `against ${rival.name}${rival.figure ? ` on ${rival.figure}` : ""}`].filter(Boolean).join("; ");
  const others = all.filter((s) => s !== mine).flatMap((s) => [s.name, s.party === party ? "" : s.party]).filter(Boolean);
  const asParty = !led && /\bwhich (party|alliance)\b/.test(x.q) && party;
  return answerFrom(
    x,
    {
      event: `the ${p.title}`,
      winner: asParty ? party : winner,
      aliases: asParty ? [winner] : led ? [mine!.name].filter(Boolean) : party ? [party.replace(/ Party.*$/, ""), party] : [],
      others,
      figure: asParty ? [`${winner} elected`, mine?.figure].filter(Boolean).join("; ") : figure,
      date,
      url: p.url,
      quote: resultSentence(p, winner),
      sentence: asParty ? `${party} won the ${p.title}${date ? ` on ${longDay(date)}` : ""} (${[`${winner} elected`, mine?.figure].filter(Boolean).join("; ")})` : undefined,
    },
    today,
  );
}

function referendumResult(x: Question, p: Page, today: string): Found {
  const box = infobox(p.wikitext);
  const here = [{ url: p.url, date: "", detail: p.title }];
  if (!box) return unsettled(`${p.title} has no result table`, here);
  const date = datesIn(plain(box.f.date)).at(-1)?.day ?? null;
  if (date && date > today) return unsettled(`the referendum is on ${longDay(date)}, which has not passed`, here);
  const count = (v: string | undefined) => Number(first(v).replace(/[,\s]/g, "").match(/^\d+/)?.[0] ?? NaN);
  const yes = count(box.f.yes);
  const no = count(box.f.no);
  if (!Number.isFinite(yes) || !Number.isFinite(no) || yes === no) return unsettled(`${p.title} records no vote count`, here);
  const yesText = first(box.f.yes_text) || "Yes";
  const noText = first(box.f.no_text) || "No";
  const passed = yes > no;
  const outcome = plain(box.f.outcome).replace(/\.+$/, "");
  // turnout floors and double majorities can sink a proposal that had more votes for it
  if (passed && /\b(rejected|not (passed|approved|adopted)|failed|invalid|quorum)\b/i.test(outcome)) return unsettled(`more voted yes, but the article records: ${outcome}`, here);
  const winner = passed ? yesText : noText;
  const side = `The "${winner}" side`;
  const share = ((Math.max(yes, no) / (yes + no)) * 100).toFixed(1);
  const said = `${side} won the ${p.title}${date ? ` on ${longDay(date)}` : ""} with ${share}% (${yesText} ${yes.toLocaleString("en-US")}, ${noText} ${no.toLocaleString("en-US")})${outcome ? `; ${outcome}` : ""}`;
  const evidence = [{ url: p.url, date: date ?? "", detail: said }];
  const done = (happened: boolean): Found => ({ happened, winner, answer: `${x.open ? "" : happened ? "Yes. " : "No. "}${said}.`, reason: said, date: date ?? undefined, evidence, confidence: 0.9 });
  if (x.open) return done(true);
  const q = ` ${x.q} `;
  const has = (label: string) => !/^(yes|no)$/i.test(label) && q.includes(` ${fold(label)} `);
  let claim: boolean | null = null;
  if (has(yesText) !== has(noText)) claim = has(yesText) === passed;
  else if (/\b(reject\w*|defeat\w*|fail\w*|vote\w* (no|against|down))\b/.test(x.q)) claim = !passed;
  else if (/\b(pass\w*|approv\w*|adopt\w*|succeed\w*|accept\w*|back\w*|support\w*|vote\w* (yes|for|in favou?r))\b/.test(x.q)) claim = passed;
  if (claim === null) return { ...unsettled(`could not tell which side the question means. ${said}`, evidence), winner };
  return done(x.negated && !/\bfail/.test(x.q) ? !claim : claim);
}

export async function vote(x: Question, get: Get, today: string): Promise<Found | null> {
  const isVote = /\b(election|referendum|brexit|presidential|mayoral|gubernatorial)\b|\b(elected|re elected|vote to|voted to|win the presidency|become (the )?(next )?(president|prime minister|chancellor|mayor|governor))\b/.test(x.q);
  if (!isVote || /\b(pope|hall of fame|board|captain|withdr\w+|drop\w* out|debate|nominat\w+|indict\w+)\b/.test(x.q)) return null;
  if (/\b(turnout|how many (seats|votes)|popular vote)\b/.test(x.q) && !/\bwho|won|win\b/.test(x.q)) return unsettled("only the winner and the headline figures of a vote are read");
  const year = x.year ?? (/\bbrexit\b/.test(x.q) ? 2016 : null);
  if (!year) return unsettled("say which year's vote is meant");
  if (stateIn(x) === "Georgia" && !/\b(us|united states|state)\b/.test(x.q)) return unsettled("say whether the country Georgia or the US state is meant");
  const p = await findVote(x, get, year);
  if (!p) return missed(`no article on that ${year} vote was found`);
  return /referendum/i.test(p.title) ? referendumResult(x, p, today) : electionResult(x, p, today);
}
