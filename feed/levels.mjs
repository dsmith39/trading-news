/**
 * Where price has been turned back before: the floors and ceilings today will
 * be traded against.
 *
 * The console already knew the session levels — yesterday's range, the
 * overnight range, the first hour, the day's average price. Those are the right
 * levels for the next hour and useless for the next week, and on a day like 21
 * September 2026, when the Nasdaq ran 3% and left all of them far below, there
 * was nothing on screen between the current price and thin air.
 *
 * So this adds the other kind: prices the market has actually turned at, found
 * from sixty days of hourly bars, plus the round numbers traders watch even
 * with no history behind them.
 *
 * Three rules keep it from inventing things:
 *
 *   - A level touched once is not a level. Two touches minimum, or it is a
 *     coincidence with a price attached.
 *   - Nothing is extrapolated. When a market is at its highest in sixty days
 *     there is genuinely nothing above it on the record, and saying so is the
 *     honest answer — the page prints "nothing above it on the record" rather
 *     than projecting a ceiling out of nowhere.
 *   - Distance is capped against how far this market has actually ranged. A
 *     level six per cent away is not something today trades against.
 */
import { chartUrl } from "./sources.mjs";
import { get } from "./core.mjs";
import { INSTRUMENTS } from "./instruments.mjs";

const log = (...a) => console.error(...a);

/** How far either side of a pivot the bar must be the extreme, in hours. */
const SWING = 3;
/** Two levels closer together than this are one level. */
const TOL = 0.0018;
/** How many to keep each way. */
export const KEEP = 4;

/**
 * The round numbers people actually watch sit about a third of a per cent
 * apart — 30,900 and 31,000 on the Nasdaq, not 32,000 and 33,000. Aim at that
 * and snap to the nearest 1, 2, 2.5 or 5 times a power of ten.
 */
export function roundStep(px) {
  const want = Math.abs(px) * 0.0035;
  if (!(want > 0)) return null;
  const mag = Math.pow(10, Math.floor(Math.log10(want)));
  let best = mag;
  for (const m of [1, 2, 2.5, 5, 10])
    if (Math.abs(Math.log((mag * m) / want)) < Math.abs(Math.log(best / want))) best = mag * m;
  return best;
}

/** 31,000 is a bigger number than 30,900, which is bigger than 30,850. */
function roundness(v, step) {
  const at = m => Math.abs(v / (step * m) - Math.round(v / (step * m))) < 1e-9;
  return at(10) ? 3 : at(5) ? 2 : at(2) ? 1 : 0;
}

/**
 * Derive the levels from one chart payload. Pure, so the whole thing can be
 * tested without a network call.
 */
export function levelsFrom(result, opts = {}) {
  const k = opts.swing ?? SWING, tol = opts.tol ?? TOL, keep = opts.keep ?? KEEP;
  const ts = result?.timestamp || [];
  const q = result?.indicators?.quote?.[0] || {};
  const spot = result?.meta?.regularMarketPrice;
  if (ts.length < k * 4 || !Number.isFinite(spot) || spot <= 0) return null;

  /* A swing high is a bar whose high beats every bar within k either side. */
  const pv = [];
  for (let i = k; i < ts.length - k; i++) {
    const hi = q.high?.[i], lo = q.low?.[i];
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
    let isHi = true, isLo = true;
    for (let j = i - k; j <= i + k && (isHi || isLo); j++) {
      if (j === i) continue;
      if (q.high?.[j] > hi) isHi = false;
      if (q.low?.[j] < lo) isLo = false;
    }
    if (isHi) pv.push({ p: hi, t: ts[i], kind: "high" });
    if (isLo) pv.push({ p: lo, t: ts[i], kind: "low" });
  }

  /* A price turned at five times is one level, not five. */
  const now = ts[ts.length - 1], DAY = 86400, cl = [];
  for (const x of pv.sort((a, b) => a.p - b.p)) {
    const last = cl[cl.length - 1];
    if (last && Math.abs(x.p - last.mid) / last.mid <= tol) {
      last.pts.push(x);
      last.mid = last.pts.reduce((a, y) => a + y.p, 0) / last.pts.length;
    } else cl.push({ mid: x.p, pts: [x] });
  }

  const out = [];
  for (const c of cl) {
    if (c.pts.length < 2) continue;
    const age = (now - Math.max(...c.pts.map(x => x.t))) / DAY;
    const flipped = new Set(c.pts.map(x => x.kind)).size > 1;
    out.push({
      px: c.mid, touches: c.pts.length, age: Math.round(age * 10) / 10, flipped, round: 0,
      /* Touched often, touched lately, and touched from both sides. A level
         that has been both a floor and a ceiling is the one that matters. */
      strength: c.pts.length * Math.pow(0.5, age / 30) * (flipped ? 1.4 : 1)
    });
  }

  const highs = (q.high || []).filter(Number.isFinite);
  const lows = (q.low || []).filter(Number.isFinite);
  if (!highs.length || !lows.length) return null;
  const hi = Math.max(...highs), lo = Math.min(...lows);
  for (const [px, extreme] of [[hi, "high"], [lo, "low"]]) {
    const near = out.find(x => Math.abs(x.px / px - 1) <= tol);
    if (near) { near.extreme = extreme; near.strength += 6; }
    else out.push({ px, touches: 0, age: 0, round: 0, extreme, strength: 6 });
  }

  const step = roundStep(spot);
  if (step) for (let n = -12; n <= 12; n++) {
    const r = +(Math.round(spot / step + n) * step).toFixed(8);
    if (r <= 0) continue;
    const rn = roundness(r, step);
    /* Snap a cluster onto a round number only when it is genuinely sitting on
       one. Otherwise "30,409, and it is a round number" reads as nonsense when
       the round number is 30,400. */
    const near = out.find(x => Math.abs(x.px / r - 1) <= tol / 3);
    if (near) { near.px = r; near.round = Math.max(near.round, rn + 1); near.strength *= 1.35; }
    else if (rn > 0 && !out.some(x => Math.abs(x.px / r - 1) <= tol))
      out.push({ px: r, touches: 0, age: 0, round: rn, strength: rn * 1.1 });
  }

  /* How far out is worth looking, measured against how far this market has
     actually travelled rather than a number picked in advance. */
  const cap = Math.min(0.06, Math.max(0.015, ((hi - lo) / spot) * 0.4));
  const near = out.filter(x => Math.abs(x.px / spot - 1) <= cap);
  const pick = dir => near
    .filter(x => (dir > 0 ? x.px > spot * 1.0003 : x.px < spot * 0.9997))
    .sort((a, b) => b.strength - a.strength).slice(0, keep)
    .sort((a, b) => (dir > 0 ? a.px - b.px : b.px - a.px))
    .map(x => ({ ...x, strength: Math.round(x.strength * 10) / 10 }));

  return { spot, step, cap: Math.round(cap * 10000) / 10000, res: pick(1), sup: pick(-1) };
}

/**
 * Sixty days of hourly bars per instrument. Slow-moving by nature — these are
 * levels built from two months of trading — so the caller is expected to hold
 * on to the answer for the rest of the day rather than ask again every ten
 * minutes. A symbol that does not answer is simply absent.
 */
export async function levelsAll() {
  const bySymbol = new Map();
  for (const i of INSTRUMENTS) {
    if (!bySymbol.has(i.sym)) bySymbol.set(i.sym, []);
    bySymbol.get(i.sym).push(i.key);
  }
  const out = {};
  for (const [sym, keys] of bySymbol) {
    try {
      const j = JSON.parse(await get(chartUrl(sym, "60d", "1h"), 20000));
      const lv = levelsFrom(j?.chart?.result?.[0]);
      if (lv) for (const k of keys) out[k] = lv;
      else log("  ! levels " + sym + " — not enough bars");
    } catch (e) { log("  ! levels " + sym + " — " + e.message); }
    await new Promise(r => setTimeout(r, 220));
  }
  log("  " + Object.keys(out).length + "/" + INSTRUMENTS.length + " sets of floors and ceilings");
  return out;
}
