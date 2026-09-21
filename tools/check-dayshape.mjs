#!/usr/bin/env node
/**
 * The second behavioural check in this repo, and it exists for the same reason
 * as the first: the day-shape reading can be wrong in ways that leave no trace
 * in the diff and none on screen either.
 *
 * Three of them would make it flatter itself, which is the one direction an
 * error here must never go:
 *
 *   - Letting today's unfinished bar into "a typical day" makes the divisor
 *     bigger on exactly the outsized days the reading is for, so the loudest
 *     days read quietest.
 *   - Quoting the 9:00 am track record at 2:00 pm attaches odds measured
 *     before the day to a day that is half over.
 *   - Producing a reading when nobody worked out what a typical day is would
 *     put a number on screen that no measurement stands behind.
 */
import { dayShape, typicalMove, SHAPE_LOOKBACK, SHAPE_BANDS } from "../feed/dayshape.mjs";
import { dailyCloses } from "../feed/core.mjs";

let failed = 0;
const ok = (name, cond, extra) => {
  if (cond) return console.log("  ok   " + name);
  failed++;
  console.error("  FAIL " + name + (extra === undefined ? "" : " — " + JSON.stringify(extra)));
};

/* --- a typical day is measured from completed sessions only --------------- */
{
  const DAY = 86400;
  /* 40 daily bars ending "today", the last of which is a 10% spike. */
  const base = Date.UTC(2026, 8, 21, 20, 0) / 1000;           // 21 Sep 2026, 4pm ET
  const ts = [], close = [];
  for (let i = 39; i >= 0; i--) { ts.push(base - i * DAY); close.push(100 + (39 - i) * 0.5); }
  close[close.length - 1] = close[close.length - 2] * 1.10;   // today, +10%
  const payload = { timestamp: ts, indicators: { quote: [{ close }] } };

  const withToday = dailyCloses(payload, "2026-09-22");        // pretend today is the 22nd
  const withoutToday = dailyCloses(payload, "2026-09-21");     // today really is the 21st
  ok("today's bar is dropped from the daily closes",
     withToday.length === withoutToday.length + 1, [withToday.length, withoutToday.length]);
  ok("a non-today bar is kept", withoutToday.length === 39, withoutToday.length);

  const tA = typicalMove(withToday), tB = typicalMove(withoutToday);
  ok("including today inflates 'a typical day'", tA > tB, [tA, tB]);
  ok("a 10% spike does not get to set the yardstick it is measured against",
     tB < 1, tB);
}

/* --- the average uses the stated lookback, and says no when it cannot ----- */
{
  const flatThenJumpy = [];
  for (let i = 0; i < 60; i++) flatThenJumpy.push(100);                 // 59 zero moves
  const t0 = typicalMove(flatThenJumpy);
  ok("a flat market has a typical move of zero", t0 === 0, t0);

  const moves = [100];
  for (let i = 0; i < SHAPE_LOOKBACK; i++) moves.push(moves[moves.length - 1] * 1.01);
  ok("a steady 1% a day reads as 1%", Math.abs(typicalMove(moves) - 1) < 0.001, typicalMove(moves));

  /* Only the last SHAPE_LOOKBACK moves count, so ancient history cannot skew it. */
  const long = [100];
  for (let i = 0; i < 40; i++) long.push(long[long.length - 1] * 1.10);  // 40 x 10%
  for (let i = 0; i < SHAPE_LOOKBACK; i++) long.push(long[long.length - 1] * 1.01);
  ok("only the last " + SHAPE_LOOKBACK + " sessions count",
     Math.abs(typicalMove(long) - 1) < 0.001, typicalMove(long));

  ok("too little history gives no answer at all", typicalMove([100, 101, 102]) === null);
  ok("no history gives no answer at all", typicalMove([]) === null);
}

/* --- the reading refuses to guess ---------------------------------------- */
ok("no typical move, no reading", dayShape(1.2, null, "preopen") === null);
ok("no gap, no reading", dayShape(null, 0.65, "preopen") === null);
ok("a zero typical move is not divided by", dayShape(1.2, 0, "preopen") === null);

/* --- the bands ------------------------------------------------------------ */
{
  const T = 1;                                   // a market that normally moves 1%
  ok("a small gap is quiet", dayShape(0.4, T, "preopen").band === "quiet");
  ok("half a normal day is lively", dayShape(0.6, T, "preopen").band === "lively");
  ok("a whole normal day is outsized", dayShape(1.0, T, "preopen").band === "outsized");
  ok("the bands are symmetric", dayShape(-1.4, T, "preopen").band === "outsized");
  ok("a down gap reads as down", dayShape(-1.4, T, "preopen").dir === "down");
  ok("the multiple is the size, not the sign", dayShape(-1.4, T, "preopen").mult === 1.4);
  ok("every band is reachable",
     SHAPE_BANDS.every(b => [0.2, 0.7, 2].some(z => dayShape(z, T, "preopen").band === b.id)));
}

/* --- the track record is only quoted where it was measured ---------------- */
{
  const T = 1;
  ok("quoted before the bell", dayShape(1.5, T, "preopen").odds !== null);
  ok("not quoted overnight, while the gap is still forming",
     dayShape(1.5, T, "early").odds === null);
  ok("not quoted once the bell has gone",
     dayShape(1.5, T, "session").odds === null);
  ok("an unknown phase is treated as 'not the window'",
     dayShape(1.5, T, undefined).odds === null);

  /* The blunt one. A big gap up must never be presented as a good entry: the
     sample says the rest of the day after one averaged a loss, and if that
     ever flips sign in a re-derivation it is a finding, not a tidy-up. */
  const up = dayShape(1.5, T, "preopen"), down = dayShape(-1.5, T, "preopen");
  ok("a big gap up quotes a losing average for the rest of the day", up.odds.rest < 0, up.odds);
  ok("a big gap down does too", down.odds.rest < 0, down.odds);
  ok("a big gap up rarely finished as a big day down", up.odds.down < up.odds.up, up.odds);
  ok("a big gap down rarely finished as a big day up", down.odds.up < down.odds.down, down.odds);
  ok("an outsized day beats the base rate it is quoted against",
     up.odds.big > up.base.big && down.odds.big > down.base.big);
}

console.log(failed ? "\n" + failed + " failed" : "\nall good");
process.exit(failed ? 1 : 0);
