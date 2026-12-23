/**
 * The fallback for any other dated event: find the article about it and quote the sentence that says it
 * happened. Only a plain, completed, dated statement counts; anything hedged is left unresolved.
 */
import { datesIn } from "../dates.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { keywords } from "./sport.ts";
import { fold, MONTHS, sentences, words } from "./text.ts";
import type { Get } from "./web.ts";
import { page, search, type Page } from "./wiki.ts";

type Claim = {
  /** how the question asks it */
  asks: RegExp;
  /** how an article says it was done */
  done: RegExp;
  /** how an article says the opposite was done */
  undone?: RegExp;
};

const CLAIMS: Claim[] = [
  {
    asks: /\b(acqui\w+|merg\w+|takeover|buy|bought|purchase\w*)\b/i,
    done: /\b(completed|closed|finali[sz]ed|concluded)\b[^.]{0,80}\b(acquisition|merger|purchase|takeover|deal|transaction)\b|\b(acquisition|merger|purchase|takeover|deal|transaction)\b[^.]{0,80}\b(was|were|being) (completed|closed|finali[sz]ed)\b|\b(officially )?(acquired|merged with|bought)\b/i,
    undone: /\b(abandon(ed|ing)?|terminat(ed?|ion|ing)|called off|scrapped|dropped (its|the) (bid|offer|deal|acquisition))\b/i,
  },
  { asks: /\b(overturn\w*|overrul\w*)\b/i, done: /\b(overturned|overruled|overturning|overruling)\b/i, undone: /\bupheld\b/i },
  { asks: /\b(uph[eo]ld\w*)\b/i, done: /\bupheld\b/i, undone: /\b(struck down|overturned)\b/i },
  { asks: /\b(str(ike|uck) down)\b/i, done: /\bstruck down\b/i, undone: /\bupheld\b/i },
  { asks: /\b(convict\w*|guilty)\b/i, done: /\b(was|were) (convicted|found guilty)\b|\bjury\b[^.]{0,80}\bguilty\b|\bjury (found|convicted)\b[^.]*\bguilty\b|\bfound [^.]{0,40} guilty\b/i, undone: /\b(acquitted|found not guilty)\b/i },
  { asks: /\bacquit\w*\b/i, done: /\b(acquitted|found not guilty)\b/i, undone: /\b(was|were) (convicted|found guilty)\b/i },
  { asks: /\b(rule[sd]?|ruling|decide[sd]?)\b/i, done: /\b(court|judge|tribunal)\b[^.]{0,80}\b(ruled|held|decided)\b|\bruled (that|in favou?r|against)\b/i },
  {
    asks: /\b(sign\w* into law|become law|became law|enact\w*|pass\w*|royal assent)\b/i,
    done: /\bsigned (it |the (bill|act) )?into law\b|\b(was|were) (signed into law|enacted)\b|\breceived (the )?royal assent\b|\bbecame law\b/i,
    undone: /\b(vetoed|was defeated|failed to pass)\b/i,
  },
  { asks: /\b(resign\w*|step\w* down|quit\w*)\b/i, done: /\b(resigned|stepped down|announced (his|her) resignation)\b/i },
  { asks: /\b(appoint\w*|sworn in|become (the )?(ceo|chief|president|prime minister|chancellor|pope|governor|chair)\w*)\b/i, done: /\b(was appointed|was sworn in|assumed office|became (the )?|was elected)\b/i },
  { asks: /\b(go(es)? public|went public|ipo|list(ed)? on)\b/i, done: /\b(went public|(began|started) trading|completed its (initial public offering|ipo)|was listed|became a (publicly[ -]traded|public) company|initial public offering (on|in))\b/i },
  { asks: /\b(withdr[ae]w\w*|drop\w* out|pull\w* out)\b/i, done: /\b(withdrew|dropped out|pulled out|(announced|ended) (his|her|the) (withdrawal|campaign|candidacy|bid))\b/i },
  { asks: /\b(launch\w*|release[sd]?|unveil\w*)\b/i, done: /\b(was (officially )?(launched|released|unveiled)|launched on|released on)\b/i },
  { asks: /\b(open(ed)?)\b/i, done: /\b(was (officially )?opened|opened (on|to the public))\b/i },
  { asks: /\b(die[ds]?|death|dead)\b/i, done: /\bdied (on|in|at)\b/i },
  { asks: /\b(declare[sd]?|announce[sd]? (a )?(ceasefire|cease fire)|ceasefire|agree[sd]?|sign\w*)\b/i, done: /\b(was signed|signed (the|a|an) [^.]{0,60}(agreement|treaty|accord|ceasefire|deal)|declared)\b/i },
];

/** Words that make a sentence something other than a report that the thing was done. */
const HEDGED = /\b(would|will|could|may|might|expect\w*|plan\w*|intend\w*|propos\w*|seek\w*|sought|attempt\w*|tried|if|whether|not|never|failed to|unless|pending|subject to|rumou?r\w*|speculat\w*|allegedly|hoped?|due to be|set to)\b/i;

const COUNTRIES = /^(india|indias|china|uk|us|usa|america|britain|japan|france|germany|russia|canada|australia|nigeria|british|indian|american)$/;

const NOT_NAMES = new Set(["did", "was", "has", "have", "is", "will", "who", "what", "which", "when", "where", "does", "were", "are", "the", "a", "an", "by", "in", "on", "before", "after", "court", "supreme", "us", "u.s.", "act", "bill", "company", "ceo", "president", ...MONTHS.map((m) => m.toLowerCase())]);

/** Proper names in the question; each must be accounted for by the sentence or the article title. */
export function namesIn(raw: string): string[] {
  const out = new Set<string>();
  for (const m of raw.matchAll(/(?<![\w])([A-Z][\w&'’.-]*|[a-z]+[A-Z]\w*)/g)) {
    const t = m[1]!.replace(/['’]s$/, "").replace(/\.$/, "");
    if (t.length > 1 && !NOT_NAMES.has(t.toLowerCase())) out.add(fold(t));
  }
  const all = [...out].filter(Boolean);
  // "India's Chandrayaan-3": the country is a description when a more particular name is given
  const particular = all.filter((n) => !COUNTRIES.test(n));
  return particular.length ? particular : all;
}

/** Names an article may use for the one asked about. */
const ALSO: Record<string, string> = { google: "alphabet", facebook: "meta", twitter: "x" };
const REFERS = /\b(he|she|it|its|the company|the acquisition|the merger|the deal|the act|the bill|the law)\b/i;

/**
 * Does this sentence itself report that the thing was done, by or to the one asked about?
 * A name elsewhere in a long sentence is not enough: it has to stand next to the verb.
 */
export function reports(s: string, re: RegExp, holds: boolean, pageTitle: string, names: string[]): { named: number } | null {
  const m = re.exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index);
  // "Johnson, who had resigned" reports something about someone else, in passing
  if (/\b(who|which) (had |has |have |was )?$/i.test(before)) return null;
  // hedges count up to and just after the verb; an abandoned deal is naturally a "proposed" one
  // the month of May is not the verb "may"
  const clause = s.slice(0, m.index + m[0].length + 40).replace(/\bMay(?= \d)|(?<=\b([Ii]n|[Oo]n|\d) )May\b/g, "");
  if ((holds ? HEDGED : /\b(would|will|could|may|might|if|whether)\b/i).test(clause)) return null;

  const title = new Set(words(pageTitle));
  const has = (text: Set<string>, name: string) => name.split(" ").every((w) => text.has(w)) || (ALSO[name] !== undefined && text.has(ALSO[name]!));
  const here = new Set(words(s));
  if (!names.every((n) => has(here, n) || has(title, n))) return null;
  const parts = new Set(names.flatMap((n) => n.split(" ")));
  // an article titled with the very thing asked about may call it "he", "it" or "the company"
  const aboutSubject = [...title].every((w) => parts.has(w) || /^(and|of|the|in|act|v|inc)$/.test(w));
  const near = s.slice(Math.max(0, m.index - 160), m.index + m[0].length + 80);
  const nearWords = new Set(words(near));
  const named = names.filter((n) => has(here, n)).length;
  if (!names.some((n) => has(nearWords, n)) && !(aboutSubject && (REFERS.test(near) || /\b(was|is) (launched|released|unveiled|opened)\b/i.test(near)))) return null;
  if (/^(officially )?(acquired|bought|merged with)$/i.test(m[0])) {
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 60);
    if (/^\s*(a |an |the )?(majority|minority|controlling|\d|stake|shares|control|remaining|some|certain)/i.test(after)) return null;
    // the thing bought, or "by" the buyer, has to follow the verb
    if (!names.some((n) => has(new Set(words(after)), n))) return null;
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

export async function reportedEvent(x: Question, get: Get, today: string): Promise<Found | null> {
  const claim = CLAIMS.find((c) => c.asks.test(x.raw));
  const names = namesIn(x.raw);
  if (!claim || !names.length) return null;
  // an open question ("who bought X") needs a name extracted from prose, which is not safe without a reader
  if (/^(who|whom|what|which|how)\b/.test(x.q) && !/^(what|how) (did|was)\b/.test(x.q)) return null;

  const hits = await search(get, keywords(x), 6);
  const pages: Page[] = [];
  for (const title of hits.filter((t) => names.some((n) => words(t).includes(n.split(" ")[0]!))).slice(0, 3)) {
    const p = await page(get, title);
    if (p) pages.push(p);
  }
  for (const p of pages) {
    for (const [re, holds] of [[claim.done, true], [claim.undone, false]] as const) {
      if (!re) continue;
      const found = sentences(p.text)
        .flatMap((sentence) => {
          const match = reports(sentence, re, holds, p.title, names);
          const when = match ? sentenceDate(sentence) : null;
          if (!match || !when || when.from > today) return [];
          const inTime = fits(x, when);
          // done in another period: only a "by <date>" question is thereby answered no
          if (inTime === null || (!inTime && !(x.day && x.bound !== "on" && when.from > x.day))) return [];
          // the fuller statement is the better citation
          return [{ sentence, when, inTime, weight: match.named * 2 + (when.from === when.to ? 1 : 0) }];
        })
        .sort((a, b) => b.weight - a.weight)[0];
      if (!found) continue;
      let happened = holds && found.inTime;
      if (x.negated) happened = !happened;
      const s = found.sentence;
      return { happened, answer: `${happened ? "Yes" : "No"}. ${p.title}: "${s}"`, reason: `the article states: "${s}"`, date: found.when.to, evidence: [{ url: p.url, date: found.when.to, detail: `"${s}"` }], confidence: 0.75 };
    }
  }
  return unsettled(
    "no article read states plainly, with a matching date, that this happened",
    pages.slice(0, 2).map((p) => ({ url: p.url, date: "", detail: `read: ${p.title}` })),
  );
}
