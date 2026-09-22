#!/usr/bin/env node
/**
 * The floors and ceilings can be wrong in ways nobody would notice: a level
 * that was touched once, a ceiling invented above a market that has never
 * traded there, a wall six per cent away presented as today's problem. Each of
 * those reads as confident information and is worth less than a blank space.
 */
import { levelsFrom, roundStep, KEEP } from "../feed/levels.mjs";

let failed = 0;
const ok = (name, cond, extra) => {
  if (cond) return console.log("  ok   " + name);
  failed++;
  console.error("  FAIL " + name + (extra === undefined ? "" : " — " + JSON.stringify(extra)));
};

const HOUR = 3600;
const T0 = Math.floor(Date.UTC(2026, 8, 21, 20, 0) / 1000);

/** Bars from a list of [high, low]; the spot is whatever we say it is. */
const bars = (hl, spot) => {
  const timestamp = hl.map((_, i) => T0 - (hl.length - 1 - i) * HOUR);
  return { timestamp, meta: { regularMarketPrice: spot },
           indicators: { quote: [{ high: hl.map(x => x[0]), low: hl.map(x => x[1]),
                                   open: hl.map(x => x[0]), close: hl.map(x => x[1]) }] } };
};
/**
 * A wandering range with a spike up to `peak` every `every` bars.
 *
 * The wander matters. A perfectly flat series makes every single bar a swing
 * high, because a tie does not disqualify one, and the resulting "level touched
 * ninety times" buries everything else. Real bars never tie; the fixture should
 * not either.
 */
const withPeaks = (n, base, peak, every) => {
  const out = [];
  for (let i = 0; i < n; i++) {
    const wob = Math.sin(i * 1.7) * (base * 0.0015) + Math.cos(i * 0.9) * (base * 0.0009);
    const isPeak = every && i % every === 0 && i > 3 && i < n - 4;
    out.push(isPeak
      ? [peak, base - base * 0.002 + wob]
      : [base + base * 0.001 + wob, base - base * 0.002 + wob]);
  }
  return out;
};

/* --- a level needs more than one touch ----------------------------------- */
{
  const once = withPeaks(120, 1000, 1012, 0);
  once[60] = [1012, 998];                                // one spike, once
  const l = levelsFrom(bars(once, 1000));
  ok("a single spike is not a ceiling",
     !l.res.some(x => Math.abs(x.px - 1012) < 1.5 && x.touches >= 2), l.res);

  const twice = withPeaks(120, 1000, 1012, 17);
  const m = levelsFrom(bars(twice, 1000));
  const hit = m.res.find(x => Math.abs(x.px - 1012) < 2 && x.touches >= 2);
  ok("a price touched repeatedly is", !!hit, m.res);
  ok("and it says how many times", hit && hit.touches >= 2, hit);
}

/* --- nothing is invented above a market at its highest ------------------- */
{
  /* A staircase: every bar is the highest it has ever been. */
  const up = [];
  for (let i = 0; i < 90; i++) up.push([1000 + i * 2, 998 + i * 2]);
  const l = levelsFrom(bars(up, 1178));
  const swings = l.res.filter(x => x.touches >= 2 || x.extreme);
  ok("no swing ceiling is invented above an all-time high", swings.length === 0, l.res);
  ok("the sixty-day high is reported as a floor, not a ceiling",
     l.sup.some(x => x.extreme === "high") || l.res.every(x => !x.extreme), [l.res, l.sup]);
  ok("round numbers may still appear above", l.res.every(x => x.touches === 0), l.res);
}

/* --- distance is capped against how far it has actually ranged ----------- */
{
  const tight = withPeaks(140, 1000, 1002, 9);
  const l = levelsFrom(bars(tight, 1000));
  const far = [...l.res, ...l.sup].filter(x => Math.abs(x.px / 1000 - 1) > 0.02);
  ok("a quiet market is not shown walls two per cent away", far.length === 0, far);
  ok("at most " + KEEP + " each way", l.res.length <= KEEP && l.sup.length <= KEEP,
     [l.res.length, l.sup.length]);
}

/* --- the round-number step is the one people actually watch -------------- */
{
  const near = (v, want) => Math.abs(v - want) / want < 0.0001;
  ok("a 30,000 index rounds to hundreds", near(roundStep(30000), 100), roundStep(30000));
  ok("a $90 barrel rounds to a quarter", near(roundStep(90), 0.25), roundStep(90));
  ok("a 1.15 currency rounds to a twentieth of a cent",
     roundStep(1.15) <= 0.005 && roundStep(1.15) >= 0.002, roundStep(1.15));
  ok("an $86,000 coin rounds to 250", near(roundStep(86000), 250), roundStep(86000));
  ok("every step is a sensible slice of price",
     [30000, 7800, 90, 4400, 1.15, 86000, 227].every(p => {
       const st = roundStep(p);
       return st / p > 0.001 && st / p < 0.01;
     }));
}

/* --- it refuses rather than guesses -------------------------------------- */
ok("no bars, no levels", levelsFrom({ timestamp: [], indicators: { quote: [{}] },
                                      meta: { regularMarketPrice: 100 } }) === null);
ok("no price, no levels", levelsFrom(bars(withPeaks(60, 100, 110, 11), undefined)) === null);
ok("nothing at all, no levels", levelsFrom(undefined) === null);
ok("too few bars to find a swing, no levels",
   levelsFrom(bars([[1, 1], [1, 1], [1, 1]], 1)) === null);

/* --- a level is never on the wrong side of the price --------------------- */
{
  const l = levelsFrom(bars(withPeaks(140, 500, 508, 11), 502));
  ok("every ceiling is above the price", l.res.every(x => x.px > 502), l.res);
  ok("every floor is below it", l.sup.every(x => x.px < 502), l.sup);
}

console.log(failed ? "\n" + failed + " failed" : "\nall good");
process.exit(failed ? 1 : 0);
