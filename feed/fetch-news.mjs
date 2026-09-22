#!/usr/bin/env node
/**
 * Local run: pulls the free feeds and writes data/feed.json.
 *
 *   npm run feed          -> data/feed.json
 *   npm run feed:print    -> and dump the headlines to stdout
 *
 * No API keys, and nothing leaves your machine. On AWS the same logic runs on a
 * schedule (see aws/) and the page picks the result up by itself.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { snapshot } from "./core.mjs";
import { scoreAll, keyOf } from "./score.mjs";
import { appendPull, regimeCheck, EMPTY } from "./history.mjs";
import { shapesFrom } from "./dayshape.mjs";
import { levelsAll } from "./levels.mjs";
import { scoreWithModel, modelScoringOn } from "./model-score.mjs";

const OUT = path.join(process.cwd(), "data", "feed.json");
const HIST = path.join(process.cwd(), "data", "history.json");
console.error("NQ Trading OS — fetching free news and prices");
/* The record is read BEFORE the snapshot, because two things need it first:
   the regime check, which travels inside feed.json because the page cannot
   answer "is my Settings switch the right way round" by downloading a history
   file that is already megabytes; and today's floors and ceilings, which are
   worked out once a session rather than on every pull.
   Instrumentation must never cost the feed, so every failure below is reported
   and then stepped over. */
let prev = null, histErr = null;
try {
  prev = JSON.parse(await fs.readFile(HIST, "utf8"));
} catch (e) {
  /* Only an absent file is the first run. A file that exists and will not read
     is a reason to stop, not to start a new record over the old one. */
  if (e.code === "ENOENT") prev = EMPTY; else histErr = e;
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
let sr = prev && prev.sr && prev.sr.d === today ? prev.sr.lv : null;
if (sr) console.error("  floors and ceilings: reusing today's");
else {
  try { sr = await levelsAll(); }
  catch (e) { console.error("  levels skipped — " + e.message); sr = null; }
}

const snap = await snapshot(sr ? { sr } : undefined);
if (prev) {
  try { snap.regime = regimeCheck(prev); }
  catch (e) { console.error("regime check skipped — " + e.message); }
}

/* Only the headlines nobody has scored yet, and only with a key set. */
let readings;
if (modelScoringOn()) {
  const known = new Set((prev?.hl || []).map(r => r.k));
  const fresh = [];
  for (const h of snap.headlines) {
    const k = keyOf(h.txt);
    if (known.has(k)) continue;
    known.add(k);
    fresh.push({ k, txt: h.txt });
  }
  readings = fresh.length ? await scoreWithModel(fresh) : {};
}

await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(OUT, JSON.stringify(snap, null, 2));
console.error("\nwrote " + path.relative(process.cwd(), OUT) +
  "  (" + snap.headlines.length + " headlines, " + Object.keys(snap.quotes).length + " quotes)");

/* The same append the scheduled function makes on AWS, so a local run builds a
   track record too. */
if (histErr) console.error("history not updated — " + histErr.message);
else try {
  const hist = appendPull(prev, snap, scoreAll(snap.headlines, undefined, readings), shapesFrom(snap));
  await fs.writeFile(HIST, JSON.stringify(hist));
  console.error("wrote " + path.relative(process.cwd(), HIST) +
    "  (" + hist.px.length + " pulls, " + hist.hl.length + " headlines scored, " +
    hist.ds.length + " day-shape readings)");
} catch (e) {
  console.error("history not updated — " + e.message);
}

console.error("Now paste it into the page: Settings → Real prices and real news → Use this data.");
if (process.argv.includes("--print"))
  for (const h of snap.headlines.slice(0, 40))
    console.log(new Date(h.ts).toISOString().slice(11, 16) + "  " + h.src.padEnd(16) + h.txt);
