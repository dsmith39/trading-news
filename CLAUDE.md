# NQ Trading OS — working notes

A windowed desktop for trading Nasdaq-100 futures off news, scheduled catalysts
and sentiment. Live at **https://nq.nightowltradinggroup.com**.

## The session log

[SESSIONS.md](SESSIONS.md) records what has been built, why it was built that
way, and what went wrong getting there.

**Update it as part of every change to the codebase or the project — in the same
commit, not afterwards.** A change is not finished until its entry exists. This
applies to infrastructure, configuration and process changes too, not only code:
several of the costliest problems here lived in an IAM policy and a workflow
file, not in the repository's source.

An entry records what changed, why, the commit or PR, and anything learned that
the diff does not show — a constraint discovered, a failure and its cause, a
decision and the option it beat. Skip it only for changes that teach nothing, a
typo fix being the clear case.

The reason is concrete: every defect in this project so far was invisible from
the code and cost a failed deploy to find. Written down they cost nothing to
avoid; undocumented they get rediscovered by whoever comes next, including a
later session of Claude with no memory of this one.

## Branching

Feature branches off `main`, merged by pull request. **Do not commit directly to
`main`** — it is what deploys. `check.yml` gates every PR.

```bash
git checkout main && git pull
git checkout -b <type>/<short-name>
# ... work ...
git push -u origin <type>/<short-name>   # then open a PR into main
```

## What deploys, and what does not

| Change | How it ships |
|---|---|
| `os/index.html`, `feed/**`, `aws/lambda/**` | merge to `main` → `deploy.yml` |
| `aws/stack.yaml` (infrastructure) | a deliberate `./aws/deploy.sh` run |

The `ScorerApiKey` parameter in `aws/stack.yaml` is the only thing that puts a
credential in this stack, and it is empty by default. Supplying it is an
infrastructure change and therefore a `./aws/deploy.sh` run with a change set
read line by line — never a merge.

That split is why the CI role is tiny: it can replace the page, update and invoke
the feed function, invalidate one distribution, and read one stack's outputs.
Nothing else. A stack change needs credentials Actions does not have.

## Layout

```
os/index.html          the entire OS - one file, no build step, no dependencies
feed/core.mjs          RSS parsing, quote pulls, session-level derivation
feed/sources.mjs       source registry and endpoints
feed/instruments.mjs   the sixteen markets, and what drives each of them
feed/score.mjs         the headline scorer - a second copy of the page's block
feed/dayshape.mjs      the pre-open size reading - also a second copy of a page block
feed/dayshape-study.mjs  local CLI -> where that reading's numbers come from
feed/levels.mjs        floors and ceilings from sixty days of hourly bars
feed/model-score.mjs   optional: read the wire with a model instead of the word list
feed/history.mjs       the track record: prices in, forward returns and day shapes out
feed/fetch-news.mjs    local CLI -> data/feed.json + data/history.json
feed/score-report.mjs  local CLI -> what the scorer has been worth
aws/stack.yaml         S3 + CloudFront + DNS + scheduled Lambda + CI role
aws/deploy.sh          one-command infrastructure deploy
aws/package-feed.sh    the Lambda zip's file list, in one place
aws/lambda/feed/       the scheduled fetcher (shares everything in feed/)
tools/                 the checks check.yml runs
```

## Checking your work

Before pushing:

```bash
node -e 'const fs=require("fs");const m=fs.readFileSync("os/index.html","utf8").match(/<script>([\s\S]*)<\/script>/);fs.writeFileSync("/tmp/os.js",m[1])' && node --check /tmp/os.js
node --check feed/core.mjs && node --check aws/lambda/feed/index.mjs
bash -n aws/deploy.sh
node tools/check-shared.mjs    # the page's copies of the shared blocks still match
node tools/check-history.mjs   # the forward-return bookkeeping still holds
node tools/check-dayshape.mjs  # the day-shape reading still refuses to flatter itself
node tools/check-levels.mjs    # floors and ceilings are still found rather than invented
npm run serve      # drop a data/feed.json beside os/ and it behaves as deployed
```

**Nothing in `os/index.html` is covered beyond parsing.** The four checks in
`tools/` all test modules; the page's own runtime behaviour has no automated
coverage at all, which is how the wire spent two sessions quietly holding four
copies of every headline. Until that changes, a page change is not verified
until it has been driven in a browser.

`check.yml` runs exactly these. Most of them prove things **parse** — they do not
catch runtime or environment behaviour, which is where every real defect here has
come from. The four in `tools/` are the exceptions and the only behavioural
checks in the repo: they guard the places where being wrong leaves no trace — a
shared block that has drifted out of step with the page, a forward return
measured from the wrong moment, a day-shape reading sized against a yardstick
that already knows how the day went, and a ceiling invented above a market that
has never traded there. Add to them rather than starting a framework.

A change to the page that touches a shared block is easiest to get right by
editing the module and copying the block over wholesale, rather than typing the
same edit twice — `check-shared.mjs` compares them byte for byte and will not
forgive a stray space.

## Invariants worth keeping

- **Never present simulated data as real.** The tape is a random walk until a
  snapshot loads. A live feed that cannot compute a level (VWAP and the initial
  balance do not exist before the cash session) must leave it absent rather than
  fall back to a seeded value — the structure factor weights VWAP heavily, and a
  real price measured against an invented one is worse than no reading.
- **A measurement may not flatter the thing it measures.** The forward-return
  log records the entry at the moment the feed *saw* a headline, not the time
  the publisher stamped on it, and leaves a horizon blank when no price sits
  near it. Both rules cost readings. Both exist because breaking either makes
  the scorer look better than it is, and a scoreboard that cheats is worse than
  no scoreboard.
- **Size and direction are different questions, and must not share a number.**
  The six factors score direction. The day-shape reading scores how far today is
  likely to travel, and the evidence says it carries essentially no directional
  information at all (gap against rest-of-day correlates −0.04). It therefore
  sits outside the composite, and the panel states outright that the average
  move after an outsized gap up was a loss. Folding it in would make the score
  loudest on exactly the days it knows least about the way.
- **One headline is not one number.** A story about a price is good news for
  some markets and bad for others; `drivers` in `feed/instruments.mjs` carries
  the sign, and `marketScore()` converts the lexicon's Nasdaq-centric magnitude
  into whichever market is being asked about. A market that declares no view on
  a price reads zero for it rather than inheriting the Nasdaq's — never fall
  back to another market's opinion, which is how the record fills with
  confidently inverted readings.
- **A measurement needs its baseline printed next to it.** A hit rate means
  nothing without the stopped clock ("up, always") beside it, and an average
  return means nothing without the market's own drift beside it. Both were
  missing, and both made the scorer look like it worked on a day when
  everything went up. The spread is the exception: drift cancels out of a
  difference of two means, so it is fair without help.
- **A threshold that cannot be met is a broken check, not a careful one.**
  `ENOUGH_DAYS` was briefly 20 against a 14-day headline retention, which meant
  the report would say "not enough yet" forever however long the feed ran.
  Retention bounds it: `HL_DAYS` calendar days is about five-sevenths that many
  trading days. `check-history.mjs` asserts the relationship, not the numbers.
- **A level is found, never projected.** Floors and ceilings come from prices
  the market has actually been turned back at, plus round numbers, and nothing
  else. When a market is at its highest in sixty days there is genuinely nothing
  above it, and the page says so — drawing a ceiling above an all-time high
  would be inventing data in the one place a trader would act on it.
- **The score is not AI by default, and a model is never the only reading.**
  Headline sentiment is a keyword lexicon split into a rates channel and a risk
  channel; the composite is a weighted sum. That stays true out of the box: with
  no key set nothing calls anything, the stack holds no credential, and every
  score is reproducible from this repository alone.
  There are now two ways to put a model in front of the wire, and both keep the
  lexicon running underneath. The Brief app's **"Score the news for me"** builds
  a prompt you paste into Claude yourself and paste the answer back — no key, no
  call, and the readings are filed against the market they were asked about
  because "oil falls" does not transfer from the Nasdaq to crude. Setting
  `ANTHROPIC_API_KEY` on the feed function turns on `feed/model-score.mjs`,
  which reads only the headlines the record has not seen before.
  **Whichever runs, both readings are recorded** (`score`/`ms` for the lexicon,
  `ai` for the model) so `npm run score:report -- --ai` can score the model
  against the same forward returns. Never let a model reading silently replace
  a lexicon one in the record — the point is to be able to tell which is better,
  and `forwardReturns(hist, h, "ai")` deliberately *skips* a row with no model
  reading rather than falling back, because falling back would score the lexicon
  and report it as the model's track record.
- **The model is allowed to say "no trade"**, and most of the day it should.
  Gates override direction entirely.
- **One file, three runtimes.** `os/index.html` must work as a published
  artifact, on AWS serving its own `feed.json`, and from any static server.

## AWS

Region `us-east-1`, stack `nq-trading-os`, account-scoped resources all prefixed
`nq-trading-os-`. Feeds refresh every 10 minutes on weekdays via EventBridge.
Cost is effectively zero — it is inside the perpetual free tiers.

## Traps already paid for

- **OIDC subject claims.** GitHub issues this repo's token as
  `repo:owner@<ownerid>/name@<repoid>:ref:...`, not `repo:owner/name:ref:...`.
  Trust policies must match both shapes. CloudTrail carries the real claim; the
  role and provider look correct either way, so reading them tells you nothing.
- **`npm` walks up for `package.json`.** This repo has one at its root, so
  installing into a subdirectory without its own manifest silently installs to
  the root and ships an incomplete zip.
- **`aws lambda wait function-updated`** polls `lambda:GetFunctionConfiguration`,
  which is a different action from `lambda:GetFunction`.
- **ACM certificates for CloudFront must live in `us-east-1`**, whatever region
  the rest of the stack is in.
- **S3 answers a missing object with `AccessDenied`, not `NoSuchKey`**, when the
  caller cannot list the bucket — and the feed role deliberately cannot. So "not
  there" and "not allowed" arrive identically. Never resolve that ambiguity in
  favour of "not there": `deploy.sh` creates `history.json` and the function
  refuses to start a new record over an unreadable one.
- **A headline is clauses, and they can disagree.** "Equity Markets Fall
  Intraday; Treasury Yields Jump" is bearish twice over, and reading the whole
  string at once let "jump" score the shares side as a rally. The equity word
  list reads only the clauses that are not about a macro price; the macro list
  reads only the ones that are. Split on commas and semicolons alone — "as",
  "after" and "amid" join clauses but also sit inside perfectly ordinary ones.
- **A word for a price moving has another sense, and usually a commoner one.**
  "Gains" means acquires, "fall" is a season, "higher" is an adjective, and
  "selloff" appears in opinion pieces about buying. Every price verb in the
  lexicon fires only with a market named before it, and "gains" additionally
  needs a number or a clause end after it. Widening that guard to every verb
  was tried and was worse: it threw away "Stock Skyrocketed Today".
- **The page re-ingests the whole wire on every feed refresh.** `pollFeed()`
  calls `loadSnapshot()` whenever `feed.json`'s timestamp changes, and that
  hands all ~116 headlines back to `ingest()`. Without a dedupe on the way in,
  a page left open held a copy per refresh — 220 entries and 55 distinct
  headlines after four, a news factor claiming "32 stories in four hours" when
  there were 8, and older headlines evicted by the 220-cap to make room for
  duplicates of recent ones. The composite survived it, because everything
  duplicated equally and a weighted mean does not notice, which is exactly why
  nobody saw it for two sessions. `ingest()` now skips a key the wire already
  holds and keeps the FIRST sighting.
- **Topic words match whole words, not substrings.** `"ai"` inside "chairman"
  and `"dow"` inside "down" mis-attributed a large share of the wire before
  `topicHit()` existed. Anything matching headline text belongs in the shared
  scorer block, where the drift check can see it.
- **A yardstick must not contain the thing it measures.** "A typical day" is the
  mean absolute daily move over the previous twenty sessions, and Yahoo's daily
  series includes today's unfinished bar. Leaving it in divides an outsized gap
  by an average that already contains it, so the reading goes quiet exactly when
  it should fire. `dailyCloses()` drops today's bar; `check-dayshape.mjs` proves
  a 10% spike cannot set the yardstick it is judged against.
- **`etOf()` returns a day-of-month, not a date.** Fine for `levelsFrom()`, which
  only ever compares two adjacent days of five-minute bars. Not fine for three
  months of daily bars, where two bars share a day number — use `etDate()`.
- **Evidence accumulates in days, not readings.** Everything the feed sees on
  one day shares that day's drift, and one headline is recorded once per market
  it reaches — markets that move together, the S&P and the Nasdaq correlating
  0.84 on ten-minute moves. So "155 readings" was 60 headlines on effectively
  one and a half days. Count distinct headlines and distinct New York days
  before believing any number in `report()`.
- **Never update this stack blind — use a change set and read every line of it.**
  Two things hide there. `FeedFunction` carries a placeholder `ZipFile` in the
  template while the real package is pushed afterwards by `deploy.yml`, so an
  update that re-applied `Code` would blank the feed; capture `CodeSha256`
  before and compare it after. And a resource you did not intend to change
  appearing in the list means the deployed template has drifted from this
  repository's — which it had, because two IAM fixes were once applied straight
  to the role and never through CloudFormation. The role read correct; the
  stack's record of it did not.

## Not advice

Decision-support software. Nothing it produces is a recommendation to buy or
sell anything, and the bias score is a weighted opinion, not a backtested edge.
The journal exists so its value can be measured against real trades.
