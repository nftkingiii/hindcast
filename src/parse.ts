import { addDays, datesIn } from "./dates.ts";

/** What can be settled mechanically. Anything else is left unresolved. */
export type Rule =
  | { type: "asx_close"; ticker: string; comparator: "above" | "at_least" | "below" | "at_most"; price: number; mode: "any" | "on"; negated: boolean }
  | { type: "asx_move"; ticker: string; direction: "fall" | "rise"; percent: number; strict: boolean; mode: "any" | "on"; negated: boolean }
  | { type: "cisa_kev"; cve: string; negated: boolean }
  | { type: "service_restored"; service: string; url: string; negated: boolean };

export type Parsed = { rule: Rule } | { rule: null; why: string };

const NAMES: [RegExp, string][] = [
  [/\bwoolworths\b|\bwoolies\b/i, "WOW"],
  [/\bcoles\b/i, "COL"],
  [/\bwesfarmers\b/i, "WES"],
  [/\bmetcash\b/i, "MTS"],
  [/\btelstra\b/i, "TLS"],
  [/\bmedibank\b/i, "MPL"],
  [/\bqantas\b/i, "QAN"],
  [/\bjb hi-?fi\b/i, "JBH"],
  [/\bharvey norman\b/i, "HVN"],
  [/\bcommonwealth bank\b|\bcommbank\b/i, "CBA"],
  [/\bendeavour group\b/i, "EDV"],
];

export function tickersIn(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\bASX\s*:\s*([A-Z0-9]{3})\b/g)) found.add(m[1]!);
  for (const m of text.matchAll(/\b([A-Z0-9]{3})\.AX\b/g)) found.add(m[1]!);
  for (const [re, code] of NAMES) if (re.test(text)) found.add(code);
  // a bare code only counts when we know it, so ordinary capitals are not read as tickers
  for (const [, code] of NAMES) if (new RegExp(`\\b${code}\\b`).test(text)) found.add(code);
  return [...found];
}

const NEGATION = /\b(not|never|no longer|fail(s|ed)? to)\b|n't\b/i;

export function parseRule(statement: string, sourceUrl?: string): Parsed {
  let text = statement;
  for (const d of datesIn(statement).reverse()) text = text.slice(0, d.index) + " DATE " + text.slice(d.index + d.length);
  const negated = NEGATION.test(text);

  const cves = [...new Set([...text.matchAll(/\bCVE-\d{4}-\d{4,7}\b/gi)].map((m) => m[0].toUpperCase()))];
  if (cves.length && /\bKEV\b|known[- ]exploited/i.test(text)) {
    if (cves.length > 1) return { rule: null, why: "more than one CVE; send one prediction per CVE" };
    return { rule: { type: "cisa_kev", cve: cves[0]!, negated } };
  }

  const tickers = tickersIn(text);
  if (tickers.length && /\b(shares?|stocks?|close[sd]?|closing|trad(e|es|ed|ing)|price[ds]?)\b|ASX|\.AX/i.test(text)) {
    if (/\b(sales|revenue|profit|earnings|customers|records|market share|dividend|ebit)\b/i.test(text)) {
      return { rule: null, why: "no rule for this type: it is not a share-price threshold" };
    }
    if (tickers.length > 1) return { rule: null, why: "more than one company; send one prediction per company" };
    const ticker = tickers[0]!;
    const mode = /\b(on|at the close on)\s+DATE/i.test(text) ? "on" : "any";
    const moves = [...text.matchAll(/\b(fall|drop|declin|los|slid|sink|rise|gain|climb|increas|jump)\w*\b[^.%]{0,40}?(more than |over |at least )?(\d+(?:\.\d+)?)\s*(%|per ?cent)/gi)];
    const levels = [
      ...text.matchAll(
        /\b(at or above|at or below|at least|no less than|no more than|at most|above|over|higher than|below|under|less than|lower than)\s+(?:A|AU)?\$\s?(\d+(?:\.\d+)?)/gi,
      ),
    ];
    if (moves.length + levels.length > 1) return { rule: null, why: "no rule for compound conditions" };
    if (levels[0]) {
      const words = levels[0][1]!.toLowerCase();
      const comparator = /at or above|at least|no less/.test(words)
        ? "at_least"
        : /at or below|at most|no more/.test(words)
          ? "at_most"
          : /above|over|higher/.test(words)
            ? "above"
            : "below";
      return { rule: { type: "asx_close", ticker, comparator, price: Number(levels[0][2]), mode, negated } };
    }
    if (moves[0]) {
      const direction = /^(rise|gain|climb|increas|jump)/i.test(moves[0][1]!) ? "rise" : "fall";
      const strict = /more than|over/i.test(moves[0][2] ?? "");
      return { rule: { type: "asx_move", ticker, direction, percent: Number(moves[0][3]), strict, mode, negated } };
    }
    return { rule: null, why: "no rule for this type: a share-price prediction needs a dollar threshold or a percentage move" };
  }

  const restored = /\b([\w' -]{2,60}?)\s+(?:will be|will have been|is|are|was|were|has been|have been|be)?\s*(?:fully )?(?:not )?(restored|back online|resumed?|reopen(?:ed)?)\b/i.exec(text);
  if (restored || /\b(restor\w+|back online|resum\w+)\b/i.test(text)) {
    if (!sourceUrl) return { rule: null, why: "service restoration needs source_url: the official page that would report it" };
    const service = /\b(online shopping|online orders?|e-?commerce|website|app|loyalty|rewards|payments?|delivery|pick ?up)\b/i.exec(text)?.[1];
    if (!service) return { rule: null, why: "no rule for this service; name online shopping, website, app, payments, delivery or pick up" };
    return { rule: { type: "service_restored", service: service.toLowerCase(), url: sourceUrl, negated } };
  }

  return { rule: null, why: "no rule for this type" };
}

/**
 * The day a share-price question starts counting from, when it says so: "between X and Y", "from X to Y", "after X",
 * "since X" or "forecast made on X". Only closes after `after` count. The "made on" phrase is taken out of the text,
 * so its date is never read as the deadline.
 */
export function windowStart(statement: string): { text: string; after: string | null } {
  // "between 4 and 18 December 2026" and "between 4 December and 18 December 2026" get their missing month and year
  let text = statement.replace(
    /\b(between|from)\s+(\d{1,2})(?:st|nd|rd|th)?(\s+[A-Z][a-z]{2,8})?\s+(and|to|until)\s+(\d{1,2})(?:st|nd|rd|th)?\s+([A-Z][a-z]{2,8})\s+(\d{4})\b/g,
    (_, word, d1, m1, join, d2, m2, year) => `${word} ${d1}${m1 ?? ` ${m2}`} ${year} ${join} ${d2} ${m2} ${year}`,
  );
  const move = /%|per ?cent/i.test(text);
  for (const d of datesIn(text)) {
    const before = text.slice(0, d.index);
    const made = /[(,;:\s]*\b(?:(?:the |this )?(?:forecast|prediction|statement|question)(?: was| is)? )?(?:made|issued|recorded|asked)\s+(?:on\s+)?$/i.exec(before);
    if (made) {
      text = `${before.slice(0, made.index)} ${text.slice(d.index + d.length).replace(/^\s*[):,;.]+/, "")}`.trim();
      return { text, after: d.day };
    }
    if (/\bafter\s+(?:the close on\s+)?$/i.test(before)) return { text, after: d.day };
    // the first day counts for a price level; a percentage move is measured from that day's own close
    if (/\b(between|from|since)\s+$/i.test(before)) return { text, after: move ? d.day : addDays(d.day, -1) };
  }
  return { text, after: null };
}

/** The deadline given outright, else the date written in the statement, else "N days" after it was made. */
export function deadlineFrom(statement: string, horizon: unknown, made: string): string | null {
  const written = datesIn(statement);
  const by = written.find((d) => /\b(by|before|until|on|end of)\s*$/i.test(statement.slice(0, d.index))) ?? written.at(-1);
  if (by) return /\bbefore\s*$/i.test(statement.slice(0, by.index)) ? addDays(by.day, -1) : by.day;
  const span = /\bwithin\s+(\d{1,3})\s+(day|week|month)s?\b/i.exec(statement) ?? (typeof horizon === "string" ? /^\D*(\d{1,3})\s*(d|day|week|month)/i.exec(horizon) : null);
  if (!span) return null;
  const unit = span[2]!.toLowerCase();
  return addDays(made, Number(span[1]) * (unit.startsWith("w") ? 7 : unit.startsWith("m") ? 30 : 1));
}
