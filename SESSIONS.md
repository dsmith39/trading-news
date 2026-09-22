# Session log

What has been built, why it was built that way, and what went wrong on the road
there. Newest session first.

**This file is maintained by hand and must be updated with every change** — see
[CLAUDE.md](CLAUDE.md#the-session-log). An entry is worth writing when it
records a decision, a constraint, or a defect; a typo fix is not worth an entry.

---

## Session 4 — 22 September 2026

### Floors and ceilings

Asked for support and resistance. The console had the session levels already —
yesterday's range, the overnight range, the first hour, the day's average price
— and those answer the next hour and nothing past it. On 21 September the index
ran 2.96% and left every one of them far below; between the price and thin air
there was nothing on screen at all.

`feed/levels.mjs` finds the other kind, from sixty days of hourly bars:

- **Swing pivots**, a bar whose high beats every bar three either side, then
  clustered — a price turned at five times is one level, not five.
- **Strength** from touches, recency (halving over 30 days) and whether it has
  been *both* a floor and a ceiling, which is the one that matters.
- **Round numbers**, aimed at about a third of a per cent apart. The first
  attempt aimed at "a nice number near the price" and produced 31,000 / 32,000
  / 33,000 for the Nasdaq — true and useless. A round number that has also been
  tested merges with the cluster and gets stronger.

Three rules, all of them load-bearing:

- **A price touched once is not a level**, it is a coincidence with a price
  attached.
- **Nothing is projected.** The Nasdaq is at its highest in sixty days, so
  there are no swing ceilings above it, and the panel says *nothing above it on
  the record* in those words. Drawing a ceiling above an all-time high would be
  inventing data in the one place someone would act on it.
- **Distance is capped** against how far this market has actually ranged, not a
  number picked in advance.

**The ranking was wrong first time and the screenshot caught it.** Ranked by
strength alone, the Nasdaq's floors were four levels between 3.6% and 4.6%
away — all genuinely strong, 12 to 20 touches each — while today's average
price 0.8% below did not make the list. Nobody trades against a wall that far
off. Relevance is now strength discounted by distance *measured in normal
days*, reusing the day-shape yardstick so "far" means the same thing in a calm
week and a violent one. Floors now read: today's average price (1.2 days), the
first hour's high (1.7), the overnight high (2.9), then the 18-touch wall
(6.0) — which is worth knowing about precisely because it is where a stop
belongs.

The same distance figure is printed for the reader: *"245 away · 0.79% · 1.2
normal days"*. Points alone say nothing until you know what a normal day is.

Worked out **once a session**, cached in `history.json` and carried forward —
sixty days of hourly bars for sixteen markets is 1.6MB and 5.3 seconds, and
levels built from two months of trading do not move between ten-minute
refreshes. Verified: the second local run logs "reusing today's" and skips the
fetch entirely.

### The wire was holding four copies of everything

Found while checking whether any of this had been deployed — it had not, and
looking at the live page instead turned this up. Present in `main`, so it has
been live for two sessions.

`pollFeed()` re-reads `feed.json` whenever its timestamp changes, every ten
minutes on AWS, and hands the whole wire to `ingest()`, which pushed all of it
unconditionally. On a page left open:

```
after 1 refresh:   116 entries, 116 distinct,  "8 stories in four hours"
after 4 refreshes: 220 entries,  55 distinct,  "32 stories in four hours"
```

Two consequences. The count on screen was wrong and climbing. And the
220-entry cap, which truncates by timestamp, began evicting genuinely older
headlines to make room for duplicate copies of recent ones — so a four-hour
window quietly became about two pulls of real news.

**The composite score survived it untouched**, at +18 through all four
refreshes, because every story duplicated equally and a weighted mean does not
notice. That is why it lasted: the number everyone watches was right, and only
the count beside it was wrong.

`ingest()` now skips a key the wire already holds, using the same 60-character
key the feed dedupes with. Keeping the **first** sighting rather than the
latest is deliberate — it is when we actually saw the story, the same rule
`feed/history.mjs` measures forward returns from. A side effect worth having:
a headline's `id` is now stable across refreshes, so an expanded News story
stays expanded when the feed updates, which PR #3 fixed for the two-second
redraw and never for the ten-minute one.

Verified with the test that found it (116/116 distinct and a steady count
across four refreshes) and with a second one proving genuinely new headlines
still arrive and still do not double.

### The thing this exposed about the checks

The page has **no automated coverage beyond "does it parse"**. All four
behavioural checks test modules. This bug was in plain sight on every screen
for two sessions and no check in the repository could have caught it, because
none of them can run the page. `CLAUDE.md` now says so, and says a page change
is not verified until it has been driven in a browser.

### A correction to the last entry

The source-cap entry claimed the live wire went from **17 sources to 39**. The
17 came from a simulation over recorded rows, not from a live pull, so it was
not a like-for-like comparison. Measured properly: the live **uncapped** pull
carries 28 sources; the **capped** pull carries 36. Still a real gain, smaller
than stated.

### A plain-English bug the same screenshot exposed

The rates factor printed **"the US borrowing rate −0.70% (hurts)"** on a day
falling yields were the best thing happening to the Nasdaq. The score was right
(+16, correctly positive); the words said the opposite of it.

`driverPush()` labelled off the *sign of the driver* — `tnx: -1` means "this
going up is bad here" — rather than off what the move was actually doing. It
now reads "(helping)", "(hurting)" or "(barely moving)" from `sign × pct`, the
same quantity that feeds the score.

That is the third time this session that a thing which passed every assertion
read wrong on screen. The assertions test what the code computes; only looking
at it tests what it says.


### Reading the news better

Asked how to make the app read the news better. The first finding was that the
tool was better than its own headline number claimed. "One headline in eight"
was measured over the whole wire, and three quarters of the wire is ex-dividend
reminders, insider sales of 1,400 shares and "He Has Four IRAs and One RMD" —
filler that *should* score zero. The number that matters is coverage among
headlines that reach this market, and it was 41%, not 12%.

A filler filter was written and thrown away. Seven rules caught 12% of the wire
and moved coverage 19% → 21% while costing real headlines ("Intel surges 12%",
"Nasdaq Futures Spike 1.1%"). Measuring it was what killed it.

What did work, measured on 1,118 recorded headlines and then on a live pull:

| | relevant share of the wire | of those, readable |
|---|---|---|
| before | 26% | 41% |
| after | **51%** | **62%** |

**One story, one vote.** The dedupe key is built from the title, and
aggregators append the publisher. The old stripper wanted a capitalised name
with no dot and only ran on Google News feeds, so these were three stories:

```
- Reuters        wallstsetforhigheropenasaistocksriseoilslidesreuters
- reuters.com    wallstsetforhigheropenasaistocksriseoilslidesreuterscom
By Reuters       wallstsetforhigheropenasaistocksriseoilslidesbyreuters
```

One syndicated Reuters piece voted four times in a weighted average while an
exclusive voted once. 44 duplicate stories collapse; the live wire now carries
zero. Deliberately conservative in the other direction — *"CATL develops
US-specific battery despite trade restrictions – report"* keeps its dash.

**No source is allowed to be the wire.** The biggest single win, and it touches
no scoring at all. Yahoo Finance and Nasdaq were 67% of everything carried, at
16% and 8% readable; because the wire is capped at 120 and sorted by recency,
their volume crowded everyone else out.

```
cap    relevant to NQ   readable   distinct sources
none        40 (33%)       55%           17
  25        50 (42%)       54%           22
  15        60 (50%)       55%           28
  12        68 (57%)       56%           33
```

The readable *rate* barely moves; what changes is how much of the wire is about
this market at all. Capped at 15 rather than 12 to leave room for a source
genuinely carrying a story on a busy day. The live pull went from 17 sources to
39.

**The everyday price verbs**, which the lexicon had skipped entirely — it knew
*surge, soar, plunge, crater* and not *rise, gain, fall, slip*. Three attempts:

1. A plain verb list took coverage 41% → 53% and brought "AI **gains**'
   distribution", "3 Reasons to Buy Nvidia in the **Fall**", "SpaceX **Gains**
   Nasdaq-100 Weight" and "Despite The Tech **Selloff**" with it.
2. Requiring a market word *before* the verb killed all four and gave 49%.
3. A trailing-word guard on every verb — meant to catch "gains significance" —
   also threw away "Stock Skyrocketed **Today**" and "Futures Rise **as** yields
   sit at 5%". Reverted to the guard on "gains" alone, which is the only verb
   that also means *acquires*. Final: **46%**, with every false positive at
   zero and no legitimate reading lost.

Bare "higher" and "lower" are not in the list at all. They are adjectives far
more often than verbs, and "Stocks To Watch As Higher Treasury Yields" is about
yields.

**A headline is clauses, and they can disagree.** Writing the test for the
verbs turned up a defect older than any of this: *"Equity Markets Fall
Intraday; Treasury Yields Jump"* scored **−5**. Both halves are bearish for the
Nasdaq, but "jump" is in the equity word list, so the yields clause scored the
*shares* side as a rally and the two halves nearly cancelled. The equity list
now reads only the clauses that are not about a macro price, and the macro list
only the ones that are. That headline now scores −48. Split on commas and
semicolons alone: "as", "after" and "amid" also join clauses, and also sit
inside perfectly ordinary ones.

Regression over all 1,118 recorded headlines: 37 newly readable, and exactly
**one sign flip** — "Stocks Decline, 10-Year Treasury Yield Touches 5% Amid Oil
Surge" from +6 to −36, which is the same clause bug being corrected.

### What is still unread, and why it is not a lexicon problem

The 54% that remains is mostly not lexicon-shaped: corporate actions ("Amazon
taps the UK bond market to fund its AI buildout"), index mechanics ("SpaceX
Nasdaq-100 reweighting fuels passive demand" — that is forced buying, and no
keyword will ever catch it), and opinion headlines that correctly score zero
("Is It Too Late To Buy Microsoft Stock After Its Summer Run?").


### Two ways to put a model in front of the wire

Both were asked for, and they are genuinely different things.

**Ask Claude → "Score the news for me"** costs nothing and changes no
invariant. The Brief app already built prompts; this one carries the numbered
wire and asks for a JSON array back, which a box under it takes. The News
panel and the score then use those readings and say so on every headline, with
what the word list made of it alongside.

Two design decisions in it matter more than the plumbing:

- **A reading belongs to the market it was asked about.** `ai.market` is
  checked before any reading is used, so a set pasted for the Nasdaq is invisible
  when crude is selected. Reusing them would rebuild exactly the inverted record
  the per-market scoring work removed a session ago.
- **The lexicon's reading is still shown.** Every AI-scored headline says what
  the word list said too, including when that was 0 and why. Replacing one
  number with another and showing only the new one is how a tool stops being
  auditable.

Verified in a browser end to end: prompt numbered, 60 readings pasted, news
factor +10 → −72, composite +18 → −9, gold untouched at +30.

**In the feed** (`feed/model-score.mjs`, `ScorerApiKey` in `stack.yaml`) is the
one that costs an invariant, so the trade is written down rather than assumed.
`CLAUDE.md` said *the score is not AI* for three reasons — auditable,
reproducible, and no credential anywhere in the stack — and turning this on
costs all three. The invariant has been rewritten to say what is actually true
now rather than quietly left wrong.

Three things keep it defensible:

- **Only headlines nobody has scored before.** The record already tracks what
  it has seen, so a pull reads two or three new stories rather than 120. That
  is ~$10/month against ~$290 for scoring the whole wire every pull.
- **Both readings are recorded** — `score`/`ms` for the lexicon, `ai` for the
  model. `report(hist, h, "ai")` scores the model against the same forward
  returns, and **deliberately skips a row with no model reading rather than
  falling back to the lexicon**, because falling back would score the lexicon
  and print it as the model's track record. That is the same failure shape as
  every other one in this log.
- **It fails soft, always.** Verified with a deliberately invalid key: logs
  `! model scorer skipped — 401 …`, returns `{}`, does not throw, feed
  unaffected.

The SDK import is dynamic rather than top-of-file, so a clean checkout with no
key still runs `npm run feed` with no dependency at all — the property the rest
of the feed is built around. The Lambda zip grows 3.3MB → 6.1MB because the
package ships either way.

**Not verified: the success path.** There is no Anthropic credential in this
environment, and spending someone else's money to test is not mine to decide.
The request shape follows the current API reference (adaptive thinking by
default on Opus 5, `output_config.effort` for a bulk classifier, `cache_control`
on the stable system prompt, `stop_reason: "refusal"` checked before reading
content); the failure paths are tested and the feed cannot be taken down by it.
**Somebody should run one pull with a real key before trusting it.**

The stack change is written but **not deployed** — a credential in the stack is
an infrastructure change, which in this repo means a deliberate `./aws/deploy.sh`
with a change set read line by line, never a merge. Leaving `ScorerApiKey`
empty changes nothing.


---

## Session 3 — 21 September 2026

Four things the day-shape work surfaced but did not fix. Taken in order of how
much everything else depends on them.

### 1. The scoreboard was flattering the scorer

The mechanism built last session specifically to keep the tool honest was the
least honest thing in the repository. `npm run score:report` against the live
history said:

```
240m   62.6% hit rate   spread +0.242%
```

which reads like an edge. It was not one:

| | |
|---|---|
| "always say up" over the same rows | **78.2%** — the scorer was behind a stopped clock |
| bullish readings, minus the market's own drift | **−0.040%** — they underperformed doing nothing |
| "155 readings" | **60 headlines**, one row per market, on markets correlating 0.84 |
| rows from a single day | **1,035 of 1,146** |

69% of the readings were bullish and the market rose 0.51% over four hours. The
hit rate was measuring that. The spread survived only because the bearish
readings were worse still, which on one day is noise.

The pooled **spread is the one figure that is fair by construction** — the
drift cancels out of a difference of two means — and it was the only one being
presented as trustworthy. Everything beside it needed a baseline. `report()`
now carries:

- `drift`, the mean return of every row over that horizon: what doing nothing got
- `alwaysUp`, the share of rows that rose: the stopped clock the hit rate must beat
- `bullExcess` / `bearExcess`, the averages net of drift
- `headlines` and `days` — distinct, not rows
- `byDay`, the spread computed inside each day, which removes that day's drift
  entirely rather than on average, and shows how much the answer moves about
- `enough`, false below 20 days and 200 headlines

The CLI now prints "THE SCORER IS BEHIND THE STOPPED CLOCK" in those words when
it is, and "NOT ENOUGH TO SAY ANYTHING YET" with the counts when the sample is
thin. Both currently fire.

**Days, not headlines, are the unit that accumulates evidence.** Everything seen
on one day shares that day's drift. That is why the threshold is stated in days
first and why `byDay` exists at all — twelve readings on one enormous session
look like twelve observations to any pooled statistic and are closer to one.

Nine new assertions in `tools/check-history.mjs`, every one of which fails
against the old `report()`. The central one builds a market that only ever rises
and a scorer that alternates bullish and bearish regardless: the stopped clock
scores a perfect 100%, the raw bullish average is positive, and the spread is
still exactly zero. That is the shape of the thing the old report could not
distinguish from an edge.

### 2. One headline was one number, for sixteen markets

`scoreAll()` attached a single score to every market a headline reached. That
score was written from the Nasdaq's point of view — `tariff` at −36 is a
statement about the Nasdaq — so *"Wall St futures rise as AI stocks rally,
crude prices fall"* was recorded as **+28 against the crude tape**.

The fix was already half-written. `drivers` in `feed/instruments.mjs` has
declared since the first session that `+1` means *this series going up is good
for this instrument*. It just was not being used for anything except the rates
and mood factors.

Now `scoreHeadline()` keeps the equity and macro halves apart and tags the
macro half with **which price the headline is about** (`tnx`, `cl`, `gc`,
`dxy`, `vx`). `marketScore()` converts the lexicon's Nasdaq-view magnitude into
any market's view using that market's own sign:

| headline | Nasdaq | crude | gold | dollar-yen |
|---|---|---|---|---|
| Oil prices tumble back below $100 | +22 | **−22** | — | — |
| Treasury yields ease as borrowing costs tumble | +62 | — | +62 | **−62** |
| Nvidia raises guidance, cites strong demand | +100 | **0** | — | — |

Three rules make it safe:

- **A market with no declared view on a price scores zero**, not the Nasdaq's
  opinion. Inheriting another market's view is precisely how the record filled
  with inverted readings, and a silent wrong sign is worse than a silent gap.
- **A price is trivially good for itself.** Crude declares no `cl` driver
  because "crude moves crude" is not worth writing down — `driverSignFor()`
  supplies the +1, and without that line an oil headline read as nothing at all
  for the oil market.
- **The equity half only applies to markets that hold companies.** A new
  `equities: true` flag on the five index futures; currencies and commodities
  read the macro half alone. `giants: true` could not do this job — it means
  "holds the US megacaps", which the Nikkei does not.

`history.json` rows gain `ms` (the reading per market) and `subject`.
`forwardReturns()` prefers `ms[market]` and falls back to `score`, so rows
written before this still read.

**The larger finding: `touches()` could not see what the scorer now could.**

The two headlines above that explained a 2.96% day reached **no market at
all**. "yields" is in nobody's topic list, and nobody wants it in all sixteen
of them. A headline about a price now reaches every market that declared a view
on that price, which is a rule rather than a list. Over the 1,084 recorded
headlines:

- 20 that scored but attached to nothing now attach to the markets that care —
  including `+62 Treasury yields ease as global borrowing costs tumble`,
  reaching 14 markets
- 4 sign flips, every one of them crude, every one of them the bug above
- market attachments rose 1,255 → 1,977, which the new report counts honestly
  because it counts distinct headlines and days rather than rows

The News panel and the Brief now show the selected market's reading rather than
the Nasdaq's, and say so in words when a story reads the opposite way for the
market you are looking at.

Twenty-two assertions added. One existing assertion had to be rewritten rather
than fixed: `"dow" does not match inside "down"` used the headline *"Stocks
down as yields jump"*, which now legitimately reaches the Dow through yields
and so proved nothing about substrings. Changed to a headline naming no price
at all. **A passing test whose premise has moved is worse than no test** — it
reports on something other than what it claims.


### 3. The day-shape reading had no scoreboard

Re-derivable from Yahoo on demand is not the same as tracked. It now keeps its
own record, in the shape the repository already uses for the scorer: **inputs
stored, outcomes derived**.

`history.json` gains `ds` — one row per market per session, holding the gap,
the typical day it was measured against, the band and the previous close. How
the day finished is worked out from the price track whenever asked, so "an
outsized day" can be redefined later without re-collecting anything.

Three rules, each of which would otherwise flatter the reading:

- **Only in the 8:00–9:30am window**, which is where the calibration was
  measured. A reading logged at 2:00pm is the day's travel rather than its gap.
- **The first pull in that window wins.** The feed runs every ten minutes, so
  nine pulls see it; letting the last one overwrite would record a gap that had
  spent ninety minutes drifting towards the answer.
- **An unfinished session is left out, not counted as calm.** If the last price
  on record for a day is still inside the pre-open window, there is no outcome
  yet. Counting it as "not a big day" would make every session the feed stopped
  watching look quiet.

The previous close is stored *with the reading* rather than looked up later,
so the outcome cannot drift onto a different reference price.

`npm run dayshape:study -- --live` prints it beside the shipped calibration —
a back-test on public bars and the tool's own score on its own readings,
measuring the same thing from opposite ends. A real divergence between them
would be a finding. It currently prints "no finished sessions yet", which is
the honest answer, plus the reason.


### 4. The most important setting had no feedback

The README has always said of the "what is the market worried about?" switch:
*set it wrong and half the tool is inverted*. It was a dropdown with a
paragraph under it and no way to tell.

The record can answer it. Every score in `history.json` is written in the
"growth" regime — the feed calls `scoreAll()` without one — so a **negative
macro spread means the tape has been paying the opposite of what the lexicon
expects**, which is what "inflation" means.

The part that makes it a check rather than a detector is the control. If the
**equity** channel is also inverted, the word list is wrong rather than the
regime, and flipping the switch would paper over a real defect. So the verdict
is withheld unless the two channels disagree, and it says which case it is in.

It runs in the feed, not the page: answering it means reading a history file
that is now a couple of megabytes. The verdict rides along in `feed.json` as
half a dozen numbers, and Settings shows it under the switch — green when the
record agrees, amber when it does not, grey with the shortfall when there is
not enough yet. `npm run score:report` prints the working.

### The bug the fourth item found in the first

Writing the regime test meant building twenty days of synthetic history, which
is how this surfaced: **`ENOUGH_DAYS` was 20 against an `HL_DAYS` of 14.**
Headlines are dropped after fourteen calendar days, the feed runs on weekdays
only, so the report could see at most ten trading days — and a threshold of
twenty could never be met, however long the thing ran.

It would have read as caution. "Not enough to say anything yet" forever, from a
tool that was accumulating plenty. That is a worse failure than the one it was
introduced to fix, because it is invisible: a check that always says the modest
thing looks like a careful check.

`HL_DAYS` is now 30 (about 21 trading days, ~2MB of headlines at the observed
360 a day and 261 bytes each) and `ENOUGH_DAYS` is 15. The assertion added
checks the *relationship* rather than the numbers, so the next person to change
either one gets told:

```js
ok("the sample threshold is reachable within retention",
   ENOUGH_DAYS < Math.floor(HL_DAYS * 5 / 7), ...);
```

### Traps found this round

- **A threshold is not free-standing.** See above. Any limit expressed in days
  is bounded by what retention keeps, and the two live in different constants
  fifty lines apart.
- **A passing test whose premise has moved is worse than no test.** `"dow" does
  not match inside "down"` used the headline *"Stocks down as yields jump"*.
  Once a yields headline legitimately reached the Dow, the assertion still
  passed — while testing nothing about substrings at all.
- **Nesting a panel inside a `.note` div silently restyles it.** The regime
  verdict rendered as small grey body text because `row()` wraps its third
  argument in `.note`. Caught only by looking at the screenshot; the assertion
  that the text was present passed either way. Second time this session that
  "the element exists" and "the element reads correctly" came apart.
- **Instrumentation must not reorder the product.** The regime check needs the
  history *before* `feed.json` is written, and the Lambda deliberately writes
  `feed.json` first so nothing about the record can fail the feed. Resolved by
  reading the record once, using it for both, and keeping every failure path
  between them non-fatal — a bad read still refuses to start a new history over
  an unreadable one.

### Where this leaves things

Four scoreboards now, all of them refusing to say anything yet, all of them
saying why and how far off they are: the scorer's spread, the day-shape
reading, the regime check, and the sample counts underneath all three. That is
the intended state. The tool has been collecting for three days.

The one item from the list that was not taken: **the lexicon still reads about
one headline in eight.** That is a design conversation — "the score is not AI"
is a deliberate invariant — rather than a defect to fix.


---

## Session 2 — 21 September 2026

The Nasdaq gained 2.96% and the console said nothing about it beforehand. This
session works out what was knowable at 9:00 am, ships the reading that says it,
and fixes the scorer defect the day exposed.

### What happened, from the tool's own record

`history.json` had the whole thing. At 09:20 ET, ten minutes before the cash
open:

| | |
|---|---|
| Nasdaq | +1.07% (S&P +0.67%, so NQ leading by 0.40pp) |
| Bitcoin | **+4.95%** — the move started around 04:40 ET |
| Crude | −3.28% |
| 10-year yield | −0.62%, breaking under 5.00% at 08:40 |
| Fear gauge | **+0.34%** |

Every twenty-four-hour market pointed the same way. The one that did not was
the VIX — and the VIX is what the score's "how brave the market feels" factor
reads. It is a cash-session index, so before the bell it is yesterday's number.
The composite at 09:20 was around +15: below `minScore`, verdict "no clear
signal". The tool was not wrong so much as not asked the right question.

### What the six factors cannot answer

Every one of them is a reading of the moment, on a −100…+100 direction scale.
Not one says anything about the **size** of the day being walked into. The only
thing in the console that speaks to size at all is the "it has already moved
more than was priced in" gate — which fires after the move, to say you are
late. There was nothing that fired before it.

### The study, and the result that shaped the feature

Two years of hourly bars, 454 Nasdaq sessions (Apr 2024 – Sep 2026), reading
taken at 9:00 am ET from the 8:00 am bar's close. `npm run dayshape:study`
re-derives all of it.

**Direction from 9:00 am is not predictable.** Correlation of the overnight gap
with the 9:00 am → close move: −0.036. Bitcoin's overnight move: 0.005. Crude:
−0.007. Nothing. After a big gap up the rest of the day averaged **−0.40%** and
was positive 49% of the time — a coin flip with a losing mean.

**The size of the day is.** Normalise the gap by what the market has actually
been moving (`z` = gap ÷ mean absolute daily move over the previous twenty
sessions) and the sort holds:

| band | n | finished >1.5% either way | up | down | 9am→close |
|---|---|---|---|---|---|
| every session | 454 | 21% | 9% | 11% | −0.04% |
| \|z\| 0–0.5 | 240 | 12% | 5% | 7% | +0.05% |
| \|z\| 0.5–1 | 128 | 23% | 11% | 12% | +0.01% |
| \|z\| ≥ 1 | 86 | **42%** | 17% | 24% | −0.37% |
| …of those, gap up | 51 | 33% | **29%** | 4% | −0.40% |
| …of those, gap down | 35 | 54% | 0% | **54%** | −0.32% |

Today's z was **1.66** at 09:20 (gap +1.07%, typical 0.65%). It finished 4.6×
a typical day.

The raw gap in percent does **not** work — bucketing by unnormalised gap size
gave a much weaker sort, because 1% means something different in a calm week
and a violent one. Dividing by the trailing twenty sessions is what makes one
threshold portable, and it is the whole reason the feed now pulls daily bars.

### What shipped

**A day-shape reading** (`feed/dayshape.mjs`, plus a byte-identical block in
the page). It reports the gap as a multiple of a normal day, sorts it into
ordinary / livelier / outsized, and quotes the table above.

Four decisions in it are the point of the thing:

- **It is not a seventh factor.** Folding a range predictor into a score that
  means direction would make the score loudest on exactly the days it knows
  least about the way. It sits in its own panel, outside the composite.
- **The track record is quoted only between 8:00 and 9:30 am**, the window it
  was measured in. Overnight the gap is still forming; after the bell the same
  number is the day's travel rather than its gap, and quoting 9:00 am odds
  against a day that is half over would be describing the past as a forecast.
- **The panel says outright that this is a bad moment to buy.** In as many
  words: the average move from 9:00 am to the close after a start like this was
  −0.40%, so someone who read it as a signal lost money on average. A panel
  showing "+1% gap, 3× lift" and nothing else reads as a buy recommendation to
  everybody including its author.
- **No reading without a measurement.** A market whose daily bars did not come
  back gets no `typical`, so the panel and the header chip do not appear at
  all. Verified in a browser against a feed with the field stripped, a feed
  carrying it for one other market, and no feed at all.

**A scorer defect the day exposed.** Three of the headlines that explained the
rally were scored *negative*:

```
-30  Treasury yields ease as global borrowing costs tumble
-46  U.S. Treasury yields ease on crude pull-back; rate hike bets stay
-30  Oil prices tumble back below $100 per barrel
```

`LEX_EQ` matches `tumble|plunge|slump|sinks|craters` with no idea what is
falling. When the thing falling is a yield or a barrel of oil, that is bullish
for a long-duration index, and the lexicon read it upside down on the exact
headlines that mattered most.

The fix is a subject guard in the shared scorer block: a headline that names a
macro price (`yields`, `treasury`, `borrowing costs`, `oil`, `crude`, `dollar`,
`gold`…) and names nothing equity at all (`stock`, `shares`, `nasdaq`, `index`,
`earnings`…) has its equity channel silenced. Plus the missing mirror of
`yields surge`: `yields ease|fall|drop|retreat` at +46, and `borrowing costs
ease|fall` at +40.

Deliberately, the guard sends a headline to **no reading rather than the right
reading**. A 0 in this tool means "no phrase matched, judge it yourself", which
is a far better place to land than confidently inverted. After the fix:

```
+62  Treasury yields ease as global borrowing costs tumble
+77  Stock Market Today: Dow Rallies 450 Points As Oil Prices, Treasury Yields Fall
  0  Oil prices tumble back below $100 per barrel
-30  Nasdaq 100 Forecast: NDX slumps on AI warning     (unchanged — correctly bearish)
-30  Oracle's Co-CEOs… but Stock Plunges 50%           (unchanged — correctly bearish)
```

### Traps found this round

- **Today's bar poisons the yardstick.** `typical` is the mean absolute daily
  move over the previous twenty sessions, and Yahoo's daily series includes
  today's unfinished bar. Leaving it in divides the gap by an average that
  already contains the outsized day being measured — so the loudest days read
  quietest, and the reading fails precisely when it is needed. `dailyCloses()`
  drops it, and `tools/check-dayshape.mjs` builds a 40-bar series ending in a
  10% spike and asserts the spike cannot set the yardstick it is judged
  against. Same shape as the forward-return rules in `feed/history.mjs`: the
  error that flatters is the error to write a test for.
- **Day-of-month is not a date.** `etOf()` returns `{min, day}` and `levelsFrom()`
  compares `day` to tell today from yesterday, which is fine across two days of
  five-minute bars. Daily bars span three months, where two bars share a day
  number — so the "is this today's bar" test needed a full ET date. Added
  `etDate()` rather than widening `etOf()`, because `levelsFrom()` is correct as
  it stands and did not need touching.
- **Two Yahoo sequences in one `Promise.all` is not politeness.** `marketData()`
  spaces its calls 220 ms apart because the chart endpoint rate-limits. Putting
  `typicals()` in the same `Promise.all` would have halved that gap against the
  same host. It runs after instead: 5.2 s of wall clock for sixteen symbols,
  against a 90-second function timeout and a ~20 s run.
- **The drift check needed a list, not a sibling.** A second shared block meant
  either a near-copy of `check-scorer.mjs` or one script taking a list.
  `tools/check-shared.mjs` takes a list and covers both.

### Verified, not assumed

The CI checks prove things parse, and none of the above would have been caught
by them. So, in a real browser (Playwright, Chromium) against the live
`feed.json` from the site, with the clock pinned to both 08:45 and 15:36 ET:

- the panel renders in both phases with the right copy, and quotes the odds in
  the pre-open one only
- the header ticker grows a `DAY 4.6× normal` chip
- no reading, no panel and no chip when `typical` is missing, partial, or the
  feed is absent entirely — and no console errors in any of those
- `npm run dayshape:study` reproduces every shipped constant exactly

The only failing request in the browser is Google Fonts, blocked by this
sandbox's TLS proxy. Pre-existing and unrelated.

One thing the screenshot caught that the assertions did not: the `DAY 4.7x
normal` chip was appended after `SCORE`, at the end of a ticker that overflows
its bar at 1280px — so the one element whose entire job is to be unmissable was
off the right-hand edge. It now goes first, before the Nasdaq's own price.
Asserting that an element exists is not the same as checking it can be seen,
and only the picture showed the difference.

### Still open

- **The score is one number for sixteen markets.** The lexicon is NQ-centric —
  `tariff` at −36 is a statement about the Nasdaq — but a headline's score is
  attached unchanged to every market it touches. "Oil prices tumble" scoring
  bullish would be right for NQ and backwards for crude. That is why the oil
  direction patterns were *not* added and the guard just silences instead: the
  fix is a per-market sign, not more words in the list.
- **Nothing measures the day-shape reading yet.** It is not written to
  `history.json`, so there is no scoreboard on it the way there is on the
  scorer. The calibration is re-derivable on demand, which is not the same
  thing as being tracked live.
- The reading is calibrated on the Nasdaq and shown for all sixteen markets.
  `npm run dayshape:study <market>` will derive another market's table; none
  has been shipped.

---

## Session 1 — 18 September 2026

Built the whole thing, from empty repository to a live site on a custom domain
with CI.

### What it is

A single-file browser "OS" for trading Nasdaq-100 futures off news, scheduled
catalysts and sentiment, backed by a scheduled Lambda that pulls free feeds.
Live at **https://nq.nightowltradinggroup.com**.

### The work, in order

| Commit | What |
|---|---|
| `fe37c8f` | The OS: eight apps, a six-factor scoring engine, a rule-generated economic calendar, and a free-feed fetcher (1,902 lines) |
| `5fffe97` | AWS deployment — S3 + CloudFront + a scheduled Lambda — and the OS learned to read its own `feed.json` |
| `b4da7d6` | Vendored `@aws-sdk/client-s3` rather than trusting the runtime to bundle it |
| `072f697` | Only pass analyst parameters when a key is supplied |
| `69015bb` | Custom domain behind one flag, with zone and certificate discovery |
| `2998c1b` | Replaced the Claude-backed Analyst with a prompt builder, removing the API key, the public endpoint and all per-question cost |
| `ee24e47` | Deploy from GitHub Actions via OIDC instead of by hand |
| `90c7556` | Keep the AWS account id out of public Actions logs |
| `83bd345` | Accept GitHub's immutable-id OIDC subject claim |
| `e76862c` | Grant `lambda:GetFunctionConfiguration` to the deploy role |
| `8f91949` | Stop mixing real and simulated session levels; fix the vendoring |
| `61165b0` | Distinct phone and tablet shells, not a scaled-down desktop (548 lines) |
| `b8312ab` | A pull-request check, and deploy from `main` |
| `1970e94` | `CLAUDE.md` — conventions and traps (PR #1) |
| `2564253` | Plain English across every screen (PR #2, 594 lines) |
| `40941e3` | Keep an expanded News headline expanded — state held in the DOM was wiped by the two-second redraw (PR #3) |
| `02e4024` | This log, and the rule in `CLAUDE.md` to keep it updated (PR #4) |
| `PR #5` | Correcting this table, which recorded two PRs as open and was wrong within the minute |
| `9e3210a` | Read sixteen markets, not one — futures, FX, crypto, single stocks — plus options expected-move, and one shared Lambda packager (PR #6) |
| `PR #7` | The console reads them: market picker, driver-based factors, news weighted by how much it could read, options panel |

### Decisions worth remembering

- **Static site plus a scheduled function**, not a server. No load balancer, no
  NAT gateway, no database, nothing running between pulls. That shape is why it
  costs effectively nothing rather than the $3–5/month a small instance would.
- **No model in the stack.** The Analyst was replaced by a Brief app that
  assembles a prompt you paste into Claude yourself. That removed an API key, a
  public Function URL, a shared secret and every per-question cost, and left the
  stack with no credential and nothing accepting input from the internet.
- **The scoring engine is not AI**, deliberately. A keyword lexicon and a
  weighted sum are auditable and reproducible; you can click any headline and
  see which patterns fired.
- **A dedicated CI role, not the account's shared one.** The existing
  `Github-Actions` role enumerates buckets belonging to other projects, and
  `PutRolePolicy` replaces a policy wholesale — one bad edit would have broken
  unrelated deploys.
- **Content and infrastructure deploy differently.** Actions ships the page and
  the function code; `aws/deploy.sh` owns the stack. That split is what keeps
  the CI role as small as it is.

### Defects found, and how

Five of the six were only visible in production or from outside the code.

| Defect | How it was found |
|---|---|
| OIDC trust never matched — GitHub sends immutable-id subjects | CloudTrail. The role, provider and audience all read correct |
| `aws lambda wait function-updated` needs `GetFunctionConfiguration`, not `GetFunction` | A deploy that died *after* `update-function-code` had succeeded |
| `npm` walks up for a `package.json`, so vendoring silently installed to the repo root | Lambda `CodeSize` of 5,125 bytes — the step itself passed |
| Live feed merged over simulated levels, so a real price was measured against an invented VWAP while the bar read LIVE | A deploy that happened to land at 00:32 ET, when VWAP does not exist |
| A level above the price displayed its distance as negative | Reading the rendered output |
| A verdict that could not fund one contract said "sit it out", as though the market were shut | Same |

The fourth is the one that mattered: session structure weights VWAP more than
anything else it looks at, so the score was partly reading fiction. In daylight
it would have looked fine.

### Reading more than one market

The scorer's own numbers made the case: on 58 live headlines, **54 scored zero**
and two of the four that scored were wrong-signed. The news factor carried the
largest weight (24%) while reading almost nothing. Two of its misses were BOJ
stories — which matter to the Nasdaq through the yen carry trade, so the fault
was never that Japan is irrelevant, it was that a keyword list reads words and
not sentences. "Stocks rise, yen weakens as BOJ split-vote hike tempers hawkish"
scored −46 on `hike` and `hawkish` alone.

`feed/instruments.mjs` now declares sixteen markets and, for each, a `drivers`
map saying which series move it and in which direction: a weaker yen lifts the
Nikkei, a weaker dollar lifts crude and bitcoin, rising yields press the Nasdaq.
That is what lets one engine serve several markets rather than one.

Options come from **CBOE's free delayed endpoint**. Yahoo's options API now
returns `Invalid Crumb` — an anti-scraping gate — and was rejected as a
load-bearing dependency for that reason; its chart endpoint is unaffected. Each
chain yields the at-the-money straddle, which is the move the market is paying
for. Two expiries are reported for two different questions: the one dated today
answers "how much further before the close", the next one out answers "is this
already priced", which is the one worth asking of a headline.

### One engine, sixteen markets

The console now reads whichever market is picked, and the factor model is built
from each instrument's `drivers` map rather than hardcoded to the Nasdaq. What
that produces is per-market rather than relabelled: the Nikkei's rates factor
reads "the yen (up = weaker yen) +0.44% (helps) · the US borrowing rate +1.07%
(hurts)" and explains the carry trade underneath, while the euro drops the mood
and company factors entirely because it has neither a volatility driver nor a
partner market. Weights re-spread to sum to one whenever a factor is dropped or
scaled, so losing an input cannot quietly shrink every score.

**The news factor's weight now scales with how much of the wire it could
actually read.** Measured on the live feed it falls to 4% for the Nikkei, crude,
gold and crypto — where it scored almost nothing — and holds its full 24% for
the euro, where it read well. Counting silence as "neutral" was letting the
largest-weighted input speak with authority it had not earned.

### Options, and the one question they answer cheaply

The at-the-money straddle is what the market charges to be wrong about
direction, so it is the move being paid for. Comparing it with what has already
happened answers "is this news already in the price?".

The first version of that gate was wrong and the numbers caught it. It compared
the day's move against the straddle expiring **today** — which prices only the
minutes still left and decays toward zero, so it fired on four of sixteen
markets and would have fired nearly every afternoon. Against the forward expiry
it behaves: Tesla at 1.49% against ±2.04% priced correctly stops firing, while
the Nasdaq at 1.06% against ±0.68% correctly still does. Comparing like with
like was the whole fix.

### Giving the score a scoreboard

The lexicon had never been measured. Every weight in the composite, and the
lexicon itself, was an opinion; a live sample showed **54 of 58 headlines
scoring zero** and two of the four scored ones pointing the wrong way. Coverage
weighting (last round) stopped that silence from speaking with authority it had
not earned, but it did not answer whether the readings that *do* fire are worth
anything. Nothing in the project could answer that, because nothing kept a
record.

It does now. Each pull appends to `history.json`:

- one row of every instrument's price at that moment, and
- any headline not seen before, with its score, channel, impact, entity and the
  markets it reaches.

**Forward returns are not stored.** They are derived from the price track by
`feed/history.mjs` whenever asked. That was the design decision worth making:
the obvious shape — write a row now, come back later and fill in its 15/60/240
minute returns — needs back-fill logic, leaves rows half-written between pulls,
and freezes the horizons on the day it is written. Deriving them instead means
a new horizon can be asked of a month of data already collected, and no row is
ever in a partial state. `npm run score:report` prints the result.

Two rules in that file exist to stop the measurement flattering the thing it
measures, and both are easy to get wrong in the direction that looks good:

- **The entry is when we saw it, not when it was published.** Google News hands
  back stories up to twelve hours old. Measuring from the publisher's timestamp
  would credit the scorer with moves that had finished before it read a word.
  The published timestamp is still recorded, but only to show how stale the wire
  was.
- **A horizon with no price near it stays blank.** The feed runs weekdays only,
  so a four-hour return on a Friday afternoon headline has no honest answer
  until Monday. Reaching for the nearest available bar would make the scorer
  look best exactly where it knows least. Tolerance is 25 minutes past the
  target — one pull interval and a half — and beyond that the reading is absent,
  not zero.

First live pull, recorded rather than observed: **14 of 116 headlines scored**,
12%. Consistent with the earlier sample, and now it is a number the repo keeps
rather than one somebody noticed once.

### Two copies of the scorer, and a check that they stay identical

The Lambda could not record a score, because `scoreHeadline` and its lexicon
lived only inside `os/index.html`. The page is one file with no build step and
no imports — that is an invariant, it is what makes it run as an Artifact, on
AWS and from any static server — so the feed cannot import from it and the page
cannot import from the feed. Two copies were unavoidable.

Two copies of anything drift, and this pair drifting is a particularly nasty
defect: the recorded track record silently becomes a measurement of something
the page no longer does, with no trace in the diff and none at runtime. So both
copies are wrapped in markers, and `tools/check-scorer.mjs` fails CI if the
bytes between them differ. Verified by changing one weight from -42 to -41 and
watching it name the line.

The alternative considered and rejected: generate the page's block from
`feed/score.mjs` at deploy time. That is a build step, and the invariant is
worth more than the duplication costs.

### The first behavioural checks in the repo

`tools/check-history.mjs` is the first thing here that runs code rather than
parsing it. The justification is narrow and worth stating: the previous entry in
this log ends with "the CI checks prove things **parse** — not one of the defects
above would have been caught by them", and the forward-return bookkeeping fails
in exactly that invisible way. It checks that a repeated headline is logged once,
that the entry price comes from the pull that saw it, that a gap in the price
track produces an absent reading rather than a zero, that retention trims, and
that a corrupt history file starts a fresh one instead of propagating.

It caught its own author: the first version asserted every reading in the
fixture was +1%, which failed because the fixture quoted two markets and only
one of them moved. The check was wrong, not the code — but a fixture that quotes
one market says what it means.

### Infrastructure

`FeedRole` gained `s3:GetObject` and `s3:PutObject` on `history.json` — the file
is read back and rewritten each pull. Still no wildcard: the feed function can
touch exactly two objects in the bucket and can delete neither. This is a stack
change, so it needs a deliberate deploy; the CI role cannot make it, by design.

`aws/package-feed.sh` gained `score.mjs` and `history.mjs`. That list having one
home is what made this a one-line change rather than the trap it was last round.

### The stack change, and the drift it exposed

`FeedRole` now carries `s3:GetObject` and `s3:PutObject` on `history.json`,
deployed by change set `history-json-grant` — stack `UPDATE_COMPLETE`, live
policy confirmed by reading it back.

The change set was worth more than the change. Only `FeedRole` should have
moved. It listed five resources:

| Resource | Why |
|---|---|
| `FeedRole` | the intended change |
| `GithubDeployRole` | **drift** — see below |
| `FeedFunction` | its `Role` is `!GetAtt FeedRole.Arn`, and CloudFormation cannot prove an unchanging ARN in advance |
| `FeedSchedulerRule`, `FeedSchedulerPermission` | same reason, one link further down the chain |

**The deployed template was 896 bytes behind the repository's.** Two fixes from
earlier this session — the dual OIDC subject patterns, and
`lambda:GetFunctionConfiguration` — were live on the IAM role but had never
reached CloudFormation. They had been applied straight to IAM. Reading the role
showed both; reading the stack's record of the role showed neither.

That is the same shape as the OIDC trap itself: a thing that reads correct from
the angle you happen to look from. Nothing was broken by it — the repository
template carries both fixes, so any `./aws/deploy.sh` would have been correct —
but a stack rollback, or an update computed from the stack's own recorded
template, would have quietly reverted both and produced exactly the OIDC failure
that cost a CloudTrail investigation last time. This update reconciled it: the
template and the live role now agree.

The other thing a change set buys here is the answer to the one dangerous
question about this stack: `FeedFunction` has a placeholder `ZipFile` in the
template, and the real package is pushed afterwards by `deploy.yml`. A stack
update that re-applied `Code` would blank the feed function until the next
merge. The change set showed only `Properties.Role` under `FeedFunction`, and
`CodeSha256` was captured before the execute and compared after — identical,
`3,314,117` bytes, `LastModified` unchanged. Never update this stack without
that check.

Also verified after the update, because the change set marked the scheduler
permission `Replacement: Conditional`: the rule is still `ENABLED` on
`cron(0/10 * ? * MON-FRI *)`, still targets the function, and the function's
resource policy still lets EventBridge invoke it.

### Three defects the scoreboard found in its first hour

Merging #8 shipped the collector, and it started reporting on itself
immediately. Every one of these was invisible until the feed began writing
scores down, and two of them were older than #8 — they simply had no
consequence while `touches()` only filtered a list on screen.

**1. S3 answers a missing object with AccessDenied, not NoSuchKey.** The first
live invocation logged:

```
history not updated — AccessDenied: ... is not authorized to perform:
s3:ListBucket on resource "arn:aws:s3:::nq-trading-os-site-471112617315"
```

That is deliberate S3 behaviour: without `s3:ListBucket` on the bucket, a
request for an object that is not there is refused rather than reported
missing, so existence cannot be probed. This role deliberately cannot list the
bucket, so the first-run branch — which keys off `NoSuchKey` — could never fire.

The tempting fix, treating `AccessDenied` as "no history yet", is the dangerous
one: the moment a permission regressed it would silently start a new record
over the old one, every ten minutes, and the log line would read like a
successful first run. So the function now fails closed — anything but
`NoSuchKey` stops with "refusing to start a new history over the old one" — and
`deploy.sh` creates the empty file, being the one place with credentials wide
enough to do it. The live object was seeded the same way. Granting
`s3:ListBucket` would also have worked and was rejected: it widens the role to
read every key in the bucket to buy back an error code, and it leaves the
destructive failure mode in place.

**2. Topic words matched as substrings.** `touches()` used
`text.includes(topic)`, so the topic `"ai"` matched inside **ch·ai·rman** and
the first recorded pull tagged *"Best Buy's Chairman Emeritus Sells 300,000
Shares"* as Nvidia and Microsoft news. `"dow"` matched inside "down";
Tesla's `"ev"` matched "however", "level", "revenue", "seven", "development".
A large share of the wire was being attributed to the wrong markets.

Now matched on word boundaries with an optional plural, as `topicHit()` inside
the shared scorer block — so the drift check covers it in both copies.

**3. A megacap story reached every future, including crude and gold.** The rule
was `entity && kind === "future"`, and `kind: "future"` is also crude, gold and
the Nikkei. Nvidia earnings were being recorded as touching the gold tape. The
four US index futures now carry `giants: true` in `feed/instruments.mjs` — the
page's own registry already had that flag — and both copies of `touches()` use
it.

The first pull collected under the broken matcher was discarded rather than
kept: a record whose attributions are known wrong is worse than a shorter one.

The lesson is the one this project keeps relearning from a different angle.
Parsing proves nothing; the defects here only ever appear when something real
runs. What was new this time is that the instrumentation found its own bugs
within an hour of going live, which is the argument for having built it.

### Traps found this round

- **The Lambda package's file list lived in two places.** `core.mjs` gained an
  import; `deploy.sh` and the workflow each copied three named files. The zip
  would have shipped without a module it imports, and nothing would have caught
  it — `node --check` does not resolve imports. There is now one packager,
  `aws/package-feed.sh`, used by the deploy, the workflow and a new CI step that
  builds the package and imports it. Verified by building the old three-file
  package and watching it fail on the missing module.
- **Two instrument keys can share a symbol** — `usdjpy` the instrument and `jpy`
  the context series are the same tape. Fetching per key made 21 calls for 19
  symbols; it now fetches per symbol and fans out.

### Also worth knowing

- **Status does not belong in this log.** The entry above originally listed two
  pull requests as "open" and was wrong within the minute, because they were
  merged immediately after. A log records what happened and what was learned;
  what is currently open belongs in the pull request list, which maintains
  itself. Write entries that stay true.
- A commit was nearly lost. The plain-English rewrite sat on a branch that had
  been declared safe to delete; a re-check before deleting found it. "I verified
  this earlier" has a shelf life when something else can still write to what you
  verified.
- The CI checks prove things **parse**. Not one of the defects above would have
  been caught by them.

### State at end of session

- Live on the custom domain, feed refreshing every 10 minutes on weekdays
- `main` is default and deploys; PRs gated by `check.yml`
- One CloudFormation stack in `us-east-1`, effectively $0/month
- The stack grants the feed function `history.json`; collection starts with the
  first pull after the new function code ships. The scorer's spread means
  nothing until a few hundred scored headlines have resolved — days, not hours
- The account's shared `Github-Actions` role also fixed for immutable-id claims
- 19 commits, the last four through the pull request flow, all deploys verified
  against the live site rather than trusted from a green check
- **Needs a human:** merged branches await deletion — this environment's git
  proxy blocks ref deletion, and the GitHub tooling available here has no
  delete-branch call
