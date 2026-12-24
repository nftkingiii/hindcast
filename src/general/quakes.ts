/** Worldwide earthquake counts by magnitude and period, from the USGS catalogue (public domain). */
import { addDays, datesIn } from "../dates.ts";
import { unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { longDay } from "./text.ts";
import { getJson, type Get } from "./web.ts";

export async function earthquake(x: Question, get: Get, today: string): Promise<Found | null> {
  if (!/\bearthquake\b/.test(x.q)) return null;
  const size = /magnitude\s+(?:of\s+)?(greater than|above|over|more than|at least)?\s*(\d(?:\.\d)?)\s*(or (?:greater|more|higher|above)|\+)?/i.exec(x.raw);
  const span = /\bbetween\s+(.+?)\s+and\s+(.+?20\d\d)/i.exec(x.raw);
  // only the whole world: a named place cannot be read from this count
  if (!size || !span || !/\b(anywhere|in the world|worldwide|globally)\b/.test(x.q)) return null;
  const last = datesIn(span[2]!).at(-1)?.day;
  const first = datesIn(span[1]!).at(-1)?.day ?? (last ? datesIn(`${span[1]}, ${last.slice(0, 4)}`).at(-1)?.day : undefined);
  if (!first || !last || first > last) return null;
  if (last >= today) return unsettled(`the period runs to ${longDay(last)}, which is not over`);
  const at = Number(size[2]);
  const strict = !!size[1] && size[1] !== "at least" && !size[3];
  // the catalogue's bound includes the value, so "greater than" starts a tenth higher
  const url = `https://earthquake.usgs.gov/fdsnws/event/1/count?format=geojson&eventtype=earthquake&starttime=${first}&endtime=${addDays(last, 1)}&minmagnitude=${(strict ? at + 0.01 : at).toFixed(2)}`;
  const count = Number((await getJson(get, url)).count);
  if (!Number.isFinite(count)) return unsettled("the USGS count could not be read");
  const said = `The USGS catalogue lists ${count} earthquake${count === 1 ? "" : "s"} of magnitude ${strict ? "greater than " : ""}${at.toFixed(1)}${strict ? "" : " or greater"} from ${longDay(first)} to ${longDay(last)} (UTC)`;
  const happened = x.negated ? count === 0 : count > 0;
  return { happened, answer: `${happened ? "Yes" : "No"}. ${said}.`, reason: said, date: last, evidence: [{ url, date: last, detail: said }], confidence: 0.95 };
}
