#!/usr/bin/env node
/**
 * Where the numbers in the day-shape panel come from — and the only honest way
 * to keep them: re-derivable on demand, from public data, by anyone.
 *
 *     npm run dayshape:study              # the Nasdaq, two years of hourly bars
 *     npm run dayshape:study -- es 730    # another market, another window
 *     npm run dayshape:study -- --live    # what the live record says so far
 *
 * The method, and the two places it would be easy to cheat:
 *
 *   - The reading is taken at 9:00 am New York, BEFORE the opening bell, from
 *     the close of the 8:00 am hourly bar. Taking it at 9:30 or later would
 *     let the opening move into a number sold as a pre-open signal.
 *   - "A typical day" for each session is the mean absolute close-to-close
 *     move over the twenty sessions BEFORE it. Using the whole sample's
 *     average, today included, would size every gap against a yardstick that
 *     already knew how the day went.
 *
 * It prints the frequency of an outsized finish in each band, the base rate to
 * compare it with, and — the number the panel is built to be blunt about — the
 * average move from 9:00 am to the close in each band, which is what someone
 * who read the gap as a signal would actually have got.
 */
import { chartUrl } from "./sources.mjs";
import { get } from "./core.mjs";
import { byKey, INSTRUMENTS } from "./instruments.mjs";
import { SHAPE_LOOKBACK, SHAPE_BANDS, SHAPE_DIR, SHAPE_BASE } from "./dayshape.mjs";
import { dayShapeReport } from "./history.mjs";

/* ---- what the live record says ------------------------------------------ */
/* The study above is a back-test on public bars; this is the tool's own score
   on its own readings, taken in the pre-open window and joined to how the day
   finished. They measure the same thing from opposite ends, and the point of
   printing them side by side is that a real divergence is a finding. */
if (process.argv.includes("--live")) {
  const at = process.argv.indexOf("--live");
  const where = process.argv[at + 1] && !process.argv[at + 1].startsWith("--")
    ? process.argv[at + 1] : "data/history.json";
  const hist = JSON.parse(/^https?:\/\//.test(where)
    ? await (await fetch(where)).text()
    : await (await import("node:fs/promises")).readFile(where, "utf8"));
  const r = dayShapeReport(hist);

  console.log("\n" + where);
  if (!r.rows.length) {
    console.log("\nNo finished sessions with a pre-open reading yet.");
    console.log("The feed writes one row per market per session, in the 8:00-9:30am window,");
    console.log("and the outcome needs that session's closing price as well. A reading taken");
    console.log("this morning reads tonight.\n");
    process.exit(0);
  }
  console.log(r.rows.length + " finished readings over " + r.sessions + " session" +
    (r.sessions === 1 ? "" : "s") + " and " + r.markets + " markets\n");

  const pc = v => (v === null || v === undefined ? "  —" : (v * 100).toFixed(0).padStart(3) + "%");
  const mv = v => (v === null || v === undefined ? "    —" : (v >= 0 ? "+" : "") + v.toFixed(2) + "%");
  const line = (lab, st, ship) => {
    if (!st) return console.log("  " + lab.padEnd(24) + "   —   (nothing in this band yet)");
    console.log("  " + lab.padEnd(24) + String(st.n).padStart(4) + "   " + pc(st.big) +
      "   " + pc(st.up) + "   " + pc(st.down) + "     " + mv(st.rest).padStart(7) +
      (ship ? "      shipped " + pc(ship.big) : ""));
  };
  console.log("  band                         n    big      up    down    9am->close   calibration");
  console.log("  " + "-".repeat(78));
  line("every reading", r.base, { big: SHAPE_BASE.big });
  line("quiet", r.bands.quiet, SHAPE_BANDS[0]);
  line("lively", r.bands.lively, SHAPE_BANDS[1]);
  line("outsized", r.bands.outsized, SHAPE_BANDS[2]);
  line("  of those, gap up", r.outsizedUp, SHAPE_DIR.up);
  line("  of those, gap down", r.outsizedDown, SHAPE_DIR.down);

  if (r.sessions < 20) {
    console.log("\n  " + r.sessions + "/20 sessions. Far too few to compare against a 454-session");
    console.log("  back-test — this is here to accumulate, not yet to read. One market on one");
    console.log("  day is one observation, and the sixteen markets on any given day are not");
    console.log("  sixteen independent ones.");
  }
  console.log();
  process.exit(0);
}


const key = (process.argv[2] || "nq").toLowerCase();
const days = +(process.argv[3] || 730);
const I = byKey(key);
if (!I) {
  console.error("no such market: " + key);
  console.error("try one of: " + INSTRUMENTS.map(i => i.key).join(", "));
  process.exit(1);
}

/** A day is outsized when it finishes this far from the previous close. */
const BIG = 1.5;

const P = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hour12: false,
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" });
const etOf = t => {
  const p = P.formatToParts(new Date(t * 1000)).reduce((a, x) => (a[x.type] = x.value, a), {});
  return { d: p.year + "-" + p.month + "-" + p.day, h: +p.hour % 24 };
};

console.error("pulling " + days + " days of hourly bars for " + I.name + " (" + I.sym + ")…");
const url = chartUrl(I.sym, days + "d", "1h");
const res = JSON.parse(await get(url, 30000))?.chart?.result?.[0];
if (!res) { console.error("no bars came back"); process.exit(1); }

/* hour-of-day close, per ET date */
const byDay = new Map();
const ts = res.timestamp || [], close = res.indicators?.quote?.[0]?.close || [];
for (let i = 0; i < ts.length; i++) {
  if (!Number.isFinite(close[i])) continue;
  const e = etOf(ts[i]);
  if (!byDay.has(e.d)) byDay.set(e.d, new Map());
  byDay.get(e.d).set(e.h, close[i]);
}
const dates = [...byDay.keys()].sort();
const at = (d, h) => byDay.get(d)?.get(h) ?? null;

const rows = [];
for (let i = 1; i < dates.length; i++) {
  const d = dates[i], pd = dates[i - 1];
  const prev = at(pd, 15);            // previous session's 4pm close
  const pre = at(d, 8);               // 9:00am, the last bar before the bell
  const end = at(d, 15);              // today's 4pm close
  if (!prev || !pre || !end) continue;
  rows.push({ d,
    gap: (pre / prev - 1) * 100,      // what you can see at 9:00am
    rest: (end / pre - 1) * 100,      // what is still available after that
    full: (end / prev - 1) * 100 });  // how the whole day finished
}

/* "A typical day" uses only the sessions before each one. */
for (let i = 0; i < rows.length; i++) {
  const prior = rows.slice(Math.max(0, i - SHAPE_LOOKBACK), i).map(r => Math.abs(r.full));
  rows[i].typical = prior.length >= 10
    ? prior.reduce((a, b) => a + b, 0) / prior.length : null;
  rows[i].z = rows[i].typical ? rows[i].gap / rows[i].typical : null;
}
const use = rows.filter(r => r.z != null);
if (use.length < 60) {
  console.error("only " + use.length + " usable sessions — not enough to say anything");
  process.exit(1);
}

const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pc = v => (v * 100).toFixed(0).padStart(3) + "%";
const stat = s => ({
  n: s.length,
  big: s.filter(r => Math.abs(r.full) > BIG).length / s.length,
  up: s.filter(r => r.full > BIG).length / s.length,
  down: s.filter(r => r.full < -BIG).length / s.length,
  rest: mean(s.map(r => r.rest))
});
const base = stat(use);

console.log("\n" + I.name + "  ·  " + use.length + " sessions, " + use[0].d + " to " + use[use.length - 1].d);
console.log("reading taken at 9:00 am New York; \"a typical day\" is the mean absolute move");
console.log("over the " + SHAPE_LOOKBACK + " sessions before each one; outsized means finishing more than " +
            BIG + "% from the previous close.\n");

const line = (lab, s) => console.log("  " + lab.padEnd(26) + String(s.n).padStart(4) +
  "   " + pc(s.big) + "   " + pc(s.up) + "   " + pc(s.down) +
  "      " + (s.rest >= 0 ? "+" : "") + s.rest.toFixed(2) + "%");

console.log("  band                           n    big      up    down    9am->close");
console.log("  " + "-".repeat(68));
line("every session (base rate)", base);
let lo = 0;
for (const b of SHAPE_BANDS) {
  const s = use.filter(r => Math.abs(r.z) >= lo && Math.abs(r.z) < b.max);
  if (s.length) line("|z| " + lo + "-" + (b.max === Infinity ? "∞" : b.max), stat(s));
  lo = b.max;
}
const outs = use.filter(r => Math.abs(r.z) >= 1);
line("  of those, gap up", stat(outs.filter(r => r.z > 0)));
line("  of those, gap down", stat(outs.filter(r => r.z < 0)));

/* Does this run still support the constants the page is quoting? A drift of a
   couple of points in one sample is ordinary; a sign change is not. */
console.log("\nagainst the constants in feed/dayshape.mjs:");
const cmp = (lab, got, want) => {
  const d = got - want;
  console.log("  " + lab.padEnd(34) + "measured " + (got * 100).toFixed(0).padStart(3) +
    "%   shipped " + (want * 100).toFixed(0).padStart(3) + "%   " +
    (Math.abs(d) <= 0.06 ? "ok" : "MOVED by " + (d * 100).toFixed(0) + " points"));
};
cmp("base rate of an outsized day", base.big, SHAPE_BASE.big);
const up = stat(outs.filter(r => r.z > 0)), down = stat(outs.filter(r => r.z < 0));
cmp("outsized gap up -> outsized day", up.big, SHAPE_DIR.up.big);
cmp("outsized gap down -> outsized day", down.big, SHAPE_DIR.down.big);
console.log("  9am->close after a gap up      measured " + (up.rest >= 0 ? "+" : "") + up.rest.toFixed(2) +
  "%   shipped " + SHAPE_DIR.up.rest.toFixed(2) + "%   " +
  (up.rest < 0 ? "still a losing average, as shipped"
               : "SIGN CHANGED — the panel's blunt sentence no longer holds"));
console.log("\nThese are frequencies in one sample of one market. They are not a forecast,");
console.log("and the page must not present them as one.");
