/** Rocket launches (Launch Library 2) and software releases (endoflife.date and GitHub releases). */
import { missed, unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { longDay, words } from "./text.ts";
import { getJson, HttpError, type Get } from "./web.ts";

const dated = (x: Question, day: string): boolean => {
  if (x.day) return x.bound === "on" ? Math.abs(Date.parse(day) - Date.parse(x.day)) <= 86_400_000 : x.bound === "before" ? day < x.day : day <= x.day;
  if (x.month) return day.startsWith(x.month);
  return x.year ? day.startsWith(String(x.year)) : true;
};

/** The mission or vehicle name in a launch question: capitalised words and the numbers attached to them. */
export function missionName(raw: string): string {
  const stop = /^(did|was|has|have|will|is|what|when|who|which|the|a|an|spacex|nasa|isro|esa|rocket|mission|launch|launched|successfully|successful|lift|off|on|in|by|before|january|february|march|april|may|june|july|august|september|october|november|december)$/i;
  const tokens = raw.replace(/['’]s\b/g, "").replace(/[?.,"“”()]/g, " ").split(/\s+/);
  const out: string[] = [];
  for (const [i, t] of tokens.entries()) {
    if (stop.test(t) || /^(19|20)\d\d$/.test(t)) continue;
    const isName = /^[A-Z]/.test(t) || /^flight$/i.test(t);
    const isNumber = /^\d{1,3}$/.test(t) && /^([A-Z]|flight$)/i.test(tokens[i - 1] ?? "") && !/^(on|by|january|february|march|april|may|june|july|august|september|october|november|december)$/i.test(tokens[i - 1] ?? "");
    if (isName || isNumber) out.push(t);
  }
  return out.join(" ");
}

export async function launch(x: Question, get: Get, today: string): Promise<Found | null> {
  if (!/\b(launch\w*|lift ?off|flew|fly|flight)\b/.test(x.q)) return null;
  if (!/\b(rocket|spacex|falcon|starship|artemis|crew|mission|nasa|isro|ariane|soyuz|vulcan|new glenn|new shepard|electron|long march|satellite|spacecraft|sls|flight test)\b/.test(x.q)) return null;
  // whether it was caught, landed, docked or got somewhere is not what a launch record says
  if (/\b(catch\w*|caught|land(s|ed|ing)?|dock\w*|recover\w*|splash\w*|booster|return\w*|safe(ly)?|crew(ed)? .*surviv\w*|deploy\w*|reach\w* (the )?(moon|mars|station))\b/.test(x.q)) return null;
  const mission = missionName(x.raw);
  if (!mission) return unsettled("name the mission or flight");
  const url = `https://ll.thespacedevs.com/2.3.0/launches/?mode=list&limit=20&search=${encodeURIComponent(mission)}`;
  const all: any[] = (await getJson(get, url)).results ?? [];
  const want = words(mission).filter((w) => w !== "flight" || /\d/.test(mission));
  const named = all.filter((l) => {
    const have = words(String(l.name).replace(/-(\d)/g, " $1"));
    return want.every((w) => have.includes(w));
  });
  const matches = named.length > 1 ? named.filter((l) => dated(x, String(l.net).slice(0, 10))) : named;
  if (matches.length !== 1) return missed(matches.length ? `several launches match "${mission}"; give the mission name or date` : `no launch matching "${mission}" was found`, [{ url, date: "", detail: "Launch Library 2 search" }]);
  const l = matches[0]!;
  const day = String(l.net).slice(0, 10);
  const status = String(l.status?.abbrev ?? "");
  const name = String(l.name);
  const evidence = [{ url, date: day, detail: `${name}: ${l.status?.name ?? status}, ${l.net}` }];
  if (!/^(Success|Failure|Partial Failure|Deployed)$/i.test(status)) {
    // not flown: that settles "did it launch by <a day now past>" as no
    if (x.day && x.bound !== "on" && x.day < today && day > x.day) {
      const said = `${name} had not launched by ${longDay(x.day)}; it is listed for ${longDay(day)}`;
      return { happened: x.negated, answer: `${x.negated ? "Yes" : "No"}. ${said}.`, reason: said, date: x.day, evidence, confidence: 0.8 };
    }
    return unsettled(`${name} is listed as ${l.status?.name ?? "not yet flown"} for ${day}`, evidence);
  }
  const inTime = dated(x, day);
  if (!inTime && !(x.day && x.bound !== "on" && day > x.day)) return unsettled(`${name} flew on ${day}, which does not match the date asked`, evidence);
  const success = /^(Success|Deployed)$/i.test(status);
  const said = `${name} launched on ${longDay(day)}; status: ${l.status?.name ?? status}`;
  let happened = inTime;
  if (inTime && /\b(success\w*|reach\w* orbit)\b/.test(x.q)) happened = success;
  if (inTime && /\b(fail\w*|explode\w*|exploded)\b/.test(x.q)) happened = !success;
  else if (x.negated) happened = !happened;
  return { happened: x.open ? true : happened, answer: `${x.open ? "" : happened ? "Yes. " : "No. "}${said}.`, reason: said, date: day, evidence, confidence: 0.92 };
}

/** product pattern -> endoflife.date slug and/or GitHub repository */
const PRODUCTS: [RegExp, string, string | null, string | null][] = [
  [/\bpython\b/, "Python", "python", null],
  [/\bnode ?js\b|\bnode\b/, "Node.js", "nodejs", "nodejs/node"],
  [/\b(golang|go)\b/, "Go", "go", null],
  [/\bphp\b/, "PHP", "php", null],
  [/\bruby on rails\b|\brails\b/, "Ruby on Rails", "rails", "rails/rails"],
  [/\bruby\b/, "Ruby", "ruby", null],
  [/\bdjango\b/, "Django", "django", null],
  [/\breact\b/, "React", "react", "facebook/react"],
  [/\bangular\b/, "Angular", "angular", "angular/angular"],
  [/\bvue\b/, "Vue", "vue", "vuejs/core"],
  [/\btypescript\b/, "TypeScript", null, "microsoft/TypeScript"],
  [/\brust\b/, "Rust", "rust", "rust-lang/rust"],
  [/\bkubernetes\b/, "Kubernetes", "kubernetes", "kubernetes/kubernetes"],
  [/\bpostgres(ql)?\b/, "PostgreSQL", "postgresql", null],
  [/\bmysql\b/, "MySQL", "mysql", null],
  [/\bubuntu\b/, "Ubuntu", "ubuntu", null],
  [/\bdebian\b/, "Debian", "debian", null],
  [/\bfedora\b/, "Fedora", "fedora", null],
  [/\bandroid\b/, "Android", "android", null],
  [/\bios\b/, "iOS", "ios", null],
  [/\bmacos\b/, "macOS", "macos", null],
  [/\bjava\b|\bjdk\b/, "Java", "oracle-jdk", null],
  [/\bdeno\b/, "Deno", null, "denoland/deno"],
  [/\bbun\b/, "Bun", "bun", "oven-sh/bun"],
  [/\bnext ?js\b/, "Next.js", "nextjs", "vercel/next.js"],
  [/\btensorflow\b/, "TensorFlow", null, "tensorflow/tensorflow"],
  [/\bpytorch\b/, "PyTorch", null, "pytorch/pytorch"],
];

export async function release(x: Question, get: Get, today: string): Promise<Found | null> {
  if (!/\b(release[sd]?|releasing|shipped|come out|came out|available|launched)\b/.test(x.q)) return null;
  const repo = /\bgithub(?:\.com\/| (?:repo(?:sitory)? )?)([\w.-]+\/[\w.-]+)/i.exec(x.raw)?.[1] ?? /\b([A-Za-z0-9][\w.-]+\/[\w.-]*[A-Za-z][\w.-]*)\b/.exec(x.raw)?.[1];
  const known = PRODUCTS.find(([re]) => re.test(x.q));
  if (!known && !repo) return null;
  // dates are taken out first, so their digits are not read as a version
  const version = /(?:\bv|\s)(\d{1,4}(?:\.\d{1,4}){0,3}(?:-?(?:rc|beta|alpha)\.?\d*)?)(?=[\s?.,)]|$)/i.exec(
    x.raw.replace(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}(st|nd|rd|th)? (January|February|March|April|May|June|July|August|September|October|November|December),? \d{4}|(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(st|nd|rd|th)?,? \d{4}|(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}|(in|of|by|before) \d{4})\b/gi, " "),
  )?.[1];
  if (!version) return known ? unsettled(`name the version of ${known[1]}`) : null;
  const name = `${known?.[1] ?? repo} ${version}`;
  let day: string | null = null;
  let url = "";

  if (known?.[2]) {
    url = `https://endoflife.date/api/${known[2]}.json`;
    const cycles: any[] = await getJson(get, url).catch(() => []);
    const parts = version.split(".");
    for (const c of cycles) {
      if (version === c.cycle || version === `${c.cycle}.0`) day = c.releaseDate;
      else if (version === c.latest) day = c.latestReleaseDate ?? null;
    }
    if (!day && parts.length === 1) day = cycles.find((c) => c.cycle === `${version}.0`)?.releaseDate ?? null;
  }
  const slug = repo ?? known?.[3];
  if (!day && slug) {
    for (const tag of [`v${version}`, version, ...(version.split(".").length === 2 ? [`v${version}.0`, `${version}.0`] : [])]) {
      const api = `https://api.github.com/repos/${slug}/releases/tags/${tag}`;
      try {
        const r = await getJson(get, api);
        if (r.published_at && !r.draft) {
          day = String(r.published_at).slice(0, 10);
          url = r.html_url ?? api;
          break;
        }
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 404)) throw e;
      }
    }
  }
  if (!day || day > today) return unsettled(`no published release of ${name} was found; absence from these listings does not prove it was not released`, url ? [{ url, date: "", detail: "release listing" }] : []);
  const said = `${name} was released on ${longDay(day)}`;
  const late = x.day ? (x.bound === "on" ? day !== x.day : x.bound === "before" ? day >= x.day : day > x.day) : x.month ? !day.startsWith(x.month) : x.year ? Number(day.slice(0, 4)) !== x.year : false;
  const happened = x.open ? true : x.negated ? late : !late;
  return { happened, answer: `${x.open ? "" : happened ? "Yes. " : "No. "}${said}.`, reason: said, date: day, evidence: [{ url, date: day, detail: said }], confidence: 0.95 };
}

