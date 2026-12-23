/** Wikipedia through its public API: a page's wikitext and plain text, search, and infobox reading. */
import { getJson, type Get } from "./web.ts";
import { MONTHS } from "./text.ts";

const API = "https://en.wikipedia.org/w/api.php?format=json&formatversion=2";

export type Page = { title: string; url: string; wikitext: string; text: string };

export const pageUrl = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_")).replace(/%2C/g, ",").replace(/%3A/g, ":")}`;

/** The page at a title (redirects followed), or null if there is none or it is a disambiguation page. */
export async function page(get: Get, title: string): Promise<Page | null> {
  const url = `${API}&action=query&redirects=1&prop=revisions|extracts|pageprops&ppprop=disambiguation&rvprop=content&rvslots=main&explaintext=1&titles=${encodeURIComponent(title)}`;
  const data = await getJson(get, url);
  const p = data?.query?.pages?.[0];
  if (!p || p.missing || p.invalid || p.pageprops?.disambiguation !== undefined) return null;
  return { title: p.title, url: pageUrl(p.title), wikitext: p.revisions?.[0]?.slots?.main?.content ?? "", text: p.extract ?? "" };
}

export async function search(get: Get, query: string, limit = 8): Promise<string[]> {
  const url = `${API}&action=query&list=search&srlimit=${limit}&srprop=&srsearch=${encodeURIComponent(query.slice(0, 280))}`;
  const data = await getJson(get, url);
  return (data?.query?.search ?? []).map((r: { title: string }) => r.title);
}

/** Splits template source on top-level pipes, respecting nested templates and links. */
function splitTop(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === "{{" || two === "[[") (depth++, i++);
    else if (two === "}}" || two === "]]") (depth--, i++);
    else if (body[i] === "|" && depth === 0) (parts.push(body.slice(last, i)), (last = i + 1));
  }
  parts.push(body.slice(last));
  return parts;
}

/** The body of the template opening at `start`, without its braces. */
export function templateAt(text: string, start: number): string | null {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    const two = text.slice(i, i + 2);
    if (two === "{{") (depth++, i++);
    else if (two === "}}") {
      if (--depth === 0) return text.slice(start + 2, i);
      i++;
    }
  }
  return null;
}

export function fields(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of splitTop(body).slice(1)) {
    const eq = part.indexOf("=");
    if (eq > 0) out[part.slice(0, eq).trim().toLowerCase().replace(/\s+/g, "_")] = part.slice(eq + 1).trim();
  }
  return out;
}

export const stripNoise = (w: string) => w.replace(/<!--[\s\S]*?-->/g, "").replace(/<ref[^>]*\/>/g, "").replace(/<ref[\s\S]*?<\/ref>/g, "");

export function infobox(wikitext: string): { kind: string; f: Record<string, string> } | null {
  const w = stripNoise(wikitext);
  // tennis draw articles head their summary box "Tennis events"
  const m = /\{\{\s*(?:infobox([^|\n}]*)|tennis ?events(?=\s*\|))/i.exec(w);
  if (!m) return null;
  const body = templateAt(w, m.index);
  return body ? { kind: (m[1] ?? "tennis events").trim().toLowerCase(), f: fields(body) } : null;
}

/** Wikitext to the words a reader sees. Several lines become "; ". */
export function plain(value: string | undefined): string {
  if (!value) return "";
  let s = stripNoise(value);
  s = s.replace(/\{\{\s*(?:start date(?: and age)?|end date)\s*\|(\d{4})\|(\d{1,2})\|(\d{1,2})[^}]*\}\}/gi, (_, y, m, d) => `${d} ${MONTHS[m - 1]} ${y}`);
  for (let i = 0; i < 4; i++) {
    s = s.replace(/\{\{([^{}]*)\}\}/g, (_, inner: string) => {
      const [name, ...args] = splitTop(inner);
      const n = name!.trim().toLowerCase();
      const positional = args.filter((a) => !/^\s*[a-z_ ]+=/i.test(a));
      if (/^(nowrap|nobr|small|big|center|nobold|resize|abbr|val|formatnum)$/.test(n)) return positional[0] ?? "";
      if (/^(ubl|unbulleted list|plainlist|flatlist|hlist)$/.test(n)) return positional.join("; ");
      if (/^(flag|flagcountry|fb|fbu|cr|bk|ru|esccnty|esc|flagathlete|flagicon athlete)$/.test(n)) return positional[0] ?? "";
      // party-name templates: {{Canadian party colour|CA|Liberal|name}}
      if (/party colou?r$/.test(n)) return positional.length >= 3 ? positional[1]! : "";
      if (/^(sortname)$/.test(n)) return positional.slice(0, 2).join(" ");
      if (/^(snd|spaced ndash|ndash|en dash)$/.test(n)) return "–";
      return "";
    });
  }
  return s
    .replace(/\[\[(?:file|image):[^\]]*(?:\[\[[^\]]*\]\][^\]]*)*\]\]/gi, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\/\/\S+ ([^\]]*)\]/g, "$1")
    .replace(/<br\s*\/?>/gi, "; ")
    .replace(/<sup>([\s\S]*?)<\/sup>/gi, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/'{2,}/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;/g, "–")
    .replace(/\n\*\s*/g, "; ")
    .replace(/\s+/g, " ")
    .replace(/(;\s*)+/g, "; ")
    .replace(/^[;\s*]+|[;\s]+$/g, "");
}

/** The first line of a field: "Manchester City<br/>8th title" -> "Manchester City". */
export const first = (value: string | undefined): string => plain(value).split(";")[0]!.replace(/\s*\([^)]*\)\s*$/, "").trim();
