/**
 * The scorer's track record.
 *
 * Every pull appends two things to history.json: the price of each instrument
 * at that moment, and any headline the wire had not shown us before, with the
 * score the lexicon gave it and the markets it reaches. Nothing else. Forward
 * returns are not stored — they are derived from the price track whenever you
 * ask, which means a horizon can be added or changed after the fact without
 * re-collecting a month of data, and no row is ever half-written.
 *
 * Two rules keep this measurement honest, and both are easy to get wrong:
 *
 *   - A return is measured from when WE SAW the headline, not from the time the
 *     publisher stamped on it. Google News hands back stories up to twelve
 *     hours old; measuring from their timestamp would credit the scorer with a
 *     move that had already happened before it read a word.
 *   - A horizon with no price near it stays absent. The feed runs on weekdays
 *     only, so a four-hour return on a Friday afternoon headline has no honest
 *     answer until Monday, and inventing one by reaching for the nearest bar
 *     would make the scorer look best exactly where it knows least.
 */

/* Prices are cheap and the whole point, headlines are bulky and repeat. */
export const PX_DAYS = 30;
export const HL_DAYS = 14;

/** Minutes after the entry price at which the move is measured. */
export const HORIZONS = [15, 60, 240];

/** How far past a horizon a price may sit and still answer for it. */
const TOLERANCE_MIN = 25;

const DAY = 86400e3;
export const EMPTY = { v: 1, px: [], hl: [] };

/**
 * Fold one pull into the history. Returns a new object; never mutates `prev`,
 * so a failed write leaves the caller's copy intact.
 *
 * @param prev    the history as last written, or anything unparseable
 * @param snap    the snapshot just built (needs ts and quotes)
 * @param scored  that pull's headlines, already through scoreAll()
 */
export function appendPull(prev, snap, scored) {
  const h = prev && Array.isArray(prev.px) && Array.isArray(prev.hl)
    ? { v: 1, px: prev.px.slice(), hl: prev.hl.slice() }
    : { v: 1, px: [], hl: [] };
  const t = snap.ts || Date.now();

  const p = {};
  for (const [key, q] of Object.entries(snap.quotes || {})) {
    if (Number.isFinite(q?.last)) p[key] = q.last;
  }
  if (Object.keys(p).length) h.px.push({ t, p });

  const known = new Set(h.hl.map(r => r.k));
  for (const r of scored || []) {
    if (known.has(r.k)) continue;
    known.add(r.k);
    /* `seen` is the entry time; `ts` is kept only to show how stale the wire was. */
    h.hl.push({ k: r.k, seen: t, ts: r.ts, txt: r.txt, src: r.src,
                score: r.score, impact: r.impact, channel: r.channel,
                entity: r.entity || undefined, subject: r.subject || undefined,
                /* What the headline meant for each market it reaches, which is
                   not one number: "oil falls" is good for an index and bad for
                   crude. Absent on rows written before that was understood, and
                   forwardReturns() falls back to `score` for those. */
                ms: r.ms || undefined, mk: r.mk });
  }

  const now = t;
  h.px = h.px.filter(r => now - r.t <= PX_DAYS * DAY);
  h.hl = h.hl.filter(r => now - r.seen <= HL_DAYS * DAY);
  return h;
}

/** The first price row at or after `t`, if one sits close enough to answer. */
function priceAt(px, t, key) {
  for (const row of px) {
    if (row.t < t) continue;
    if (row.t - t > TOLERANCE_MIN * 60e3) return null;
    const v = row.p?.[key];
    return Number.isFinite(v) ? v : null;
  }
  return null;
}

/**
 * Join scores to what prices did next. One row per headline per market it
 * reaches, with a percentage return at each horizon that has a price.
 */
export function forwardReturns(hist, horizons = HORIZONS) {
  const px = (hist?.px || []).slice().sort((a, b) => a.t - b.t);
  const out = [];
  for (const r of hist?.hl || []) {
    for (const key of r.mk || []) {
      const base = priceAt(px, r.seen, key);
      if (!Number.isFinite(base) || base === 0) continue;
      const ret = {};
      let any = false;
      for (const m of horizons) {
        const v = priceAt(px, r.seen + m * 60e3, key);
        if (Number.isFinite(v)) { ret[m] = ((v / base) - 1) * 100; any = true; }
      }
      /* The reading for THIS market, not the Nasdaq's. Rows recorded before
         per-market scoring carry only the one number, so they fall back to it. */
      const score = Number.isFinite(r.ms?.[key]) ? r.ms[key] : r.score;
      if (any) out.push({ ...r, score, mkt: key, base, ret });
    }
  }
  return out;
}

const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/* Readings inside one day share that day's drift, so days are the unit that
   actually accumulates evidence, not headlines. One enormous trending day can
   produce two hundred rows and still be a single observation. */
const ETDAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = t => ETDAY.format(new Date(t));

/** Below this there is nothing to say, and the report says so instead. */
export const ENOUGH_DAYS = 20;
export const ENOUGH_HEADLINES = 200;

/**
 * What the track record says — and, just as importantly, what it does not.
 *
 * The naive version of this function flattered the scorer badly enough to be
 * worth spelling out, because the shape of the mistake is general. On 21
 * September 2026 it reported a 62.6% hit rate at four hours and a +0.242%
 * spread, which reads like an edge. Three things were wrong with reading it
 * that way, and all three are now printed beside it:
 *
 *   - **No baseline.** 69% of readings were bullish and the market rose all
 *     day, so "always say up" scored 78.2% against the scorer's 62.6%. A hit
 *     rate means nothing without the stopped clock beside it.
 *   - **No drift.** Subtract what the market did anyway and the bullish
 *     readings came out at −0.040% — they underperformed doing nothing. The
 *     spread survived only because the bearish readings were worse still.
 *   - **An inflated sample.** "155 readings" was 60 headlines, each counted
 *     once per market it touched, on markets that move together (the S&P and
 *     the Nasdaq correlate 0.84 on ten-minute moves). And 1,035 of 1,146 rows
 *     came from one day.
 *
 * The pooled spread is the one number that is fair by construction, because
 * the drift cancels out of a difference of means. Everything else needs its
 * baseline printed next to it, and the sample needs counting in days.
 */
export function report(hist, horizons = HORIZONS) {
  const rows = forwardReturns(hist, horizons);
  const byHorizon = {};
  for (const m of horizons) {
    const seen = rows.filter(r => Number.isFinite(r.ret[m]));
    const called = seen.filter(r => r.score !== 0);
    const up = called.filter(r => r.score > 0).map(r => r.ret[m]);
    const dn = called.filter(r => r.score < 0).map(r => r.ret[m]);
    const hits = called.filter(r => Math.sign(r.score) === Math.sign(r.ret[m]) && r.ret[m] !== 0);

    /* What the market did anyway, over the same horizon and the same rows. */
    const drift = mean(seen.map(r => r.ret[m]));
    /* And what a reading of "up, always" would have scored against it. */
    const rose = seen.filter(r => r.ret[m] > 0).length;

    /* The honest sample: distinct headlines, and the days they arrived on. */
    const headlines = new Set(called.map(r => r.k));
    const days = new Set(called.map(r => dayOf(r.seen)));

    /* The spread computed inside each day removes that day's drift entirely,
       which the pooled figure only does on average. It also shows how much the
       answer moves about, which one pooled number cannot. */
    const byDay = [];
    for (const d of [...days].sort()) {
      const on = called.filter(r => dayOf(r.seen) === d);
      const u = on.filter(r => r.score > 0).map(r => r.ret[m]);
      const b = on.filter(r => r.score < 0).map(r => r.ret[m]);
      if (!u.length || !b.length) continue;
      byDay.push({ day: d, spread: mean(u) - mean(b), headlines: new Set(on.map(r => r.k)).size });
    }

    byHorizon[m] = {
      n: seen.length, called: called.length,
      headlines: headlines.size, days: days.size,
      hit: called.length ? hits.length / called.length : null,
      alwaysUp: seen.length ? rose / seen.length : null,
      drift,
      bull: mean(up), bear: mean(dn),
      bullExcess: up.length && drift !== null ? mean(up) - drift : null,
      bearExcess: dn.length && drift !== null ? mean(dn) - drift : null,
      spread: up.length && dn.length ? mean(up) - mean(dn) : null,
      byDay,
      spreadByDay: byDay.length ? mean(byDay.map(d => d.spread)) : null,
      daysPositive: byDay.filter(d => d.spread > 0).length,
      enough: days.size >= ENOUGH_DAYS && headlines.size >= ENOUGH_HEADLINES
    };
  }
  const all = (hist?.hl || []);
  return {
    headlines: all.length,
    scored: all.filter(r => r.score !== 0).length,
    pulls: (hist?.px || []).length,
    from: hist?.px?.length ? Math.min(...hist.px.map(r => r.t)) : null,
    to: hist?.px?.length ? Math.max(...hist.px.map(r => r.t)) : null,
    days: new Set(all.map(r => dayOf(r.seen))).size,
    horizons: byHorizon,
    rows
  };
}
