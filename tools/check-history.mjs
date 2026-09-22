#!/usr/bin/env node
/**
 * The first thing in this repo that checks behaviour rather than syntax, and it
 * exists because the forward-return bookkeeping can be wrong in ways that leave
 * no trace: a return measured from the publisher's timestamp instead of ours, a
 * gap in the price track quietly filled with the nearest bar, a headline
 * counted once per pull instead of once. Each of those makes the scorer look
 * better than it is, which is the one direction an error here must never go.
 *
 * The report itself turned out to be the worst offender of the lot, which is
 * why the last block below is the longest. A hit rate with no stopped clock
 * beside it, an average return with no drift beside it and a sample counted in
 * correlated rows rather than days all pointed the same way: towards a scorer
 * that looked like it worked on a day when everything went up.
 */
import { appendPull, forwardReturns, report, regimeCheck, EMPTY, HL_DAYS, PX_DAYS,
         ENOUGH_DAYS, ENOUGH_HEADLINES } from "../feed/history.mjs";
import { scoreAll, keyOf, scoreHeadline, scoreFor, touches,
         driverSignFor } from "../feed/score.mjs";
import { byKey } from "../feed/instruments.mjs";
import { publisherOf } from "../feed/core.mjs";

let failed = 0;
const ok = (name, cond, extra) => {
  if (cond) return console.log("  ok   " + name);
  failed++;
  console.error("  FAIL " + name + (extra === undefined ? "" : " — " + JSON.stringify(extra)));
};

const MIN = 60e3, T0 = Date.UTC(2026, 0, 5, 15, 0);           // a Monday, 15:00 UTC
/* Only the Nasdaq is quoted, so every row the report produces is the same
   market and the arithmetic below has one obvious answer. */
const pull = (t, nq) => ({ ts: t, quotes: { nq: { last: nq } } });
const wire = (txt, ts) => [{ txt, src: "Reuters", ts }];

/* --- a headline is recorded once, however many pulls repeat it ------------ */
let h = appendPull(EMPTY, pull(T0, 20000), scoreAll(wire("Fed signals rate cut as inflation cools", T0)));
h = appendPull(h, pull(T0 + 10 * MIN, 20020), scoreAll(wire("Fed signals rate cut as inflation cools", T0)));
ok("two pulls, two price rows", h.px.length === 2, h.px.length);
ok("a repeated headline is logged once", h.hl.length === 1, h.hl.length);
ok("the dedupe key matches the feed's", h.hl[0].k === keyOf("Fed signals rate cut as inflation cools"));
ok("the score is recorded", h.hl[0].score > 0, h.hl[0]);
ok("the markets it reaches are recorded", h.hl[0].mk.includes("nq"), h.hl[0].mk);
ok("appendPull does not mutate its input", EMPTY.px.length === 0 && EMPTY.hl.length === 0);

/* --- the entry is when WE saw it, not when it was stamped ----------------- */
{
  const stale = T0 - 6 * 3600e3;                     // published six hours before the pull
  let g = appendPull(EMPTY, pull(T0, 20000), scoreAll(wire("Nvidia raises guidance, cites strong demand", stale)));
  g = appendPull(g, pull(T0 + 15 * MIN, 20200), []);
  const rows = forwardReturns(g, [15]).filter(r => r.mkt === "nq");
  ok("entry price comes from the pull that saw it", rows[0]?.base === 20000, rows[0]?.base);
  ok("the publisher's timestamp is kept but not used", g.hl[0].ts === stale && g.hl[0].seen === T0);
  ok("the 15-minute return is the move after we saw it",
     Math.abs(rows[0].ret[15] - 1) < 1e-9, rows[0].ret[15]);
}

/* --- a horizon with no price near it stays absent ------------------------- */
{
  let g = appendPull(EMPTY, pull(T0, 20000), scoreAll(wire("Fed signals rate cut as inflation cools", T0)));
  g = appendPull(g, pull(T0 + 15 * MIN, 20100), []);
  g = appendPull(g, pull(T0 + 72 * 3600e3, 21000), []);        // the weekend gap
  const r = forwardReturns(g, [15, 60, 240]).find(x => x.mkt === "nq");
  ok("a horizon with a price reads", Number.isFinite(r.ret[15]), r.ret);
  ok("a horizon across a gap is absent, not zero",
     r.ret[60] === undefined && r.ret[240] === undefined, r.ret);
}

/* --- retention ----------------------------------------------------------- */
{
  let g = appendPull(EMPTY, pull(T0, 20000), scoreAll(wire("Fed signals rate cut as inflation cools", T0)));
  const late = T0 + (HL_DAYS + 1) * 86400e3;
  g = appendPull(g, pull(late, 21000), scoreAll(wire("Tesla plunges after production halt", late)));
  ok("headlines past retention are dropped", g.hl.length === 1 && g.hl[0].txt.startsWith("Tesla"), g.hl.map(r => r.txt));
  const later = T0 + (PX_DAYS + 1) * 86400e3;
  g = appendPull(g, pull(later, 22000), []);
  ok("prices past retention are dropped", g.px.every(r => later - r.t <= PX_DAYS * 86400e3), g.px.length);
}

/* --- a pull with no usable quote leaves no price row --------------------- */
{
  const g = appendPull(EMPTY, { ts: T0, quotes: { nq: { last: null } } }, []);
  ok("a pull with no price writes no price row", g.px.length === 0, g.px);
}

/* --- the report's spread is the difference between the two averages ------ */
{
  let g = appendPull(EMPTY, pull(T0, 20000),
    scoreAll([...wire("Fed signals rate cut as inflation cools", T0),
              ...wire("Tesla plunges after production halt", T0)]));
  g = appendPull(g, pull(T0 + 15 * MIN, 20200), []);
  const r = report(g, [15]);
  const rows = r.rows.filter(x => Number.isFinite(x.ret[15]) && x.score !== 0);
  ok("both a bullish and a bearish read are measured",
     rows.some(x => x.score > 0) && rows.some(x => x.score < 0), rows.map(x => x.score));
  ok("every reading here is the same +1%", rows.every(x => Math.abs(x.ret[15] - 1) < 1e-9));
  ok("so the spread is zero — no edge", Math.abs(r.horizons[15].spread) < 1e-9, r.horizons[15]);
  ok("and the hit rate is the bullish half", Math.abs(r.horizons[15].hit - 0.5) < 1e-9, r.horizons[15].hit);
}

/* --- topics match whole words, and megacaps reach only the indices ------- */
{
  const mk = txt => scoreAll([{ txt, src: "Reuters", ts: T0 }])[0].mk;
  ok("\"ai\" does not match inside \"chairman\"",
     !mk("Best Buy's Chairman Emeritus sells 300,000 shares").length, mk("Best Buy's Chairman Emeritus sells 300,000 shares"));
  /* No macro price named, so the only route to the Dow here would be "dow"
     matching inside "down" - which is the trap this asserts is still shut.
     The original wording said "as yields jump", which now legitimately reaches
     every market with a view on yields, and so proved nothing. */
  ok("\"dow\" does not match inside \"down\"",
     !mk("Stocks down as traders lock in profits").includes("ym"),
     mk("Stocks down as traders lock in profits"));
  ok("\"ev\" does not match inside \"however\" or \"level\"",
     !mk("Revenue however fell at the level of development").includes("tsla"));
  ok("a real topic word still matches", mk("Dow falls 300 points").includes("ym"));
  ok("a plural still matches", mk("Tesla deliveries beat estimates").includes("tsla"));
  ok("a two-word topic still matches", mk("Yen slides as the carry trade unwinds").includes("nkd"));

  const nv = mk("Nvidia raises guidance, cites strong demand");
  ok("a megacap story reaches the indices that hold it",
     ["nq", "es", "rty", "ym"].every(k => nv.includes(k)), nv);
  ok("and not crude, gold or the Nikkei",
     !["cl", "gc", "nkd"].some(k => nv.includes(k)), nv);
}

/* --- the report may not flatter the scorer ------------------------------- */
/* Every assertion here failed against the report as originally written. It
   reported a 62.6% hit rate and a positive spread on live data where "always
   say up" scored 78.2% and the bullish readings underperformed the drift. */
{
  const DAYMS = 86400e3;
  /* A market that only ever rises, and a scorer with no idea which way it is
     going: the readings alternate bullish and bearish regardless. */
  const rise = (n, per) => {
    let g = EMPTY, px = 20000;
    for (let i = 0; i < n; i++) {
      const t = T0 + i * 20 * MIN;
      const bull = i % 2 === 0;
      g = appendPull(g, pull(t, px), scoreAll(wire(
        bull ? "Fed signals rate cut as inflation cools " + i
             : "Tesla plunges after production halt " + i, t)));
      px *= 1 + per / 100;
    }
    g = appendPull(g, pull(T0 + n * 20 * MIN, px), []);
    return g;
  };
  const r = report(rise(12, 0.2), [15]);
  const h = r.horizons[15];

  ok("the drift the market provided is reported", h.drift > 0, h.drift);
  ok("the stopped clock is reported", h.alwaysUp !== null, h.alwaysUp);
  ok("on a market that only rises, \"always say up\" is perfect",
     Math.abs(h.alwaysUp - 1) < 1e-9, h.alwaysUp);
  ok("and it beats a coin-flip scorer", h.alwaysUp > h.hit, [h.alwaysUp, h.hit]);
  ok("the bullish average is reported net of that drift",
     Math.abs(h.bullExcess - (h.bull - h.drift)) < 1e-9, [h.bullExcess, h.bull, h.drift]);
  ok("the bearish average is too",
     Math.abs(h.bearExcess - (h.bear - h.drift)) < 1e-9, [h.bearExcess, h.bear, h.drift]);
  /* The point of the spread: it is the one figure drift cannot inflate. */
  ok("a scorer with no edge has a spread of zero however hard the market rises",
     Math.abs(h.spread) < 1e-9, h.spread);
  ok("even though its raw bullish average is positive", h.bull > 0, h.bull);
}

/* --- the sample is counted in headlines and days, not correlated rows ---- */
{
  /* One megacap headline reaches four index futures, so it writes four rows.
     Counting those as four readings is how 60 headlines became "155" — and the
     four move together, so they are nowhere near four observations. The pulls
     here quote all four, which the single-market helper above deliberately
     does not. */
  const four = (t, v) => ({ ts: t, quotes: { nq: { last: v }, es: { last: v / 4 },
                                             rty: { last: v / 8 }, ym: { last: v * 2 } } });
  let g = appendPull(EMPTY, four(T0, 20000),
    scoreAll(wire("Nvidia raises guidance, cites strong demand", T0)));
  g = appendPull(g, four(T0 + 15 * MIN, 20200), []);
  const h = report(g, [15]).horizons[15];
  ok("one headline reaching four markets writes four rows", h.called === 4, h.called);
  ok("but only one headline", h.headlines === 1, h.headlines);
  ok("and only one day", h.days === 1, h.days);
}
{
  /* Two headlines on two different New York days. */
  const day2 = T0 + 26 * 3600e3;
  let g = appendPull(EMPTY, pull(T0, 20000), scoreAll(wire("Fed signals rate cut as inflation cools", T0)));
  g = appendPull(g, pull(T0 + 15 * MIN, 20200), []);
  g = appendPull(g, pull(day2, 20200), scoreAll(wire("Tesla plunges after production halt", day2)));
  g = appendPull(g, pull(day2 + 15 * MIN, 20100), []);
  const h = report(g, [15]).horizons[15];
  ok("two New York days are counted as two", h.days === 2, h.days);
  ok("a per-day spread needs both a bullish and a bearish read that day",
     h.byDay.length === 0, h.byDay);
}

/* --- and it says so when there is not enough of either ------------------- */
{
  let g = appendPull(EMPTY, pull(T0, 20000),
    scoreAll([...wire("Fed signals rate cut as inflation cools", T0),
              ...wire("Tesla plunges after production halt", T0)]));
  g = appendPull(g, pull(T0 + 15 * MIN, 20200), []);
  const h = report(g, [15]).horizons[15];
  ok("a two-headline, one-day sample is not enough", h.enough === false, h);
  ok("the bar is set in days as well as headlines",
     ENOUGH_DAYS > 1 && ENOUGH_HEADLINES > 1, [ENOUGH_DAYS, ENOUGH_HEADLINES]);
}

/* --- one headline, sixteen markets, and not one number -------------------- */
/* "Oil prices tumble back below $100" was scored -30 and attached unchanged to
   every market it reached. It is good news for an index and bad news for
   crude, and the record carried the index's opinion against the crude tape. */
{
  const read = (txt, key) => {
    const r = scoreHeadline(txt, "normal");
    return scoreFor(r, byKey(key));
  };
  const reaches = txt => {
    const r = scoreHeadline(txt, "normal");
    const t = { txt, entity: r.entity, subject: r.subject };
    return INSTR_KEYS.filter(k => touches(t, byKey(k)));
  };
  const INSTR_KEYS = ["nq","es","rty","ym","nkd","cl","gc","eurusd","usdjpy",
                      "btc","eth","sol","nvda","aapl","msft","tsla"];

  const oil = "Oil prices tumble back below $100 per barrel";
  ok("cheaper oil is good news for the Nasdaq", read(oil, "nq") > 0, read(oil, "nq"));
  ok("and bad news for crude", read(oil, "cl") < 0, read(oil, "cl"));
  ok("the two are equal and opposite", read(oil, "nq") === -read(oil, "cl"),
     [read(oil, "nq"), read(oil, "cl")]);
  ok("it reaches both", reaches(oil).includes("nq") && reaches(oil).includes("cl"), reaches(oil));

  const yld = "Treasury yields ease as global borrowing costs tumble";
  ok("easing yields are good for the Nasdaq", read(yld, "nq") > 0, read(yld, "nq"));
  ok("good for gold too", read(yld, "gc") > 0, read(yld, "gc"));
  ok("and bad for the dollar-yen, which tracks the US-Japan yield gap",
     read(yld, "usdjpy") < 0, read(yld, "usdjpy"));
  ok("it reaches the markets that declared a view on yields",
     reaches(yld).includes("nq") && reaches(yld).includes("usdjpy"), reaches(yld));
  ok("and not the ones that did not", !reaches(yld).includes("sol") && !reaches(yld).includes("cl"),
     reaches(yld));

  /* The equity half of the lexicon is about company performance, so it means
     nothing to a currency or a barrel of oil. */
  const beat = "Nvidia raises guidance, cites strong demand";
  ok("company news scores for an index that holds companies",
     read(beat, "nq") > 0, read(beat, "nq"));
  ok("and for the company itself", read(beat, "nvda") > 0, read(beat, "nvda"));
  ok("but not for crude", read(beat, "cl") === 0, read(beat, "cl"));

  ok("a market that has never said scores nothing rather than guessing",
     driverSignFor(byKey("sol"), "tnx") === null);
  ok("a price is trivially good for itself", driverSignFor(byKey("cl"), "cl") === 1);
  ok("and the Nasdaq's view of it is the opposite",
     driverSignFor(byKey("nq"), "cl") < 0, driverSignFor(byKey("nq"), "cl"));
}

/* --- the per-market reading is what gets recorded and measured ------------ */
{
  const oil = "Oil prices tumble back below $100 per barrel";
  const rec = scoreAll([{ txt: oil, src: "Reuters", ts: T0 }])[0];
  ok("the record carries a reading per market", !!rec.ms, rec.ms);
  ok("the Nasdaq's and crude's disagree", rec.ms.nq === -rec.ms.cl, rec.ms);
  ok("`score` stays the Nasdaq's, for anything that only knows the old shape",
     rec.score === rec.ms.nq, [rec.score, rec.ms.nq]);
  ok("the subject is recorded too", rec.subject === "cl", rec.subject);

  const both = (t, v) => ({ ts: t, quotes: { nq: { last: v }, cl: { last: v } } });
  let g = appendPull(EMPTY, both(T0, 100), scoreAll([{ txt: oil, src: "Reuters", ts: T0 }]));
  g = appendPull(g, both(T0 + 15 * MIN, 101), []);
  const rows = forwardReturns(g, [15]);
  const nqRow = rows.find(r => r.mkt === "nq"), clRow = rows.find(r => r.mkt === "cl");
  ok("the measured row uses this market's reading, not the Nasdaq's",
     nqRow.score === -clRow.score && clRow.score < 0, [nqRow.score, clRow.score]);
  /* Both tapes rose 1% here, so the scorer was right about one and wrong about
     the other - which is the whole point of recording them separately. */
  const rep = report(g, [15]).horizons[15];
  ok("so it counts as one hit and one miss", Math.abs(rep.hit - 0.5) < 1e-9, rep.hit);

  /* A row written before per-market scoring has no `ms` and must still read. */
  const legacy = { v: 1, px: g.px, hl: [{ ...g.hl[0], ms: undefined }] };
  const old = forwardReturns(legacy, [15]);
  ok("a row recorded before this existed falls back to the one score",
     old.every(r => r.score === g.hl[0].score), old.map(r => [r.mkt, r.score]));
}

/* --- a threshold that cannot be met is a broken check, not a careful one -- */
{
  /* Headlines are kept HL_DAYS calendar days and the feed runs on weekdays
     only, so the report can never see more trading days than that allows.
     ENOUGH_DAYS was briefly set to 20 against a 14-day retention, which meant
     "not enough yet" forever however long the thing ran. */
  const reachable = Math.floor(HL_DAYS * 5 / 7);
  ok("the sample threshold is reachable within retention",
     ENOUGH_DAYS < reachable, { ENOUGH_DAYS, HL_DAYS, reachable });
}

/* --- the regime switch, checked against the tape ------------------------- */
{
  const DAYMS = 86400e3;
  const MACRO_UP = "Fed signals rate cut as inflation cools";
  const MACRO_DN = "Inflation accelerates as a hawkish Fed signals a rate hike";
  const EQ_UP = "Nvidia raises guidance, cites strong demand";
  const EQ_DN = "Tesla plunges after production halt";

  /* `macroPays` and `equityPays` are what the tape does after each kind of
     bullish reading: +1 rewards it, -1 punishes it. One headline per pull, each
     with its own price four hours later, so no two share a move. Six of each
     kind a day clears ENOUGH_HEADLINES over ENOUGH_DAYS without the fixture
     having to run for a simulated quarter. */
  const PER_DAY = 6;
  const make = (days, macroPays, equityPays) => {
    let g = EMPTY;
    const start = Date.UTC(2026, 0, 5, 14, 0);          // a Monday, 09:00 ET
    for (let d = 0; d < days; d++) {
      let at = start + d * DAYMS;
      for (let i = 0; i < PER_DAY; i++) {
        const tag = "Day " + d + " item " + i + ": ";
        for (const [txt, pays] of [[tag + MACRO_UP, macroPays], [tag + MACRO_DN, -macroPays],
                                   [tag + EQ_UP, equityPays], [tag + EQ_DN, -equityPays]]) {
          g = appendPull(g, pull(at, 20000), scoreAll(wire(txt, at)));
          g = appendPull(g, pull(at + 240 * MIN, 20000 * (1 + pays * 0.005)), []);
          at += MIN;
        }
      }
    }
    return g;
  };

  const growth = regimeCheck(make(20, +1, +1));
  ok("a tape that pays the word list reads as growth", growth.says === "growth", growth);
  ok("and it had enough to say so", growth.enough === true, [growth.days, growth.headlines]);

  const inverse = regimeCheck(make(20, -1, +1));
  ok("economic news reading backwards while company news does not reads as inverse",
     inverse.says === "inverse", inverse);

  const broken = regimeCheck(make(20, -1, -1));
  ok("both channels backwards is the word list, not the regime", broken.says === null, broken);
  ok("and it says which", /word list/.test(broken.why), broken.why);

  const thin = regimeCheck(make(3, -1, +1));
  ok("three days is not enough to flip the most important setting in the tool",
     thin.says === null, thin);
  ok("and it says how far off it is", /days/.test(thin.why), thin.why);
}

/* --- one story, one vote --------------------------------------------------- */
/* Aggregators append the publisher to the title. The dedupe key is built from
   the title, so " - Reuters", " - reuters.com" and " By Reuters" were three
   different stories: the same Reuters piece voted three times in a weighted
   average while an exclusive voted once. */
{
  const head = "Wall St set for higher open as AI stocks rise, oil slides";
  const same = [head + " - Reuters", head + " - reuters.com", head + " By Reuters",
                head + " | marketscreener.com"];
  const keys = new Set(same.map(t => keyOf((publisherOf(t) || {}).head || t)));
  ok("every byline of one story collapses to one key", keys.size === 1, [...keys]);

  /* And the other direction, which is the expensive mistake: a dash that is
     part of the headline must survive. */
  const keep = ["CATL develops US-specific battery despite trade restrictions – report",
                "U.S. Treasury Investors Flock to 2-Year Notes as Yields Near 4.75%",
                "Nasdaq 100 - what to watch"];
  for (const t of keep)
    ok("kept whole: " + t.slice(0, 44), (publisherOf(t) || { head: t }).head === t ||
       publisherOf(t) === null, publisherOf(t));
}

/* --- the everyday price verbs, and the senses they must not catch --------- */
{
  const sc = t => scoreHeadline(t, "normal").score;
  ok("a market rising reads bullish", sc("Dow Jones Futures Rise as yields sit at 5%") > 0);
  ok("a market falling reads bearish", sc("Equity Markets Fall Intraday") < 0);
  ok("an index advancing counts", sc("S&P 500, Nasdaq advance, turning the page") > 0);

  /* Each of these broke a naive verb list, and each one has a market word in
     it, so only the ordering rule saves them. */
  ok("\"gains\" as a noun is not a price move",
     sc("AI gains' distribution will shape inflation, ECB's Panetta says") === 0);
  ok("the season is not a price move",
     sc("3 Reasons to Buy Nvidia in the Fall") === 0);
  ok("\"gains\" meaning acquires is not a price move",
     sc("SpaceX Gains Nasdaq-100 Weight, Which Holdings May Funds Need to Trim?") === 0);
  ok("a selloff named in an opinion piece is not a reading",
     sc("I Keep Buying Nvidia Over and Over Despite The Tech Selloff") === 0);

  /* The mild verbs are weaker evidence and must score below the dramatic ones,
     or a routine day reads as loudly as a crash. */
  const mild = Math.abs(sc("Nasdaq futures slip in early trade"));
  const loud = Math.abs(sc("Nasdaq futures plunge in early trade"));
  ok("a slip scores less than a plunge", mild > 0 && mild < loud, [mild, loud]);
}

/* --- unreadable history starts a fresh one rather than throwing ---------- */
ok("a corrupt history is replaced, not propagated",
   appendPull({ nonsense: true }, pull(T0, 20000), []).px.length === 1);
ok("no history at all is the first run", appendPull(null, pull(T0, 20000), []).px.length === 1);

console.log(failed ? "\n" + failed + " check(s) failed" : "\nok   forward-return bookkeeping");
process.exit(failed ? 1 : 0);
