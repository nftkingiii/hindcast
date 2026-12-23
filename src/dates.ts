/** Calendar dates are Australia/Sydney days, written YYYY-MM-DD so they compare as strings. */
const sydney = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });

export const sydneyDay = (at: Date): string => sydney.format(at);

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = "(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)";

function build(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCMonth() === m && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

const monthIndex = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3)));

/** Every full date written in the text, in order of appearance. "end of March 2027" is its last day. */
export function datesIn(text: string): { day: string; index: number; length: number }[] {
  const found: { day: string; index: number; length: number }[] = [];
  const add = (m: RegExpExecArray, day: string | null) => {
    if (day && !found.some((f) => m.index < f.index + f.length && f.index < m.index + m[0].length)) {
      found.push({ day, index: m.index, length: m[0].length });
    }
  };
  const scan = (re: RegExp, to: (m: RegExpExecArray) => string | null) => {
    for (let m = re.exec(text); m; m = re.exec(text)) add(m, to(m));
  };
  scan(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => build(+m[1]!, +m[2]! - 1, +m[3]!));
  scan(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+(\\d{4})\\b`, "gi"), (m) => build(+m[3]!, monthIndex(m[2]!), +m[1]!));
  scan(new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"), (m) => build(+m[3]!, monthIndex(m[1]!), +m[2]!));
  scan(new RegExp(`\\bend of\\s+${MONTH}\\s+(\\d{4})\\b`, "gi"), (m) =>
    new Date(Date.UTC(+m[2]!, monthIndex(m[1]!) + 1, 0)).toISOString().slice(0, 10),
  );
  return found.sort((a, b) => a.index - b.index);
}

/** A date-only string, a timestamp or a written date, as a Sydney day. */
export function toDay(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return datesIn(v)[0]?.day ?? null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const at = new Date(v);
    return Number.isNaN(at.getTime()) ? null : sydneyDay(at);
  }
  return datesIn(v)[0]?.day ?? null;
}
