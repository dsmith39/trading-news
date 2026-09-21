#!/usr/bin/env node
/**
 * The page holds its own copy of every block it shares with the feed, because
 * os/index.html is one file with no build step and no imports while the feed
 * has to produce the same numbers server-side. Two copies of anything drift,
 * and drift here leaves no trace: a recorded track record becomes a
 * measurement of something the page no longer does, and nothing fails.
 *
 * So: each block between its markers must match, byte for byte.
 *
 * This started as check-scorer.mjs, for the headline scorer alone. The
 * day-shape reading arrived with the same shape of problem, and the choice was
 * a second near-identical script or one that takes a list. It takes a list.
 */
import fs from "node:fs";

const BLOCKS = [
  { name: "scorer",    file: "feed/score.mjs",
    open: "/* ---8<--- shared scorer: keep byte-identical to feed/score.mjs ---8<--- */",
    close: "/* ---8<--- end shared scorer ---8<--- */" },
  { name: "day shape", file: "feed/dayshape.mjs",
    open: "/* ---8<--- shared day shape: keep byte-identical to feed/dayshape.mjs ---8<--- */",
    close: "/* ---8<--- end shared day shape ---8<--- */" }
];

const PAGE = "os/index.html";
let failed = 0;

function block(file, b) {
  const s = fs.readFileSync(file, "utf8");
  const a = s.indexOf(b.open), z = s.indexOf(b.close);
  if (a < 0 || z < 0) {
    console.error("FAIL no " + b.name + " markers in " + file);
    failed++;
    return null;
  }
  return s.slice(a + b.open.length, z);
}

for (const b of BLOCKS) {
  const page = block(PAGE, b), feed = block(b.file, b);
  if (page === null || feed === null) continue;
  if (page === feed) {
    console.log("ok   " + b.name + " identical in " + PAGE + " and " + b.file +
                " (" + page.length + " bytes)");
    continue;
  }
  failed++;
  console.error("FAIL the " + b.name + " has drifted between " + PAGE + " and " + b.file);
  const x = page.split("\n"), y = feed.split("\n");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    console.error("  line " + (i + 1) + " of the block");
    console.error("    " + PAGE + " : " + JSON.stringify(x[i] ?? "(missing)"));
    console.error("    " + b.file + ": " + JSON.stringify(y[i] ?? "(missing)"));
  }
}

process.exit(failed ? 1 : 0);
