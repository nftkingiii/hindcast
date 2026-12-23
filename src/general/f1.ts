/** Formula One from the Jolpica API (the Ergast successor): race, sprint and championship results. */
import { answerFrom, unsettled, type Found } from "./found.ts";
import type { Question } from "./question.ts";
import { finalYear } from "./sport.ts";
import { fold } from "./text.ts";
import { getJson, type Get } from "./web.ts";

const API = "https://api.jolpi.ca/ergast/f1";
const driver = (d: any) => `${d.givenName} ${d.familyName}`;

export async function formulaOne(x: Question, get: Get, today: string): Promise<Found | null> {
  const champion = /\b(formula (one|1)|f1|drivers|constructors)\b/.test(x.q) && /\b(champion\w*|title)\b/.test(x.q) && !/grand prix/.test(x.q);
  const race = /\b(grand prix|gp)\b/.test(x.q) && !/\b(moto ?gp|motorcycle|formula (2|3|e)|f2|f3|indycar|horse|cycling)\b/.test(x.q);
  if (!champion && !race) return null;
  if (/\b(pole|qualifying|fastest lap|podium|finish(ed)? (second|third|\d)|points finish)\b/.test(x.q)) return unsettled("only race and championship winners are read for Formula One");
  const year = finalYear(x);
  if (!year) return unsettled("say which season is meant");

  const races: any[] = (await getJson(get, `${API}/${year}.json?limit=40`)).MRData.RaceTable.Races;
  if (!races.length) return unsettled(`no ${year} Formula One calendar is published`);

  if (champion) {
    const constructors = /\bconstructors?\b/.test(x.q);
    const end = races.at(-1).date as string;
    if (end >= today) return unsettled(`the ${year} season ends on ${end}; the championship is not settled here before then`);
    const url = `${API}/${year}/${constructors ? "constructorstandings" : "driverstandings"}.json`;
    const list = (await getJson(get, url)).MRData.StandingsTable.StandingsLists[0];
    const rows: any[] = list?.[constructors ? "ConstructorStandings" : "DriverStandings"] ?? [];
    if (!rows[0] || Number(list.round) < races.length) return unsettled(`the final ${year} standings are not published`);
    const name = (r: any) => (constructors ? r.Constructor.name : driver(r.Driver));
    const winner = name(rows[0]);
    const event = `the ${year} Formula One ${constructors ? "Constructors'" : "Drivers'"} Championship`;
    return answerFrom(
      x,
      {
        event,
        winner,
        others: rows.slice(1).map(name),
        figure: `${rows[0].points} points, ${rows[0].wins} wins${rows[1] ? `; ${name(rows[1])} second on ${rows[1].points}` : ""}`,
        date: end,
        url,
        confidence: 0.97,
      },
      today,
    );
  }

  const q = ` ${x.q.replace(/\bgp\b/g, "grand prix")} `;
  const found = races.filter((r) => q.includes(` ${fold(r.raceName)} `));
  const byDay = found.length ? found : x.day ? races.filter((r) => r.date === x.day) : [];
  if (byDay.length !== 1) return unsettled(`no single race on the ${year} calendar matches the question`, [{ url: `${API}/${year}.json`, date: "", detail: `${year} calendar` }]);
  const meeting = byDay[0];
  const sprint = /\bsprint\b/.test(x.q);
  const url = `${API}/${year}/${meeting.round}/${sprint ? "sprint" : "results"}.json`;
  const held = (await getJson(get, url)).MRData.RaceTable.Races[0];
  const rows: any[] = held?.[sprint ? "SprintResults" : "Results"] ?? [];
  const name = `the ${year} ${meeting.raceName}${sprint ? " sprint" : ""}`;
  if (!rows[0]) return unsettled(`no classification is published for ${name} (race date ${meeting.date})`);
  const team = rows[0].Constructor.name;
  return answerFrom(
    x,
    {
      event: name,
      winner: driver(rows[0].Driver),
      aliases: [team],
      others: [...rows.slice(1).map((r) => driver(r.Driver)), ...new Set<string>(rows.map((r) => r.Constructor.name).filter((n) => n !== team))],
      figure: `${team}, ${rows[0].laps} laps${rows[0].Time ? `, ${rows[0].Time.time}` : ""}${rows[1] ? `; ahead of ${driver(rows[1].Driver)}` : ""}`,
      date: sprint ? (meeting.Sprint?.date ?? meeting.date) : meeting.date,
      url,
      confidence: 0.97,
    },
    today,
  );
}
