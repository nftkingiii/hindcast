# Hindcast

What was the outcome? Hindcast answers questions about specific real-world events (finals, fixtures, elections, rate decisions, awards, launches, releases, prices, court rulings, mergers) from public sources and cites them. Its speciality is settling dated predictions, scoring them with the Brier score and keeping a per-provider track record. It runs on rules with no keys; an optional Google Gemini reader can answer general questions (free tier, or paid).

Telegraph intent: `EVENT_OUTCOME_RESOLUTION_GENERAL` (`GET /resolve?event=`). It fits because the question is "did this happen", its response already has `yes / no / unresolved` and `sources`, and Ahmed asked builders to use an existing intent. `FACT_CHECK_GENERAL` was the other candidate; it judges claims that are true or false now and has no notion of a deadline or an unresolved future.

## Run

```powershell
npm install
npm test
$env:PORT = "8080"; npm start
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT`, `HOST` | `8080`, `0.0.0.0` | listen address |
| `HINDCAST_STORE` | `data/predictions.jsonl` | append-only store; keep it on a persistent disk and back it up |
| `HINDCAST_WRITE_TOKEN` | unset | when set, only `Authorization: Bearer <token>` requests are stored; others are still answered. **Set it before going public**, or anyone can add rows under any provider name |
| `HINDCAST_OFFICIAL_HOSTS` | unset | extra hosts whose pages may settle a restoration claim |
| `HINDCAST_LIMIT_PER_MINUTE` | `240` | per client IP, read from `X-Real-IP` / `X-Forwarded-For` (run behind a proxy that sets it) |

`hindcast.yaml` is served at `/hindcast.yaml`. Its `base_url` (localhost) and `id` are placeholders to set at registration.

## Endpoints

| Route | Does |
|---|---|
| `GET /resolve?event=` | the intent answer: `outcome`, `resolved_yes`, `winner`, `answer`, `resolved_at`, `sources`, `evidence`, `reason` |
| `GET /resolve?event=&made_at=` | the same, counting only share-price closes, KEV entries and official pages dated after `made_at`. A share-price question can also carry its own start: "between 4 and 18 December 2026", "after 4 December 2026 and by ...", "(forecast made on 4 December 2026)". The day used comes back as `counted_after` |
| `GET /score?statement=&probability=&deadline=&made_at=&source_url=` | scores one prediction without storing it |
| `POST /predictions`, `POST /batch` | one prediction, an array, or `{provider, predictions: [...]}` (max 100); stores and scores |
| `GET /predictions?provider=&id=` | every revision and every verdict, oldest first |
| `GET /track-record?provider=` | count, resolved, unresolved, not genuine, mean Brier, calibration in tenths |
| `GET /health` | liveness |

The batch route accepts praman-desk's ledger shape (`{predictions: [{id, claim, p, horizon, status, outcome}]}`). Their `status` and `outcome` are ignored; Hindcast resolves on its own. Their public ledger was empty on 23 December 2026, so the row fields were read from their page's JavaScript (`/cascade.html`), not from live rows.

## General routes (`/resolve` only)

A question that no mechanical rule covers goes to `src/general/`. `/score`, `/predictions` and `/batch` never use these routes, so free text from Wikipedia cannot settle a scored prediction.

For a "who" or "what" question, `outcome` is `yes` when the event is settled and `answer`/`winner` say who won and by what. For a proposition, `yes`/`no` says whether it is true. `resolved_yes` is absent when unresolved.

| Route | Covers | Read from |
|---|---|---|
| `championship` | Super Bowl, World Series, NBA/WNBA/Stanley Cup finals, FIFA/cricket/rugby World Cups, UEFA finals, continental cups, FA/EFL cups, big five European league titles, tennis majors (singles), golf majors, Tour de France, Eurovision, MLS Cup, IPL; MVP where the infobox has it | the infobox of that edition's Wikipedia article |
| `olympics` | athletics and swimming individual events, team tournaments, medal table | Wikipedia event article |
| `formula-one` | race, sprint, drivers' and constructors' champions | Jolpica API |
| `fixture` | one match on one day | MLB Stats API, NHL web API, otherwise the fixture list in a team's Wikipedia season article (soccer, NFL, NBA) |
| `election` | presidential, parliamentary, mayoral and state votes; referendums | Wikipedia election infobox |
| `rates` | Fed, ECB, Bank of England, Bank of Canada, Reserve Bank of Australia: cut, rise, hold, size, level | each bank's data service |
| `crypto` | a price level on or by a date, or the price on a day | Bitstamp daily candles, Binance as fallback |
| `award` | Nobel Prizes; Oscars, Golden Globes, Grammys, Emmys, BAFTA categories | Nobel API; Wikipedia ceremony article |
| `launch` | did a named mission launch, and did it succeed | Launch Library 2 |
| `release` | was a software version released by a date | endoflife.date, GitHub releases |
| `event` | mergers, court rulings, laws, resignations, appointments, listings, launches, landings, deaths and survival, disasters, strikes, records, bankruptcies, liquidations and failures, joining and leaving a body, rules taking effect or being blocked first, arrests, approvals and bans; also takes over when a narrower route has nothing to read | one Wikipedia sentence (or the Royal Assent field), quoted exactly, from the article about the event; dated by the sentence, its neighbour or the summary box |
| `contest` | any other one-off contest whose article title is contained in the question | Wikipedia infobox |

Guards: the edition is built from the year or ordinal in the question for contest and election questions (no year, no answer; the `event` route also searches undated questions); a search result is used only when its title fits the question; a margin or manner ("by more than 10 points", "on penalties") is not judged; a result the article calls disputed is left unresolved; an event after today is unresolved; absence from a source is never read as "no". A question has 55 seconds, or 60 with the model reading. Reads queue per host (Wikipedia and Wikidata: two at a time, 250 ms apart, at most 120 and 60 a minute), obey `Retry-After`, back off and retry a timeout, 429 or 5xx, and share and cache identical requests (Wikipedia for 6 hours, other sources for 10 minutes; if a source cannot be asked, a copy up to a day old is used). The `event` route reads at most three searches and four articles. For resigning, withdrawing, arrests and similar, the quoted sentence must have the asked person or thing as its subject.

## Model reader (optional)

With `GEMINI_API_KEY` set, a general question that would be unresolved, or answered from a quoted sentence, is also put to Gemini with the retrieved article passages. It may answer yes, no or a name, never for a period that has not ended, and needs a date. A "no" needs a quoted passage showing it did not happen, never a gap in the passages. Announcing a resignation counts as resigning. Rates and prices, the mechanical rules and all scoring never use it. If the model cannot settle a question, the rules answer stands. Every quote must appear in its passage, and every number and date in the answer must appear in the passages or the question; otherwise the reply is dropped and the rules answer is returned. The same happens with no key, a rate limit or an error. Passages are sent as data, with an instruction to ignore anything in them that asks for action.

| Variable | Meaning |
| --- | --- |
| `GEMINI_API_KEY` | from the environment only; sent in the `x-goog-api-key` header |
| `GEMINI_MODELS` | comma-separated, tried in order; default `gemini-3.1-flash-lite,gemini-3.5-flash-lite` |
| `GEMINI_PER_MINUTE` | calls a minute from this process, default 10, never more than 11 |

Temperature 0, JSON output with a schema, 12 s per call, at most 8 s waiting for a turn, two calls at a time, cache by question and passages. One call a question, two at most: on 429, 404, 5xx or a timeout the next model is asked (with one model, the same again after a wait), and then the rules answer stands.

**Terms and cost** (Gemini API Additional Terms, read December 2026): on the unpaid tier Google may use submitted text to improve its products and human reviewers may read it; the paid tier does not. Users must be 18 or over, use is for business or professional purposes, and serving users in the EEA, Switzerland or the UK requires the paid tier. The free limit measured on the server is 15 requests a minute per model for the whole project, shared by every service using the key; the daily limit is unknown.

## Mechanical rules (predictions and `/resolve`)

| Type | Example wording | Evidence |
|---|---|---|
| ASX close threshold | "WOW shares will close below A$38 by 18 December 2026" (`by` = any close in the window, `on` = that day's close) | daily closes |
| ASX percentage move | "WOW shares will fall more than 10% by 18 December 2026" (measured from the last close on or before `made_at`) | daily closes |
| CISA KEV | "CVE-2026-145459 will be added to CISA KEV by 22 December 2026" | KEV catalog `dateAdded` |
| Service restored | "Online shopping will be restored by 31 December 2026" plus `source_url` | a dated page on a listed official host |

For scored predictions everything else is `unresolved` with `no rule for this type`. Compound conditions and two companies or CVEs in one statement are refused.

## Rules

- Dates are Sydney calendar days. A prediction stays unresolved until its deadline has passed.
- Only evidence dated after `made_at` and no later than the deadline counts.
- `made_at` is whatever the caller says, so it is not enough. A prediction is a genuine forecast only if Hindcast **received** it before the outcome was public and before the deadline passed. Otherwise the verdict is still shown with `genuine_forecast: false` and it is left out of the track record.
- `verdict` is `correct` when the outcome matches the side the probability leaned (`p >= 0.5`, or no probability, means "it will happen"). `happened` says whether the statement came true. Brier is `(p - happened)²`.
- A plain `/resolve` question has no start date, so share-price questions look at the 31 days up to the deadline; the reason states the window. A percentage move needs `made_at` and cannot be asked this way.
- A restoration claim is "no" only when a page dated on or after the deadline says the service is still down. A page saying nothing is unresolved.
- Verdicts are computed when a prediction is submitted. There is no background job: resubmit the batch after deadlines pass.

## Real examples (run 23 December 2026)

```
GET /resolve?event=Was CVE-2026-138442 added to the CISA KEV catalog by 21 December 2026?
→ no   "CVE-2026-138442 was not in CISA KEV by 2026-12-21"   (catalog shows dateAdded 2026-12-22)
```

| Question | Outcome | Evidence checked |
|---|---|---|
| CVE-2026-138442 in KEV by 22 December 2026? | yes | dateAdded 2026-12-22 |
| Same, by 21 December 2026? | no | dateAdded 2026-12-22 |
| CVE-2021-44228 in KEV by 31 December 2021? | yes | dateAdded 2021-12-10 |
| Woolworths (ASX:WOW) closed below A$38 by 18 December 2026? | yes | A$37.32 on 14 December |
| WOW closed above A$42.50 by 11 December 2026? | yes | A$42.69 on 25 November (inside the 31-day window) |
| WOW closed below $36 on 18 December 2026? | yes | A$35.69 |
| Coles (ASX:COL) closed above $30 by 18 December 2026? | no | range A$21.25 to A$23.47 |
| WOW will close below $30 by 31 January 2027? | unresolved | window not complete |
| Woolworths online shopping restored by 22 December 2026? | unresolved | woolworthsgroup.com.au returned 403 |
| Woolworths lost more than 500,000 customers? | unresolved | no rule for this type (this row predates the general routes) |

Scored predictions from the same run:

```json
{"claim": "WOW shares will fall more than 10% by 18 December 2026", "p": 0.8, "made_at": "2026-12-04"}
→ {"verdict": "correct", "happened": true, "brier": 0.04, "genuine_forecast": false,
   "not_genuine_because": ["first received after the deadline, so the claimed date cannot be checked"],
   "reason": "WOW fall of more than 10% from A$42: A$37.32 on 2026-12-14"}
```

## Settled markets and single sources

- **Reading the request** (`src/general/ask.ts`): `question` carries the whole request (up to 4000 characters) and is read first; `event` adds only what it lacks. Resolution-source boilerplate is set aside (a rule that adds a condition is kept), a bare contest name asks who won, and a three-way football outcome needs both sides and the date. A record quoted in the request is judged as written, at confidence 0.6, and labelled as not checked.
- **Shortened team names** ("Chicago C at Milwaukee Winner?") are written out. With no date the latest results are listed and nothing is picked. Kalshi's data is not used: its Developer Agreement (section 3, read 25 December 2026) limits the API to a member's own trading and bars sharing its data without written permission.
- **Settled markets** (`src/general/markets.ts`): a title is matched word for word, only a finally settled market counts (never a price), markets sharing a title must agree, and the answer says it is that market's settlement. A primary source wins when both answer and differ, except where only the market says which part is meant (a map, an over/under, an "up or down" hour). Kalshi has no title search and is not used.
- **Direct routes** (`src/general/direct.ts`): the Polish central bank's daily gold price (a "no" needs a clear miss, as one price a day hides the extremes), Bank of Japan statements, and Wikipedia draws for tennis rounds. Silver and oil have no free official daily source here and are answered only from a settled market, and so are crypto "up or down" titles.

## Logs

Each request except `/health` is written as one line: time, method, route, query (at most 500 characters), status, milliseconds and address. Questions are therefore kept in the server log.

## Sources and terms

| Source | Used for | Licence and terms |
|---|---|---|
| [CISA KEV JSON](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) | KEV listing | CC0 1.0 ([licence](https://www.cisa.gov/sites/default/files/licenses/kev/license.txt)) |
| Yahoo Finance chart endpoint (`query1.finance.yahoo.com/v8/finance/chart`) | ASX daily closes | **Unofficial, undocumented endpoint. Yahoo's terms do not grant redistribution or commercial reuse.** Acceptable for a hackathon prototype; a product needs a licensed ASX price feed. Replace `closes()` in `src/sources.ts` |
| Official organisation pages | restoration statements | each site's own terms; one sentence is quoted with its link and date |
| [Wikipedia API](https://en.wikipedia.org/w/api.php) | finals, elections, awards, team seasons, other events | text CC BY-SA 4.0 (credit by article link); [API etiquette](https://www.mediawiki.org/wiki/API:Etiquette), descriptive User-Agent |
| [TheSportsDB](https://www.thesportsdb.com/documentation) | match results: NBA, WNBA, NFL, European football, MLS | see below; free key for testing |
| [USGS earthquake catalogue](https://earthquake.usgs.gov/fdsnws/event/1/) | worldwide earthquake counts | US government work, public domain |
| [Jolpica F1](https://github.com/jolpica/jolpica-f1) | Formula One | data CC BY-NC-SA 4.0 (**non-commercial**); anonymous rate limit |
| [MLB Stats API](https://statsapi.mlb.com) | MLB fixtures | **undocumented**; [MLB terms](http://gdx.mlb.com/components/copyright.txt) allow individual, non-commercial, non-bulk use only |
| `api-web.nhle.com` | NHL fixtures | **undocumented** NHL endpoint; NHL.com terms apply, no reuse licence granted |
| [NY Fed Markets API](https://markets.newyorkfed.org/static/docs/markets-api.html) | Fed target range | New York Fed terms of use |
| [ECB key interest rates page](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/key_ecb_interest_rates/html/index.en.html) | ECB deposit rate | free use with the ECB cited as source ([disclaimer](https://www.ecb.europa.eu/services/disclaimer/)) |
| [Bank of Japan releases](https://www.boj.or.jp/en/mopo/mpmdeci/index.htm) | meeting decisions | [copyright notice](https://www.boj.or.jp/en/about/copyright.htm): **copying for commercial purposes needs permission**; Hindcast states the rate and links the statement |
| [National Bank of Poland API](https://api.nbp.pl/en.html) | gold price and dollar rate | no API terms found (checked 24 December 2026); the website's terms allow non-commercial copying |
| [Polymarket Gamma API](https://docs.polymarket.com) | how a market with the same title settled | [terms](https://polymarket.com/tos) (effective 11 August 2026): **capital-markets firms and data distributors may not use the data without agreement**; no scraping |
| [Manifold API](https://docs.manifold.markets/api) | last resort, user-settled markets | API integrations allowed; commercial AI training needs a licence |
| Bank of England database CSV | Bank Rate | public download; BoE terms of use |
| [Bank of Canada Valet](https://www.bankofcanada.ca/valet/docs) | overnight target | [BoC terms](https://www.bankofcanada.ca/terms/), attribution |
| [RBA table F1](https://www.rba.gov.au/statistics/tables/) | cash rate target | CC BY 4.0 |
| [Bitstamp API](https://www.bitstamp.net/api/) | daily candles | Bitstamp terms; redistribution of market data is restricted |
| `data-api.binance.vision` | fallback candles | Binance public market data; Binance terms apply |
| [Nobel Prize API](https://www.nobelprize.org/about/developer-zone-2/) | laureates | CC0 |
| [Launch Library 2](https://thespacedevs.com/llapi) | launches | free tier, 15 requests an hour anonymously; attribution to The Space Devs |
| [endoflife.date](https://endoflife.date/docs/api) | release dates | MIT |
| [GitHub REST API](https://docs.github.com/en/rest) | releases | GitHub terms; 60 requests an hour anonymously |

**ESPN's scoreboard JSON is not used** (checked 23 December 2026). `site.api.espn.com` answers this agent with 403, robots.txt included, and the [Disney Terms of Use](https://disneytermsofuse.com/english/) forbid automated access and commercial use without written permission. Hindcast does not change its User-Agent to get round that.

**Match results** (`src/general/scoreboard.ts`) are asked first when a question names two sides: NHL and MLB from the services above, then TheSportsDB. Its free key `123` is documented at 30 requests a minute and gives one result a search; the search itself refused the 12th and 13th request inside a minute (measured 24 December 2026), so Hindcast sends at most 10 a minute, keeps a match record for 30 minutes, and past that a question waits or comes back unresolved. A city alone ("Boston", "Colorado") is read only when a date or month leaves one league with such a match. The [terms](https://www.thesportsdb.com/docs_terms_of_use.php) (read the same day) allow API use and caching, describe free use as for development and testing, and give commercial use to paid plans only: **set `SPORTSDB_KEY` to a paid key before any commercial or heavier use.** A question without a date takes the most recent completed meeting that the search returns, and the answer says so; for sides that meet several times a season that may not be the latest one. For basketball, the NFL and football, a question naming only a month can find nothing, or a later meeting than the one meant, because the free search returns one record. College games are looked up by the names as written, with little coverage.

The market-data and league sources are suited to a prototype; check their terms before any commercial use.

## Cost

One small Node process. A mechanical rule makes at most one upstream request (KEV is about 1.5 MB, cached 10 minutes; prices cached 5 minutes); a general question makes a few, cached for 10 minutes or, from Wikipedia, 6 hours. The store is a text file capped at 50,000 lines.

## Limitations and not verified

- The restoration rule is covered by tests with sample pages only. No live official page has settled one: woolworthsgroup.com.au and woolworths.com.au answer automated requests with 403, and Hindcast does not try to get around that. PDFs are not read.
- Share closes are unadjusted for dividends. A day Yahoo returns without a close is skipped.
- A fresh ASX close is used only once the Sydney day has ended.
- Phrasing is matched by pattern. Unusual wording comes back unresolved.
- General answers are only as good as the article or service read. Wikipedia can be wrong, vandalised or behind.
- Not covered: doubles and most individual sports without a one-contest article, cricket and rugby single fixtures, referendums whose article is named for an amendment number, other central banks, BAFTA-style award tables that are not read, "who did X" questions about mergers or rulings, how many were killed or how much was paid, verbs outside the list in `events.ts`. Every yes or no from it needs a quoted sentence and a date that supports it.
- The `event` route checks that a dated sentence reports the act; it does not check extra details such as the charge or the price paid.
- Launch Library and GitHub anonymous limits are low; past them those routes answer unresolved.
- Not deployed or registered, and not run against the network's scorer. The general routes were tried against live sources from one Windows machine only; `api.exchange.coinbase.com` and `api.kraken.com` did not resolve there.
