#!/usr/bin/env node
/**
 * What the scorer has actually been worth.
 *
 *   npm run score:report                      -> reads data/history.json
 *   npm run score:report -- <url|path>        -> reads a deployed history.json
 *   npm run score:report -- --rows            -> and the individual readings
 *   npm run score:report -- --ai              -> score the model's readings instead
 *
 * Every row is a headline the lexicon gave a non-zero reading, matched against
 * what the markets it reaches did next.
 *
 * Read the baselines before the numbers they sit beside. A hit rate is
 * meaningless without the stopped clock next to it — on a day when everything
 * rose, "always say up" beats a real scorer — and an average return is
 * meaningless without the drift it has to beat. The one figure that is fair
 * without help is the **spread**, because the market's drift cancels out of a
 * difference of two means. A lexicon with no edge puts the spread on zero,
 * however confident the headlines read.
 *
 * And the sample is counted in days, not readings. Readings inside one day
 * share that day's drift, so a single enormous session can produce two hundred
 * rows and still be one observation.
 */
import fs from "node:fs/promises";
import { report, regimeCheck, HORIZONS, ENOUGH_DAYS, ENOUGH_HEADLINES } from "./history.mjs";

const src = process.argv.slice(2).find(a => !a.startsWith("--")) || "data/history.json";
const hist = JSON.parse(
  /^https?:\/\//.test(src)
    ? await (await fetch(src)).text()
    : await fs.readFile(src, "utf8")
);

/* The same forward returns, read either by the word list or by the model, so
   "is the model better" is a number rather than an opinion. */
const reader = process.argv.includes("--ai") ? "ai" : "lexicon";
const r = report(hist, undefined, reader);
const when = t => (t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") : "—");
const pct = v => (Number.isFinite(v) ? (v >= 0 ? "+" : "") + v.toFixed(3) + "%" : "—");
const rate = v => (v === null ? "—" : (v * 100).toFixed(1) + "%");

console.log("\n" + src);
console.log(r.pulls + " pulls over " + r.days + " day" + (r.days === 1 ? "" : "s") +
  ", " + when(r.from) + " to " + when(r.to) + " UTC");
console.log(r.headlines + " headlines on record, " + r.scored + " with a non-zero reading (" +
  (r.headlines ? Math.round((r.scored / r.headlines) * 100) : 0) + "%)");
console.log("reading: " + (reader === "ai"
  ? "the model's, where one was recorded (" + (hist.hl || []).filter(x => x && x.ai).length + " headlines)"
  : "the keyword lexicon" + ((hist.hl || []).some(x => x && x.ai)
      ? " \u2014 run with --ai to score the model's readings instead" : "")));

if (!r.rows.length) {
  console.log("\nNothing to measure yet. The feed runs every ten minutes on weekdays, so a");
  console.log("four-hour horizon needs four hours of pulls after a headline before it reads.\n");
  process.exit(0);
}

for (const m of HORIZONS) {
  const h = r.horizons[m];
  console.log("\n" + "─".repeat(72));
  console.log(m + " minutes after we saw the headline");
  console.log("  sample        " + h.headlines + " headline" + (h.headlines === 1 ? "" : "s") +
    " on " + h.days + " day" + (h.days === 1 ? "" : "s") +
    "   (" + h.called + " rows — one per market each headline reaches)");

  console.log("\n  DID IT POINT THE RIGHT WAY?");
  console.log("    the scorer            " + rate(h.hit).padStart(7));
  console.log("    \"up, always\"          " + rate(h.alwaysUp).padStart(7) +
    "   <- the stopped clock it has to beat");
  if (h.hit !== null && h.alwaysUp !== null)
    console.log("    " + (h.hit > h.alwaysUp
      ? "the scorer is ahead of it"
      : "THE SCORER IS BEHIND THE STOPPED CLOCK — the hit rate is measuring the market, not the scorer"));

  console.log("\n  WHAT HAPPENED NEXT, AGAINST WHAT HAPPENED ANYWAY");
  console.log("    the market drifted    " + pct(h.drift).padStart(8) + "   <- doing nothing got this");
  console.log("    after a bullish read  " + pct(h.bull).padStart(8) +
    "   = " + pct(h.bullExcess) + " of it earned");
  console.log("    after a bearish read  " + pct(h.bear).padStart(8) +
    "   = " + pct(h.bearExcess) + " of it earned");
  console.log("    SPREAD                " + pct(h.spread).padStart(8) +
    "   <- the fair one: drift cancels out of a difference");

  if (h.byDay.length > 1) {
    console.log("\n  THE SPREAD, ONE DAY AT A TIME  (positive on " + h.daysPositive +
      " of " + h.byDay.length + ")");
    for (const d of h.byDay.slice(-10))
      console.log("    " + d.day + "  " + pct(d.spread).padStart(9) +
        "   (" + d.headlines + " headline" + (d.headlines === 1 ? "" : "s") + ")");
    console.log("    average of those      " + pct(h.spreadByDay).padStart(8) +
      "   <- each day's own drift removed");
  }

  if (!h.enough) {
    console.log("\n  NOT ENOUGH TO SAY ANYTHING YET. " + h.days + "/" + ENOUGH_DAYS +
      " days, " + h.headlines + "/" + ENOUGH_HEADLINES + " headlines.");
    console.log("  Days matter more than headlines: everything seen on one day shares that");
    console.log("  day's drift, so a big trending session is one observation, not two hundred.");
  }
}

/* The one setting in the tool that can be checked against the tape. */
{
  const g = regimeCheck(hist);
  console.log("\n" + "\u2500".repeat(72));
  console.log("IS THE \"what is the market worried about?\" SWITCH THE RIGHT WAY ROUND?");
  console.log("  Every score on record is written as though good economic news lifts share");
  console.log("  prices. If that is backwards, economic readings will show a negative spread");
  console.log("  while company readings stay positive.\n");
  console.log("  horizon      economic news     company news");
  for (const m of HORIZONS)
    console.log("  " + (m + "m").padStart(7) + "   " + pct(g.horizons[m].macro).padStart(14) +
      "   " + pct(g.horizons[m].equity).padStart(14));
  console.log("\n  sample   " + g.headlines + " economic headlines on " + g.days + " day" +
    (g.days === 1 ? "" : "s"));
  console.log("  verdict  " + (g.says
    ? g.says.toUpperCase() + " \u2014 " + g.why
    : "none \u2014 " + g.why));
}

if (process.argv.includes("--rows")) {
  console.log("\n  score  mkt   " + HORIZONS.map(m => (m + "m").padStart(9)).join("") + "  headline");
  for (const row of r.rows.filter(x => x.score !== 0).slice(0, 60)) {
    console.log("  " + String(row.score).padStart(5) + "  " + row.mkt.padEnd(6) +
      HORIZONS.map(m => (Number.isFinite(row.ret[m])
        ? (row.ret[m] >= 0 ? "+" : "") + row.ret[m].toFixed(3) + "%" : "—").padStart(9)).join("") +
      "  " + row.txt.slice(0, 60));
  }
}
console.log();
