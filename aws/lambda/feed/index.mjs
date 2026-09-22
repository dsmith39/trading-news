/**
 * Scheduled feed builder. Pulls the free RSS and quote endpoints and writes
 * feed.json next to the OS in the site bucket. The browser then picks it up
 * on its own — no paste, no key, no server to keep alive.
 *
 * It also appends to history.json: the price of every instrument at this
 * moment, and any headline not seen before with the score the lexicon gave it.
 * That file is what makes the bias score measurable rather than merely
 * plausible — see feed/history.mjs for why the returns are not stored.
 *
 * Env: SITE_BUCKET, FEED_KEY (default "feed.json"), HISTORY_KEY (default
 * "history.json"), HISTORY off when set to "0"
 */
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { snapshot } from "./core.mjs";
import { scoreAll, keyOf } from "./score.mjs";
import { appendPull, regimeCheck, EMPTY } from "./history.mjs";
import { shapesFrom } from "./dayshape.mjs";
import { levelsAll } from "./levels.mjs";
import { scoreWithModel, modelScoringOn } from "./model-score.mjs";

const s3 = new S3Client({});
const KEY = process.env.FEED_KEY || "feed.json";
const HIST_KEY = process.env.HISTORY_KEY || "history.json";

/**
 * Read the record, refusing to guess.
 *
 * S3 answers a request for a missing object with AccessDenied rather than
 * NoSuchKey when the caller cannot list the bucket, and this role deliberately
 * cannot — so "the object is not there" and "I am no longer allowed to read it"
 * arrive as the same error. Treating that as the first run would quietly throw
 * the record away on every pull, which is why deploy.sh creates the file and
 * anything but NoSuchKey stops here instead.
 */
async function readHistory() {
  try {
    const got = await s3.send(new GetObjectCommand({ Bucket: process.env.SITE_BUCKET, Key: HIST_KEY }));
    return JSON.parse(await got.Body.transformToString());
  } catch (e) {
    if (e.name !== "NoSuchKey") {
      throw new Error("cannot read " + HIST_KEY + " (" + e.name + ": " + e.message +
        ") — refusing to start a new history over the old one");
    }
    console.log("no history yet — starting one");
    return EMPTY;
  }
}

/**
 * Append this pull and write it back. Deliberately separate from the feed
 * itself: feed.json is the product and is already written by the time this is
 * called, while this file is instrumentation.
 */
async function writeHistory(snap, prev, readings) {
  const hist = appendPull(prev, snap, scoreAll(snap.headlines, undefined, readings), shapesFrom(snap));
  await s3.send(new PutObjectCommand({
    Bucket: process.env.SITE_BUCKET,
    Key: HIST_KEY,
    Body: JSON.stringify(hist),
    ContentType: "application/json",
    /* Nothing reads this in a hurry, and it is large. */
    CacheControl: "public, max-age=600, must-revalidate"
  }));
  return hist.px.length + " pulls, " + hist.hl.length + " headlines, " +
         hist.ds.length + " day-shape readings on record";
}

const ETD = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" });

export const handler = async () => {
  const started = Date.now();

  /* The record is read FIRST, because two things need it before feed.json is
     written: the regime check, and knowing whether today's floors and ceilings
     have already been worked out. */
  let prev = null, histErr = null;
  if (process.env.HISTORY !== "0") {
    try { prev = await readHistory(); } catch (e) { histErr = e; }
  }

  /* Sixty days of hourly bars per market is a real download and the levels it
     produces barely move inside a day. Once a session is enough; the rest of
     the day carries the answer forward. Without a record to cache in, it is
     recomputed every pull, which is correct but wasteful — hence the log line. */
  const today = ETD.format(new Date());
  let sr = prev && prev.sr && prev.sr.d === today ? prev.sr.lv : null;
  if (sr) console.log("floors and ceilings: reusing today's");
  else {
    try { sr = await levelsAll(); }
    catch (e) { console.error("levels skipped — " + e.message); sr = null; }
  }

  const snap = await snapshot(sr ? { sr } : undefined);

  /* A pull where every feed failed would blank the wire — keep the last good
     snapshot instead of publishing an empty one. */
  if (!snap.headlines.length && !Object.keys(snap.quotes).length) {
    console.error("nothing fetched — leaving the previous snapshot in place");
    return { statusCode: 503, body: "empty pull" };
  }

  if (prev) {
    /* Instrumentation may never cost the feed: a failure here leaves the field
       absent from feed.json and the page simply does not show it. */
    try { snap.regime = regimeCheck(prev); }
    catch (e) { console.error("regime check skipped — " + e.message); }
  }

  /* Only the headlines nobody has scored yet. The record already knows what it
     has seen, so a pull reads the two or three stories that are new rather
     than the hundred and twenty on the wire — which is the difference between
     about $10 a month and about $290. Off entirely without a key. */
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

  await s3.send(new PutObjectCommand({
    Bucket: process.env.SITE_BUCKET,
    Key: KEY,
    Body: JSON.stringify(snap),
    ContentType: "application/json",
    CacheControl: "public, max-age=60, must-revalidate"
  }));

  if (process.env.HISTORY !== "0") {
    if (histErr) console.error("history not updated — " + histErr.message);
    else {
      try { console.log(await writeHistory(snap, prev, readings)); }
      catch (e) { console.error("history not updated — " + e.name + ": " + e.message); }
    }
  }

  const msg = snap.headlines.length + " headlines, " + Object.keys(snap.quotes).length +
    " quotes in " + ((Date.now() - started) / 1000).toFixed(1) + "s";
  console.log(msg);
  return { statusCode: 200, body: msg };
};
