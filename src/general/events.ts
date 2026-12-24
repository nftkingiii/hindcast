/**
 * The fallback for any other dated event: find the article about it and quote the sentence that says it
 * happened. Only a plain, completed, dated statement counts; anything hedged is left unresolved.
 */
import { datesIn } from "../dates.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { keywords } from "./sport.ts";
import { longDay, MONTHS, sentences, words } from "./text.ts";
import { HttpError, type Get } from "./web.ts";
import { infobox, page, plain, search, type Page } from "./wiki.ts";

type Claim = {
  /** how the question asks it */
  asks: RegExp;
  /** how an article says it was done */
  done: RegExp;
  /** how an article says the opposite was done */
  undone?: RegExp;
  /** the one asked about must be the one doing or suffering it, right beside the verb */
  close?: boolean;
  /** it happens to a person, so an article about somebody else of the same surname will not do */
  person?: boolean;
  /** "everyone on board survived" speaks of the whole event without naming it */
  whole?: boolean;
  /** who did it must stand before the verb, and what it was done to after it: joining is not being joined */
  ordered?: boolean;
  /** it can be settled before the period asked about: a rule set aside in August never took effect in September */
  earlier?: boolean;
  /** the statement may sit deep in an article about something larger, where it names the thing and dates itself */
  deep?: boolean;
  /** it happens on the day of the launch, so a launch date dates it */
  atLaunch?: boolean;
  /** the one asked about must be the grammatical subject: "Sunak resigned from Johnson's cabinet" is not Johnson resigning */
  subject?: boolean;
  /** an infobox field that records it, with the date it happened */
  field?: string;
};

const CLAIMS: Claim[] = [
  {
    asks: /\b(take[sn]? effect|took effect|c[ao]mes? into (force|effect)|enter(ed|s)? into force|go(es|ne)? into effect|went into effect)\b/i,
    done: /\b(took effect|came into (force|effect)|entered into force|went into effect|(has been|is|was) in force since)\b/i,
    undone: /\b(set aside|overturned|struck down|vacated|blocked|enjoined|never took effect)\b(?! (the )?enforcement)/i,
    earlier: true,
    deep: true,
  },
  {
    asks: /\b(block(ed)?|set aside|vacated?|enjoin\w*)\b/i,
    done: /\b(set aside|vacated|blocked|enjoined|struck down|overturned|halted)\b/i,
    deep: true,
  },
  {
    asks: /\b(liquidat\w*|wound up|wind(ing)?[- ]up)\b/i,
    done: /\b((was|were) (wound up|liquidated)|(went|placed|put|ordered) into (compulsory )?liquidation|entered (into )?liquidation|ordered (the )?(company |firm )?(to be )?(liquidated|wound up|liquidation|winding[- ]up)|ordered [^.]{0,60}\b(liquidation|winding[- ]up))\b/i,
  },
  {
    asks: /\b(join\w*|accede[sd]?|becomes? (a )?member|admitted)\b/i,
    done: /\b(joined|acceded to|became (a |an |the )?((?!associate|observer|partner|candidate)[\w-]+ )?(full )?member|has been a (full )?member|was admitted)\b/i,
    ordered: true,
  },
  {
    asks: /\b(leave[sd]?|left|leaving|exit(ed|s)?)\b/i,
    done: /\b((officially |formally )?(left|withdrew from|exited)|ceased to be a member)\b/i,
    ordered: true,
  },
  {
    asks: /\b(fail(ed|s)?(?! to\b)|go(es)? (under|bust|bankrupt)|went (under|bust|bankrupt))\b/i,
    done: /\bfailed\b(?! to\b)|\bcollapsed\b|\bwent (bankrupt|bust|under)\b|\bceased (trading|operations)\b/i,
    close: true,
    ordered: true,
  },
  {
    asks: /\b(free[ds]?|re-?float\w*)\b/i,
    done: /\b(was|were) (finally |successfully |eventually )?(freed|refloated|re-floated)\b/i,
  },
  { asks: /\b(aground)\b/i, done: /\b(ran aground|became wedged|was wedged)\b/i },
  {
    asks: /\b(damag\w*|ruptur\w*)\b/i,
    done: /\b(damaged|ruptured|destroyed|rendering (it|them) inoperable)\b/i,
  },
  { asks: /\b(chang(e[ds]?|ing)|alter(ed|s)?|shorten\w*|deflect\w*)\b/i, done: /\b(changed|altered|shortened|lengthened|deflected)\b/i, deep: true },
  { asks: /\b(reach(ed|es)?|arriv\w*)\b/i, done: /\b(reached|arrived (at|in|on)|(soft[- ])?landed on|entered (lunar )?orbit)\b/i },
  { asks: /\blegali[sz]\w*/i, done: /\b(legali[sz]ed|became legal)\b/i, ordered: true },
  { asks: /\b(cancel\w*)\b/i, done: /\b(was|were) (cancell?ed|called off)\b/i },
  { asks: /\b(postpone\w*)\b/i, done: /\b(was|were) postponed\b/i },
  { asks: /\b(suspend\w*)\b/i, done: /\b(was|were) suspended\b/i },
  {
    asks: /\b(surviv\w*|perish\w*)\b/i,
    whole: true,
    done: /\b(all|everyone|every one)\b[^.]{0,60}\bsurvived\b|\bsurvived\b[^.]{0,20}\ball\b|\b(there were no|no one was|nobody was|without any) (deaths|fatalities|killed)\b|\bwere (all )?rescued alive\b/i,
    undone: /\bkill(ed|ing) (all|everyone)\b|\bdeaths? of all\b|\ball\b[^.]{0,60}\b(were killed|died|perished|lost their lives)\b|\b(were|there were) no survivors\b|\bwith no survivors\b/i,
  },
  { asks: /\b(collaps\w*)\b/i, done: /\bcollapsed\b|\bbank( \([A-Z]+\))? failed\b|\b(entered (into )?administration|ceased trading|went into liquidation)\b|\bfailure of the bank\b|\bcollapse of\b[^.]{0,80}\b(occurred|happened|took place)\b/i },
  {
    asks: /\b(catch\w*|caught)\b/i,
    atLaunch: true,
    done: /\b(was|were) (successfully )?caught\b|\bsuccessful(ly)? (\w+ )?catch\b|\bsuccessfully caught\b|\bfirst "?catch"?\b|\bcaught (the|its) \w+/i,
    undone: /\b(catch (attempt )?(was )?(aborted|called off|abandoned)|abort(ed)? the catch|failed to catch)\b/i,
  },
  {
    asks: /\b(land|lands|landed|landing|touch(ed)? down)\b/i,
    done: /\b(successfully (soft[- ])?landed|(soft[- ])?landed (successfully )?(on|at|near|in)|successful (soft[- ])?landing|touched down|successfully land(ed)? (on|at))\b/i,
    undone: /\b(crash(ed|-landed)\b|failed to (soft[- ])?land|crash[- ]landing|hard landing)/i,
  },
  { asks: /\b(dock\w*)\b/i, done: /\b(successfully )?docked (with|to|at)\b/i },
  { asks: /\b(crash\w*)\b/i, done: /\bcrashed\b/i },
  { asks: /\b(explod\w*|implod\w*|explosion)\b/i, done: /\b(exploded|imploded)\b/i },
  { asks: /\b(sink|sank|sunk)\b/i, done: /\b(sank|sunk|capsized)\b/i },
  { asks: /\b(erupt\w*)\b/i, done: /\b(erupted|began erupting)\b|\beruption\b[^.]{0,60}\b(began|occurred|started|took place)\b/i },
  { asks: /\b(landfall)\b/i, done: /\b(made|making) (its )?landfall\b/i },
  { asks: /\b(ratif\w*)\b/i, done: /\bratified\b/i, undone: /\brejected\b/i },
  { asks: /\b(go on strike|strike[sd]?\b(?! down)|walk(ed)? out)\b/i, done: /\b(went on strike|(the )?strike (began|started)|began (a |their )?strike|walked out)\b/i, undone: /\b(strike was (averted|called off|cancelled))\b/i },
  { asks: /\b(record)\b/i, done: /\b(set|broke|established) (a |the )?(new )?([\w-]+ )?record\b|\bnew world record\b/i, close: true },
  { asks: /\b(arrest\w*)\b/i, done: /\b(was|were) arrested\b/i, subject: true, close: true, person: true },
  { asks: /\b(sentenc\w*)\b/i, done: /\b(was|were) sentenced\b/i, subject: true, close: true, person: true },
  { asks: /\b(indict\w*|charged)\b/i, done: /\b(was|were) (indicted|charged)\b/i, close: true, subject: true },
  { asks: /\b(bankrupt\w*|insolven\w*|chapter 11|administration)\b/i, done: /\b(filed for (chapter \d+ )?bankruptcy|was declared bankrupt|filed for insolvency|entered administration)\b/i, subject: true },
  { asks: /\b(approv\w*|authori[sz]\w*)\b/i, done: /\b((was|were) (approved|authori[sz]ed)|approved the)\b/i, undone: /\b((was|were) rejected|rejected the)\b/i },
  { asks: /\b(ban|bans|banned)\b/i, done: /\b((was|were|been) banned|banned the)\b/i, undone: /\b(ban was (overturned|struck down|lifted))\b/i },
  {
    asks: /\b(acqui\w+|merg\w+|takeover|buy|bought|purchase\w*)\b(?:.*\b(go|went|gone) through\b)?/i,
    done: /\b(completed|closed|finali[sz]ed|concluded)\b[^.]{0,80}\b(acquisition|merger|purchase|takeover|deal|transaction)\b|\b(acquisition|merger|purchase|takeover|deal|transaction)\b[^.]{0,80}\b(was|were|being) (completed|closed|finali[sz]ed)\b|\b(officially )?(acquired|merged with|bought)\b/i,
    undone: /\b(abandon(ed|ing)?|terminat(ed|ion|ing)|called off|scrapped|dropped (its|the) (bid|offer|deal|acquisition))\b/i,
  },
  { asks: /\b(overturn\w*|overrul\w*)\b/i, done: /\b(overturned|overruled|overturning|overruling)\b/i, undone: /\bupheld\b/i },
  { asks: /\b(uph[eo]ld\w*)\b/i, done: /\bupheld\b/i, undone: /\b(struck down|overturned)\b/i },
  { asks: /\b(str(ike|uck) down)\b/i, done: /\bstruck down\b|\b(ruled|held) [^.]{0,120}\b(unlawful|unconstitutional|illegal)\b|\bheld that [^.]{0,120}\b(did|does) not (authori[sz]e|allow|permit)\b/i, undone: /\bupheld\b/i },
  { asks: /\b(convict\w*|guilty)\b/i, done: /\b(was|were) (convicted|found guilty)\b|\bjury\b[^.]{0,80}\bguilty\b|\bjury (found|convicted)\b[^.]*\bguilty\b|\bfound [^.]{0,40} guilty\b/i, undone: /\b(acquitted|found not guilty)\b/i },
  { asks: /\bacquit\w*\b/i, done: /\b(acquitted|found not guilty)\b/i, undone: /\b(was|were) (convicted|found guilty)\b/i },
  { asks: /\b(rule[sd]?|ruling|decide[sd]?)\b/i, done: /\b(court|judge|tribunal)\b[^.]{0,80}\b(ruled|held|decided)\b|\bruled (that|in favou?r|against)\b|\bruled [^.]{0,80}\b(unlawful|lawful|unconstitutional|illegal)\b/i },
  {
    asks: /\b(sign\w* into law|become law|became law|enact\w*|pass\w*|royal assent)\b/i,
    done: /\bsigned (it |the (bill|act) )?into law\b|\b(was|were) (signed into law|enacted|passed)\b|\breceived (the )?royal assent\b|\bbecame law\b|\bpassed (the )?(bill|act|legislation)\b/i,
    field: "royal_assent",
    undone: /\b(vetoed|was defeated|failed to pass)\b/i,
  },
  { asks: /\b(resign\w*|step\w* down|quit\w*)\b/i, done: /\b(resigned|stepped down|announced (his|her) resignation)\b/i, subject: true },
  { asks: /\b(appoint\w*|sworn in|become (the )?(ceo|chief|president|prime minister|chancellor|pope|governor|chair)\w*)\b/i, done: /\b(was appointed|was sworn in|assumed office|became (the )?|was elected)\b/i, subject: true },
  { asks: /\b(go(es)? public|went public|ipo|list(ed)? on)\b/i, done: /\b(went public|(began|started) trading|completed its (initial public offering|ipo)|was listed|became a (publicly[ -]traded|public) company|initial public offering (on|in))\b/i },
  { asks: /\b(withdr[ae]w\w*|drop\w* out|pull\w* out)\b/i, done: /\b(withdrew|dropped out|pulled out|(announced|ended) (his|her|the) (withdrawal|campaign|candidacy|bid))\b/i, subject: true },
  { atLaunch: true, asks: /\b(launch\w*|release[sd]?|unveil\w*)\b/i, done: /\b(was (officially )?(launched|released|unveiled)|launched on|released on)\b/i },
  { asks: /\b(open(ed)?)\b/i, done: /\b(was (officially )?opened|opened (on|to the public))\b/i },
  { asks: /\b(die[ds]?|death|dead)\b/i, done: /\b(died|was (killed|assassinated))\b/i, subject: true, close: true, person: true },
  { asks: /\b(declare[sd]?|announce[sd]? (a )?(ceasefire|cease fire)|ceasefire|agree[sd]?|sign\w*)\b/i, done: /\b(was signed|signed (the|a|an) [^.]{0,60}(agreement|treaty|accord|ceasefire|deal)|declared)\b/i },
];

/** Words that make a sentence something other than a report that the thing was done. */
const HEDGED = /\b(would|will|could|may|might|expect\w*|plan\w*|intend\w*|propos\w*|seek\w*|sought|attempt\w*|tried|if|whether|not|never|failed to|unless|pending|subject to|rumou?r\w*|speculat\w*|allegedly|hoped?|due to be|set to|inevitabl\w*|a matter of time|predict\w*|feared|likely|unlikely|possib\w*)\b/i;

/** Words an article may use for the word in the question. */
const ALSO: Record<string, string[]> = {
  ftc: ["federal", "commission"], eu: ["european"], nato: ["atlantic"],
  google: ["alphabet"], facebook: ["meta"], twitter: ["x"], moon: ["lunar"], lunar: ["moon"], mars: ["martian"],
  us: ["united", "states", "american", "federal"], uk: ["united", "kingdom", "british"],
  passengers: ["occupants", "aboard", "crew", "people", "board"], crew: ["occupants", "aboard", "astronauts", "board"],
  people: ["occupants", "passengers", "aboard"], astronauts: ["crew"], ship: ["vessel"], vessel: ["ship"],
  plane: ["aircraft", "airliner", "flight"], aircraft: ["plane", "airliner"], law: ["act", "bill"], bill: ["act", "law"],
  overturn: ["overruled", "overturned"], booster: ["vehicle"], company: ["firm"],
};
const REFERS = /\b(he|she|it|its|the company|the acquisition|the merger|the deal|the act|the bill|the law|the mission|the lander|the spacecraft|the booster|the bridge|the court|the decision|the implosion|the collapse|the strike|the aircraft|the ship|the vessel)\b/i;

/** Words that carry no claim of their own, so an article need not repeat them. */
const EMPTY = new Set(
  ("did does do was were is are has have had will would the a an of in on at to for by with from as after before and or but its his her their this that those " +
    "successfully successful actually ever officially finally really being been be it he she they any all some who what which when where how not never " +
    "complete completes completed finish finishes finished get gets got make makes made go goes went " +
    "order ordered into through found aboard everyone everybody anyone board " +
    "year month day date during over under into out off again end new first time happen happened occur occurred event " +
    "january february march april may june july august september october november december").split(" "),
);
const PEOPLE = /\b(passengers?|crew|people|occupants|members?|astronauts)\b/gi;
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];

const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "").replace(/e$/, "");
const inText = (text: Set<string>, stems: Set<string>, w: string): boolean =>
  text.has(w) ||
  // "non-compete" reads as two words
  (w.startsWith("non") && w.length > 5 && text.has("non") && text.has(w.slice(3))) || (w.length > 3 && stems.has(stem(w))) || (w.length >= 5 && [...text].some((t) => t.startsWith(w.slice(0, 5)))) || (ALSO[w]?.some((a) => text.has(a)) ?? false);

/** The words of the question that say who and what, without grammar, dates or the verb itself. */
export function keyWords(x: Question, claim: Claim | undefined): string[] {
  // "strike down" and "go on strike" are the verb, not things an article must name
  const verb = claim?.asks.exec(x.raw)?.[0];
  const rest = verb && verb.split(" ").length < 4 ? x.raw.replace(new RegExp(`\\b${verb}\\b`), " ") : x.raw;
  const people = claim?.asks.test("survive");
  return words(rest.replace(/['’]s\b/g, "")).filter((w) => !(people && /^(passengers?|crew|people|occupants|members?|astronauts)$/.test(w))).filter((w) => (w.length > 1 || /^\d$/.test(w)) && !EMPTY.has(w) && !/^(19|20)\d\d$/.test(w) && !(claim && claim.asks.test(w)) && !ORDINALS.includes(w));
}

const ordinalIn = (q: string): number | null => {
  const word = ORDINALS.findIndex((o) => new RegExp(`\\b${o}\\b`).test(q));
  const digits = /\b(\d{1,3})(st|nd|rd|th)\b(?! (january|february|march|april|may|june|july|august|september|october|november|december))/.exec(q)?.[1];
  return word >= 0 ? word + 1 : digits ? Number(digits) : null;
};

const EVENT_TITLE = /\b(collapse|implosion|disaster|crash|explosion|fire|earthquake|eruption|sinking|strike|shooting|attack|flight|mission|act|v|acquisition|merger|trial|prosecution|death|landing|assassination|referendum|agreement)\b/i;

/** How likely a title is to be the article about the thing asked. Negative infinity rules it out. */
function titleScore(title: string, x: Question, keys: string[]): number {
  const t = words(title);
  const asked = new Set([...keys, ...x.q.split(" ")]);
  const stems = new Set([...asked].map(stem));
  const years = t.filter((w) => /^(19|20)\d\d$/.test(w)).map(Number);
  if (x.year && years.length && !years.includes(x.year) && !years.includes(x.year - 1)) return -Infinity;
  // "fifth flight test" must not be answered from "flight test 4"
  const n = ordinalIn(x.q);
  const numbers = t.filter((w) => /^\d{1,3}$/.test(w)).map(Number);
  if (n !== null && numbers.length && /flight|test|mission/i.test(title) && !numbers.includes(n)) return -Infinity;
  let score = 0;
  for (const w of t) {
    if (/^(19|20)\d\d$/.test(w)) score += years.includes(x.year ?? 0) ? 1 : 0;
    else if (/^\d{1,3}$/.test(w)) score += asked.has(w) || Number(w) === n ? 1.5 : -1.5;
    else if (!EMPTY.has(w)) score += inText(asked, stems, w) ? 1 : -0.3;
  }
  return score + (EVENT_TITLE.test(title) ? 0.6 : 0);
}

/** The date an article's summary box gives for the event it is about. */
export function boxDate(box: { f: Record<string, string> } | null): { day: string; field: string } | null {
  if (!box) return null;
  const f = box.f;
  if (f.decide_date && f.decide_year) {
    const day = datesIn(`${plain(f.decide_date)} ${plain(f.decide_year)}`)[0]?.day;
    if (day) return { day, field: "decide_date" };
  }
  for (const field of ["royal_assent", "date", "launch_date", "landing_date", "crash_date", "date_signed"]) {
    // {{launch date and time|2024|10|13|...}} and its kin give numbers; other templates carry the date as words
    const raw = (f[field] ?? "").replace(/\{\{[^{}|]*(?:date|time)[^{}|]*\|(?:\s*[a-z]+\s*=\s*\w+\s*\|)*\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})[^{}]*\}\}/gi, (_, y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
    const day = datesIn(raw)[0]?.day;
    if (day) return { day, field };
  }
  return null;
}

type Article = { p: Page; lead: string[]; body: string[]; box: ReturnType<typeof infobox>; when: ReturnType<typeof boxDate>; score: number };

/** A refusal reads as nothing found; a source still failing after its retries must not quietly narrow the evidence. */
const none = <T>(value: T) => (e: unknown): T => {
  if (e instanceof HttpError && e.status < 500 && e.status !== 429) return value;
  throw e;
};

/** Candidate articles for the whole question, the one about the event itself first. */
export async function articlesFor(x: Question, get: Get, keys: string[], claim: Claim | undefined): Promise<Article[]> {
  const full = x.raw.replace(/[?"“”]/g, " ").replace(/^\s*(did|has|have|was|is|will|does|were|are|who|what|which|how)\b/i, " ");
  const terms = [...keys, ...(x.year ? [String(x.year)] : [])].join(" ");
  // the thing before the verb, without the people in it: "the Titan submersible passengers" -> "Titan submersible"
  const at = claim ? claim.asks.exec(full)?.index : undefined;
  const subject = at ? full.slice(0, at).replace(PEOPLE, " ").replace(/\b(the|a|an)\b/gi, " ").trim() : "";
  const n = ordinalIn(x.q);
  const queries = [
    terms,
    subject && `${subject} ${x.year ?? ""}`.trim(),
    keywords(x),
    n !== null && `${keys.slice(0, 4).join(" ")} ${n}`,
    claim && subject && `${subject} ${claim.asks.exec(full)?.[0] ?? ""} ${x.year ?? ""}`.trim(),
    [...full.matchAll(/\b([A-Z0-9][\w-]*)/g)].map((m) => m[1]).join(" "),
  ].filter((q): q is string => !!q);
  // three searches and four pages: more only added requests, and the source throttles them
  const found = await Promise.all([...new Set(queries)].slice(0, 3).map((q) => search(get, q, 8).catch(none([] as string[]))));
  const ranked = new Map<string, number>();
  for (const hits of found) {
    hits.forEach((title, i) => {
      const score = titleScore(title, x, keys) + (6 - i) * 0.08;
      if (score > -Infinity && !/^(list of|timeline of)\b/i.test(title)) ranked.set(title, Math.max(score, ranked.get(title) ?? -Infinity));
    });
  }
  if (!found.some((hits) => hits.length)) {
    // nothing at all may also mean the search itself is down
    await search(get, terms, 1);
  }
  // the search engine knows other names ("Women's Reservation Bill") that a title does not show
  const firsts = found.slice(0, 3).flatMap((hits) => hits.filter((t) => ranked.has(t)).slice(0, 1));
  const best = [...ranked].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const top = [...new Set([...best.slice(0, 2), ...firsts, ...best.slice(2)])].slice(0, 4).map((t) => [t, ranked.get(t)!] as const);
  const pages = await Promise.all(top.map(([title]) => page(get, title).catch(none(null))));
  return pages
    .flatMap((p, i) => {
      if (!p) return [];
      const cut = p.text.search(/\n==/);
      const box = infobox(p.wikitext);
      const when = boxDate(box);
      let score = top[i]![1];
      if (when && x.year) score += when.day.startsWith(String(x.year)) ? 1 : -1;
      if (when && x.month) score += when.day.startsWith(x.month) ? 1.5 : 0;
      return [{ p, box, when, score, lead: sentences(cut < 0 ? p.text : p.text.slice(0, cut)), body: cut < 0 ? [] : sentences(p.text.slice(cut)) }];
    })
    .sort((a, b) => b.score - a.score);
}

/** Every person, thing and condition the question names has to be in the article's title, summary or box. */
export function covers(a: { p: Page; lead: string[]; box: Article["box"] }, keys: string[]): boolean {
  const text = new Set(words(`${a.p.title} ${a.lead.join(" ")} ${a.box ? Object.values(a.box.f).map(plain).join(" ") : ""}`));
  const stems = new Set([...text].map(stem));
  // "India's Chandrayaan-3": a country is only a description beside a more particular name
  const particular = keys.filter((w) => !/^(india|indian|china|chinese|uk|british|us|american|japan|japanese|france|french|germany|german|russia|russian|parliament)$/.test(w));
  return (particular.length >= 2 ? particular : keys).every((w) => inText(text, stems, w));
}

/**
 * Does this sentence itself report that the thing was done, by or to the one asked about?
 * A name elsewhere in a long sentence is not enough: it has to stand next to the verb.
 */
export function reports(s: string, re: RegExp, holds: boolean, pageTitle: string, keys: string[], close = false, whole = false): { named: number } | null {
  const m = re.exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index);
  // "Johnson, who had resigned" reports something about someone else, in passing
  if (/\b(who|which) (had |has |have |was )?$/i.test(before)) return null;
  // hedges count up to and just after the verb; an abandoned deal is naturally a "proposed" one
  // the month of May is not the verb "may"
  const clause = s.slice(0, m.index + m[0].length + 40).replace(/\bMay(?= \d)|(?<=\b([Ii]n|[Oo]n|\d) )May\b|\bPlanned Parenthood\b/g, "");
  // "Planned Parenthood" is a name, not a plan
  if ((holds ? HEDGED : /\b(would|will|could|may|might|if|whether)\b/i).test(clause)) return null;

  const title = new Set(words(pageTitle));
  const titleStems = new Set([...title].map(stem));
  const here = new Set(words(s));
  const hereStems = new Set([...here].map(stem));
  // "Chandrayaan-3" in a sentence is not the "Chandrayaan-2" asked about
  for (const [i, k] of keys.entries()) {
    if (!/^\d+$/.test(k) || !i) continue;
    const other = [...s.matchAll(new RegExp(`\\b${keys[i - 1]}[- ](\\d+)\\b`, "gi"))].map((o) => o[1]);
    if (other.length && !other.includes(k)) return null;
  }
  const near = s.slice(Math.max(0, m.index - (close ? 60 : 160)), m.index + m[0].length + (close ? 30 : 80));
  const nearWords = new Set(words(near));
  const nearStems = new Set([...nearWords].map(stem));
  const named = keys.filter((k) => inText(here, hereStems, k)).length;
  const beside = keys.some((k) => inText(nearWords, nearStems, k));
  // an article titled with the very thing asked about may call it "he", "it" or "the company"
  const aboutSubject = keys.filter((k) => inText(title, titleStems, k)).length >= Math.min(2, keys.length);
  if (!beside && !(aboutSubject && (whole || REFERS.test(near) || /\b(was|is) (launched|released|unveiled|opened|passed)\b/i.test(near)))) return null;
  // a passing mention in an article on something broader, naming one word of the question, is not the report
  if (!aboutSubject && named < Math.min(2, keys.length)) return null;
  if (/^(officially )?(acquired|bought|merged with)$/i.test(m[0])) {
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 60);
    if (/^\s*(a |an |the )?(majority|minority|controlling|\d|stake|shares|control|remaining|some|certain)/i.test(after)) return null;
    // the thing bought, or "by" the buyer, has to follow the verb
    const rest = new Set(words(after));
    if (!keys.some((k) => inText(rest, new Set([...rest].map(stem)), k))) return null;
  }
  return { named };
}

/** The date a sentence gives, as a range. */
export function sentenceDate(s: string): { from: string; to: string } | null {
  const full = datesIn(s)[0]?.day;
  if (full) return { from: full, to: full };
  const my = new RegExp(`\\b(${MONTHS.join("|")}) ((19|20)\\d\\d)\\b`).exec(s);
  if (my) {
    const m = MONTHS.indexOf(my[1]!) + 1;
    return { from: `${my[2]}-${String(m).padStart(2, "0")}-01`, to: new Date(Date.UTC(+my[2]!, m, 0)).toISOString().slice(0, 10) };
  }
  const y = /\b(?:in|during) ((?:19|20)\d\d)\b/.exec(s)?.[1];
  return y ? { from: `${y}-01-01`, to: `${y}-12-31` } : null;
}

/** Does something dated `d` fall inside what the question asks? null when the dates only partly overlap. */
export function fits(x: Question, d: { from: string; to: string }): boolean | null {
  let want: [string, string];
  if (x.day) want = x.bound === "on" ? [x.day, x.day] : ["0000", x.bound === "before" ? new Date(Date.parse(x.day) - 86_400_000).toISOString().slice(0, 10) : x.day];
  else if (x.month) want = [`${x.month}-01`, `${x.month}-31`];
  else if (x.year) want = [x.season ? `${x.season.from}-01-01` : `${x.year}-01-01`, `${x.year}-12-31`];
  else return true;
  if (d.from >= want[0] && d.to <= want[1]) return true;
  return d.to < want[0] || d.from > want[1] ? false : null;
}

type Hit = { sentence: string; when: { from: string; to: string }; inTime: boolean; holds: boolean; tier: number; weight: number; named: number };

/** "the fifth flight test" may only be answered by an article or a sentence that is about number five. */
function sameNumber(x: Question, title: string, sentence: string): boolean {
  const n = ordinalIn(x.q);
  if (n === null) return true;
  const word = ORDINALS[n - 1] ? `|${ORDINALS[n - 1]}` : "";
  return (
    new RegExp(`\\b(${n}(st|nd|rd|th)?${word})\\b`, "i").test(title) ||
    new RegExp(`\\b(${n}(st|nd|rd|th)${word}|(flight|test|mission) ${n})\\b`, "i").test(sentence)
  );
}

const ROMAN = /^(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii)$/;

/** Words that change what was done: the statement has to carry them too. */
function sameTerms(x: Question, title: string, sentence: string, pageNames: string[]): boolean {
  const s = sentence.toLowerCase();
  const said = new Set(words(`${title} ${sentence}`));
  // a lawful ruling is not an unlawful one, and a course record is not a world record
  if (/\bunlawful|unconstitutional|illegal\b/.test(x.q) && !/unlawful|unconstitutional|illegal|struck down/.test(s)) return false;
  if (/\bworld record\b/.test(x.q) && !/world(['’]s)?( [\w-]+){0,2} record|record[^.]{0,20}\bworld\b/.test(s)) return false;
  if (/\brecord\b/.test(x.q) && !pageNames.every((n) => said.has(n))) return false;
  if (/\bsupreme court\b/.test(x.q) && /\b(rule[sd]?|ruling)\b/.test(x.q) && !/supreme court/.test(s) && !/ v\.? /.test(title)) return false;
  // landed on Mars is not landed on the Moon
  const place = /\b(moon|mars|venus|asteroid|comet)\b/.exec(x.q)?.[1];
  const there = /\b(?:on|into|at) (?:the )?(moon|mars|venus|asteroid|comet)\b/.exec(s)?.[1];
  return !place || !there || place === there;
}

/** "Chandrayaan-2" is not answered by a sentence that never says which one, in an article about them all. */
function hasNumbers(title: string, sentence: string, keys: string[]): boolean {
  const said = new Set([...words(title), ...words(sentence)]);
  return keys.filter((k) => /^\d+$/.test(k) || ROMAN.test(k)).every((k) => said.has(k));
}

/** A statement's date: its own; else, in the summary, the sentence beside it or the box's date for the event. */
function dateOf(list: string[], i: number, a: Article, x: Question, claim: Claim, keys: string[]): { from: string; to: string } | null {
  const own = sentenceDate(list[i]!);
  if (own) return own;
  const short = new RegExp(`\\b(\\d{1,2} (${MONTHS.join("|")})|(${MONTHS.join("|")}) \\d{1,2})\\b`).exec(list[i]!)?.[1];
  const year = x.year ?? (a.when ? Number(a.when.day.slice(0, 4)) : null);
  if (short && year) {
    const day = datesIn(`${short} ${year}`)[0]?.day;
    if (day) return { from: day, to: day };
  }
  // the box dates the event its article is about, not everything the article mentions
  const asked = claim.asks.exec(x.raw);
  const head = new Set(words(x.raw.slice(0, asked?.index ?? x.raw.length).replace(/['’]s\b/g, "")));
  const subject = keys.filter((k) => head.has(k));
  const titled = new Set(words(a.p.title));
  const ofIt = (subject.length ? subject : keys).some((k) => titled.has(k));
  if (a.when && ofIt && (claim.atLaunch || a.when.field !== "launch_date")) return { from: a.when.day, to: a.when.day };
  // the sentence before may date it, if it is talking about the same thing
  const prior = list[i - 1] ?? "";
  const said = new Set(words(prior));
  const refersBack = /^(both |it |they |this |the (spacecraft|lander|deal|company|companies|bank|ship|vessel|mission|aircraft)\b)/i.test(list[i]!);
  return refersBack || keys.some((k) => said.has(k)) ? sentenceDate(prior) : null;
}

function hitsIn(x: Question, a: Article, claim: Claim, keys: string[], today: string, deepOnly = false): Hit[] {
  const places = [...x.raw.matchAll(/\b(?:in|at) (?:the )?([A-Z][a-z]+)/g)].map((m) => m[1]!.toLowerCase()).filter((w) => !MONTHS.some((m) => m.toLowerCase() === w));
  const tiers: [string[], number][] = [[a.lead, 0], [a.body, 1]];
  const out: Hit[] = [];
    for (const [re, holds] of [[claim.done, true], [claim.undone, false]] as const) {
    if (!re) continue;
    for (const [list, tier] of tiers) {
      for (const [i, sentence] of list.entries()) {
        const match = reports(sentence, re, holds, a.p.title, keys, claim.close, claim.whole && tier === 0);
        if (!match || !sameNumber(x, a.p.title, sentence) || !hasNumbers(a.p.title, sentence, keys) || !sameTerms(x, a.p.title, sentence, places)) continue;
        const own = sentenceDate(sentence);
        // past the summary, the sentence has to name what is asked and date itself
        if (tier === 1 && (!own || match.named === 0)) continue;
        if (deepOnly && (tier === 0 || match.named < Math.min(2, keys.length))) continue;
        if (claim.subject && !isSubject(x, claim, sentence, re, a.p.title, keys)) continue;
        if (claim.ordered && !inOrder(x, claim, sentence, re, a.p.title, keys)) continue;
        const when = tier === 1 ? own! : dateOf(list, i, a, x, claim, keys);
        if (!when || when.from > today) continue;
        let inTime = fits(x, when);
        const period = x.month ? `${x.month}-31` : x.year ? `${x.year}-12-31` : x.day;
        if (!holds && claim.earlier && period && when.to <= period) inTime = true;
        // done in another period: only a "by <date>" question is thereby answered no
        if (inTime === null || (!inTime && !(x.day && x.bound !== "on" && when.from > x.day))) continue;
        out.push({ sentence, when, inTime, holds, tier, named: match.named, weight: match.named * 2 + (own && own.from === own.to ? 1 : 0) });
      }
    }
  }
  return out.sort((p, q) => p.tier - q.tier || q.weight - p.weight);
}

/** Words that are a rank or a date rather than somebody else doing the thing. */
const NOT_A_NAME = new Set(
  ("prime minister president chancellor king queen pope senator governor mayor secretary judge justice general sir dr mr mrs ms ceo chief executive officer chairman chair leader former then " +
    "january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday inc ltd plc llc corp").split(" "),
);

/** Is the one asked about the grammatical subject of the verb, alone or in a list of names? */
function isSubject(x: Question, claim: Claim, sentence: string, re: RegExp, title: string, keys: string[]): boolean {
  const asked = claim.asks.exec(x.raw);
  const m = re.exec(sentence);
  if (!asked || !m) return false;
  const head = new Set(words(x.raw.slice(0, asked.index).replace(/['’]s\b/g, "")));
  const subject = keys.filter((k) => head.has(k));
  if (!subject.length) return true;
  const before = sentence
    .slice(0, m.index)
    .replace(/\bU\.S\.|\bUS\b/g, "United States")
    .replace(/\bU\.K\.|\bUK\b/g, "United Kingdom")
    // somebody's cabinet is not that somebody
    .replace(/[\p{L}\p{N}.-]+['’]s?(?=\s)(?<=['’]s|s['’])/gu, " ")
    // "Truss, leader of the party, resigned"
    .replace(/,\s+(?=[a-z])(?!and\b)[^,]{0,80},/g, " ");
  const titled = new Set(words(title));
  let end = -1;
  for (const t of before.matchAll(/[\p{L}\p{N}-]+/gu)) {
    const said = new Set(words(t[0]));
    const itself = subject.some((k) => inText(said, new Set([...said].map(stem)), k));
    const refers = /^(he|she|they|it)$/i.test(t[0]) && subject.some((k) => titled.has(k));
    if (itself || refers) end = t.index + t[0].length;
  }
  if (end < 0) return false;
  // names joined to it by commas or "and" share the verb; any other name after it is doing something else
  const rest = before.slice(end).replace(/(,|\band\b|&)\s*(\p{Lu}[\p{L}\p{N}-]*\s*)+/gu, " ");
  return [...rest.matchAll(/\b\p{Lu}[\p{L}-]*/gu)].every((n) => NOT_A_NAME.has(n[0].toLowerCase()));
}

/** For joining, leaving and failing: the right one before the verb, and the right thing after it. */
function inOrder(x: Question, claim: Claim, sentence: string, re: RegExp, title: string, keys: string[]): boolean {
  const asked = claim.asks.exec(x.raw);
  const m = re.exec(sentence);
  if (!asked || !m) return false;
  const head = new Set(words(x.raw.slice(0, asked.index).replace(/['’]s\b/g, "")));
  const tail = new Set(words(x.raw.slice(asked.index + asked[0].length)));
  const subject = keys.filter((k) => head.has(k));
  const object = keys.filter((k) => tail.has(k) && !/^\d+$/.test(k));
  const there = (text: string, k: string) => {
    const said = new Set(words(text));
    return inText(said, new Set([...said].map(stem)), k);
  };
  const before = sentence.slice(0, m.index);
  // "the first summit since Sweden acceded" mentions it in passing and dates something else
  if (/\b(since|after|when|until|before)\b[^,;]{0,40}$/i.test(before)) return false;
  const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 90);
  if (subject.length && !subject.some((k) => there(before, k)) && !(/\b(it|the country|the company|the bank|the firm)\b/i.test(before) && subject.every((k) => there(title, k)))) return false;
  if (!object.length) return true;
  // joining NATO's Partnership for Peace, or the European Union Customs Union, is not joining the body itself
  if (object.some((k) => new RegExp(`\\b${k}\\)?(['’]s\\b|-led\\b| (partnership|programme|program|mission|force|summit|customs union|single market|economic area|court))`, "i").test(after))) return false;
  return object.some((k) => there(after, k));
}

/** An article titled after somebody the question does not name is about somebody else. */
function aboutSomeoneElse(title: string, x: Question): boolean {
  const asked = new Set(words(x.raw.replace(/['’]s\b/g, "")));
  return words(title.replace(/\(.*\)/, "")).some((w) => !asked.has(w) && !/^(death|state|funeral|assassination|killing|arrest|trial|of|and|the|criminal|prosecution|v|in)$/.test(w));
}

/** Does the sentence name the thing the article and the question share? */
function namesSubject(sentence: string, title: string, keys: string[]): boolean {
  const said = new Set(words(sentence));
  const titled = new Set(words(title));
  // the title is the subject asked about, or the sentence repeats its name
  return keys.filter((k) => titled.has(k)).length >= 2 || keys.some((k) => titled.has(k) && said.has(k));
}

const verdict = (x: Question, p: Page, holds: boolean, inTime: boolean, quote: string, date: string): Found => {
  let happened = holds && inTime;
  if (x.negated) happened = !happened;
  return { happened, answer: `${happened ? "Yes" : "No"}. ${p.title}: "${quote}"`, reason: `the article states: "${quote}"`, date, evidence: [{ url: p.url, date, detail: `"${quote}"` }], confidence: 0.75 };
};

/** A sentence saying how something ended or was given up is what a reader needs to answer "no", or to date it. */
const OUTCOME = /\b(abandon\w*|terminat\w*|called off|collaps\w*|fell through|cancel\w*|scrapp\w*|withdr[ae]w\w*|reject\w*|blocked|struck down|set aside|defeat\w*|announced (his|her|the|their) [^.]{0,30}resign\w*)\b/i;

/** The parts of the candidate articles that bear on a question, for a reader: the summary, then sentences naming it. */
export async function passagesFor(x: Question, get: Get): Promise<{ url: string; title: string; text: string }[]> {
  const claim = CLAIMS.find((c) => c.asks.test(x.raw));
  const keys = keyWords(x, claim);
  if (!keys.length) return [];
  const articles = await articlesFor(x, get, keys, claim);
  return articles.slice(0, 4).map((a) => {
    // the summary as far as it fits; what is past that competes with the rest of the article
    let size = 0;
    const opening = a.lead.filter((s) => (size += s.length) <= 1800);
    const lead = opening.join(" ");
    const named = [...a.lead.slice(opening.length), ...a.body]
      .map((s, i) => ({ s, i, n: keys.filter((k) => words(s).includes(k)).length + (x.year && s.includes(String(x.year)) ? 1 : 0) + (claim && (claim.done.test(s) || claim.undone?.test(s)) ? 2 : 0) + (OUTCOME.test(s) ? 2 : 0) }))
      .filter((r) => r.n >= 2)
      .sort((p, q) => q.n - p.n)
      // the best sentences that fit, then back in the order written: none is cut off for coming late
      .reduce((kept, r) => (kept.size + r.s.length > 2400 ? kept : { size: kept.size + r.s.length, list: [...kept.list, r] }), { size: 0, list: [] as { s: string; i: number }[] })
      .list.sort((p, q) => p.i - q.i)
      .map((r) => r.s);
    const box = a.box ? Object.entries(a.box.f).map(([k, v]) => [k, plain(v)] as const).filter(([k, v]) => v && v.length <= 80 && !/image|caption|map|alt|logo|url|website/.test(k)).slice(0, 14) : [];
    return {
      url: a.p.url,
      title: a.p.title,
      text: [lead, named.join(" "), box.length ? `Summary box: ${box.map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`).join("; ")}` : ""].filter(Boolean).join("\n"),
    };
  });
}

export async function reportedEvent(x: Question, get: Get, today: string): Promise<Found | null> {
  const claim = CLAIMS.find((c) => c.asks.test(x.raw));
  const keys = keyWords(x, claim);
  if (!keys.length) return null;
  const articles = await articlesFor(x, get, keys, claim);
  const read = articles.slice(0, 2).map((a) => ({ url: a.p.url, date: "", detail: `read: ${a.p.title}` }));
  // an open question ("who bought X") needs a name extracted from prose, which is not safe without a reader
  const open = /^(who|whom|what|which|how)\b/.test(x.q) && !/^(what|how) (did|was)\b/.test(x.q);
  if (!claim || open) return unsettled(`no statement read here can be judged for this kind of question${read.length ? "; the closest articles are listed" : ""}`, read);

  const fit = articles.filter((a) => covers(a, keys) && !(claim.person && aboutSomeoneElse(a.p.title, x)));
  const wider = claim.deep ? articles.filter((a) => !fit.includes(a) && covers({ ...a, lead: [...a.lead, ...a.body] }, keys)) : [];
  for (const a of [...fit.slice(0, 4), ...wider.slice(0, 3)]) {
    // "it did not happen" is only taken from the leading article about the event, in words that name it
    const hits = hitsIn(x, a, claim, keys, today, !fit.includes(a)).filter((h) => h.holds || !fit.includes(a) || (claim.earlier && keys.filter((k) => words(h.sentence).includes(k)).length >= 2) || (a === fit[0] && namesSubject(h.sentence, a.p.title, keys)));
    const best = hits[0];
    if (best) {
      // a block that came before the rule did take effect was evidently lifted or about something else
      const against = hits.find((h) => h.holds !== best.holds && h.tier === best.tier && !(claim.earlier && best.holds && h.when.to < best.when.from) && h.named >= best.named);
      if (against) return unsettled(`the article says both "${best.sentence}" and "${against.sentence}"`, [{ url: a.p.url, date: "", detail: a.p.title }]);
      // a block that came too late, or was lifted, settles nothing if the article also says it took effect
      const also = !best.holds && claim.earlier ? [...a.lead, ...a.body].find((s) => claim.done.test(s) && !HEDGED.test(s) && keys.some((k) => words(s).includes(k))) : undefined;
      if (also) return unsettled(`the article says both "${best.sentence}" and "${also}"`, [{ url: a.p.url, date: "", detail: a.p.title }]);
      return verdict(x, a.p, best.holds, best.inTime, best.sentence, best.when.to);
    }
    // the summary box of the event's own article may record it outright
    const value = claim.field ? a.box?.f[claim.field] : undefined;
    const day = value ? boxDate({ f: { [claim.field!]: value } })?.day : undefined;
    if (day && day <= today && keys.filter((k) => words(a.p.title).includes(k)).length >= 2) {
      const inTime = fits(x, { from: day, to: day });
      if (inTime) return verdict(x, a.p, true, true, `${claim.field!.replace(/_/g, " ")}: ${longDay(day)}`, day);
    }
  }
  return unsettled("no article read states plainly, with a matching date, that this happened", read);
}
