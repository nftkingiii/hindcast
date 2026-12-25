import assert from "node:assert/strict";
import { test } from "node:test";
import { compose } from "../src/app.ts";
import { distill } from "../src/general/ask.ts";
import { readQuestion } from "../src/general/question.ts";

test("a bare contest name asks who won, and a question stays as written", () => {
  assert.equal(distill("2024 United States presidential election").text, "Who won the 2024 United States presidential election?");
  assert.equal(distill("Did Argentina win the 2022 FIFA World Cup final?").text, "Did Argentina win the 2022 FIFA World Cup final?");
});

test("context and rules around a question are set aside, unless a rule adds a condition", () => {
  const a = distill("Market: 2024 US presidential election. Will Donald Trump win it? This market resolves YES if AP calls the race. Primary source: AP.");
  assert.equal(a.ask, "Will Donald Trump win it?");
  assert.doesNotMatch(a.text, /resolves|source/i);
  assert.match(distill("Did Labour win the 2024 election? This market resolves YES if Labour wins more than 420 seats.").text, /420 seats/);
});

test("a three-way outcome needs both sides and the date", () => {
  assert.equal(distill("Borussia Dortmund wins this match outright at full time").direct?.happened, null);
  assert.equal(distill("Match: Borussia Dortmund vs Real Madrid on 1 June 2024. Outcome: Real Madrid wins this match outright at full time.").text, "Did Real Madrid beat Borussia Dortmund at full time on 1 June 2024 (soccer)?");
});

test("shortened team names in a market title are written out", () => {
  assert.deepEqual(distill("Chicago C at Milwaukee Winner?").teams, { away: "Chicago Cubs", home: "Milwaukee Brewers" });
  assert.equal(distill("Will Chicago C win the Chicago C at Milwaukee game on October 6, 2025?").text, "Will Chicago Cubs win the Chicago Cubs at Milwaukee Brewers game on October 6, 2025?");
  // two plain cities could be several leagues: not guessed
  assert.equal(distill("Chicago at Milwaukee Winner?").teams, undefined);
});

test("a record quoted in the question is judged and labelled as unchecked", () => {
  const d = distill('Resolve YES if rainfall is above 40 mm. Official record supplied: "Station total: 32.5 mm."').direct!;
  assert.equal(d.happened, false);
  assert.match(d.answer, /^No\. Going only by the record quoted in the question, which was not checked/);
  assert.equal(distill('Did it rain above 40 mm? The record says "a lot of rain fell".').direct, undefined);
});

test("the event name adds only what the question lacks", () => {
  assert.equal(compose("Did Arsenal win?", "Arsenal vs Liverpool, 27 October 2024"), "Did Arsenal win? (Arsenal vs Liverpool, 27 October 2024)");
  assert.equal(compose("Did Arsenal beat Liverpool on 27 October 2024?", "Arsenal Liverpool 2024"), "Did Arsenal beat Liverpool on 27 October 2024?");
  assert.equal(compose("", "2025 World Series"), "2025 World Series");
});

test("a quoted proposition is the one settled when the request also asks who won", () => {
  const a = distill("Who won the popular vote in the 2024 US presidential election, and does 'Kamala Harris wins the popular vote' resolve YES or NO?");
  assert.equal(a.ask, "Kamala Harris wins the popular vote");
  assert.equal(distill('Who won the 2024 election, and why did "Harris wins" trend?').ask, undefined);
});

test("before the end of a year takes in the whole year, and before a year does not", () => {
  const at = (q: string) => { const x = readQuestion(q); return [x.bound, x.day]; };
  assert.deepEqual(at("Did it launch before the end of 2021?"), ["by", "2021-12-31"]);
  assert.deepEqual(at("Did it launch before the end of June 2021?"), ["by", "2021-06-30"]);
  assert.deepEqual(at("Did it launch before 2021?"), ["before", "2021-01-01"]);
  assert.deepEqual(at("Did it launch by the end of 2021?"), ["by", "2021-12-31"]);
});

test("a bare resolution rule is not part of the question, unless it adds a condition", () => {
  assert.equal(distill("Did Webb launch in 2021? Resolves YES on a successful liftoff.").text, "Did Webb launch in 2021?");
  assert.match(distill("Did Labour win in 2024? Resolves YES if they win at least 400 seats.").text, /400 seats/);
});
