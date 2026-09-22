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
/* Headlines cost about 260 bytes each and the wire brings ~360 a day, so 30
   days is roughly 2MB — read and rewritten by the feed function every ten
   minutes, and never by the page, which gets what it needs from feed.json.
   This bounds ENOUGH_DAYS below: a report cannot see further back than the
   headlines are kept, and a threshold that can never be met is not caution,
   it is a broken check that looks like caution. */
export const HL_DAYS = 30;
/* One day-shape row per market per session, so a year of them is small. */
export const DS_DAYS = 400;

/** Minutes after the entry price at which the move is measured. */
export const HORIZONS = [15, 60, 240];

/** How far past a horizon a price may sit and still answer for it. */
const TOLERANCE_MIN = 25;

const DAY = 86400e3;
export const EMPTY = { v: 1, px: [], hl: [], ds: [] };

/**
 * Fold one pull into the history. Returns a new object; never mutates `prev`,
 * so a failed write leaves the caller's copy intact.
 *
 * @param prev    the history as last written, or anything unparseable
 * @param snap    the snapshot just built (needs ts and quotes)
 * @param scored  that pull's headlines, already through scoreAll()
 */
export function appendPull(prev, snap, scored, shapes) {
  const h = prev && Array.isArray(prev.px) && Array.isArray(prev.hl)
    ? { v: 1, px: prev.px.slice(), hl: prev.hl.slice(),
        ds: Array.isArray(prev.ds) ? prev.ds.slice() : [] }
    : { v: 1, px: [], hl: [], ds: [] };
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
                ms: r.ms || undefined,
                /* A second opinion on the same headline, when one was asked
                   for. Kept so report({reader:"ai"}) can score it against the
                   same forward returns the lexicon is scored against. */
                ai: r.ai || undefined,
                mk: r.mk });
  }

  /* Floors and ceilings are built from sixty days of hourly bars, so they move
     slowly, and working them out costs a fetch per market. They are computed
     once a day and carried forward here — this file is the only thing in the
     stack that persists between pulls. */
  if (snap.sr && Object.keys(snap.sr).length) h.sr = { d: dayOf(t), lv: snap.sr };
  else if (prev && prev.sr) h.sr = prev.sr;

  /* The pre-open day-shape reading, once per market per session. The feed runs
     every ten minutes, so the window holds nine pulls; the first one to see a
     market wins and the rest are ignored. Rewriting it at 9:20 with a gap that
     had drifted since 8:00 would quietly move the reading towards the answer. */
  const already = new Set(h.ds.map(r => r.d + "|" + r.k));
  const day = dayOf(t);
  for (const sh of shapes || []) {
    if (already.has(day + "|" + sh.k)) continue;
    already.add(day + "|" + sh.k);
    h.ds.push({ d: day, k: sh.k, t, gap: sh.gap, typical: sh.typical, z: sh.z,
                band: sh.band, pc: sh.pc });
  }

  const now = t;
  h.px = h.px.filter(r => now - r.t <= PX_DAYS * DAY);
  h.hl = h.hl.filter(r => now - r.seen <= HL_DAYS * DAY);
  h.ds = h.ds.filter(r => now - r.t <= DS_DAYS * DAY);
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
export function forwardReturns(hist, horizons = HORIZONS, reader = "lexicon") {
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
      let score = Number.isFinite(r.ms?.[key]) ? r.ms[key] : r.score;
      /* Asking for the model's reading means the model's reading or nothing —
         falling back to the lexicon here would quietly score the lexicon and
         report it as the model's track record. */
      if (reader === "ai") {
        if (!Number.isFinite(r.ai?.score)) continue;
        score = r.ai.score;
      }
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

/**
 * Below this there is nothing to say, and the report says so instead.
 *
 * ENOUGH_DAYS must stay clear of what HL_DAYS can actually deliver. Headlines
 * are kept HL_DAYS *calendar* days and the feed only runs on weekdays, so 30
 * days of retention is about 21 trading days — and a threshold above that can
 * never be met, however long the thing runs. check-history.mjs asserts the
 * relationship rather than the numbers.
 */
export const ENOUGH_DAYS = 15;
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
export function report(hist, horizons = HORIZONS, reader = "lexicon") {
  const rows = forwardReturns(hist, horizons, reader);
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

/* ---- the day-shape reading's own track record --------------------------- */

/** The last price row that falls on this New York day. */
function closeOf(px, d) {
  let last = null;
  for (const row of px) if (dayOf(row.t) === d) last = row;
  return last;
}

/**
 * Join each pre-open day-shape reading to how that day actually finished.
 *
 * The outcome is derived from the price track rather than stored, for the same
 * reason forward returns are: a horizon or a threshold can be changed after the
 * fact without re-collecting a month of sessions, and no row is ever
 * half-written.
 *
 * A session whose last recorded price is still inside the pre-open window has
 * not finished and is left out entirely — counting a day as "not big" because
 * the feed stopped watching at 9:10 would make every unfinished day look calm.
 */
export function dayShapeOutcomes(hist, bigPct = 1.5) {
  const px = (hist?.px || []).slice().sort((a, b) => a.t - b.t);
  const out = [];
  for (const r of hist?.ds || []) {
    const end = closeOf(px, r.d);
    if (!end || end.t <= r.t) continue;
    if (phaseOfTs(end.t) === "preopen") continue;
    const last = end.p?.[r.k];
    if (!Number.isFinite(last) || !Number.isFinite(r.pc) || !r.pc) continue;
    const full = (last / r.pc - 1) * 100;
    /* What was still available after the reading, which is the number the
       panel is blunt about. */
    const atRead = r.pc * (1 + r.gap / 100);
    out.push({ ...r, full, rest: (last / atRead - 1) * 100, big: Math.abs(full) > bigPct,
               bigUp: full > bigPct, bigDown: full < -bigPct, closedAt: end.t });
  }
  return out;
}

/* Kept local so history.mjs does not import dayshape.mjs — the Lambda package
   would still work either way, but the dependency only runs one direction and
   it is worth keeping it that way. */
const PHASE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York",
  hour12: false, hour: "2-digit", minute: "2-digit" });
function phaseOfTs(ts) {
  const p = PHASE.formatToParts(new Date(ts)).reduce((a, x) => (a[x.type] = x.value, a), {});
  const min = (+p.hour % 24) * 60 + +p.minute;
  return min >= 480 && min < 570 ? "preopen" : "other";
}

/**
 * What the live record says, in the same shape as the shipped calibration so
 * the two can be put side by side. Counted in sessions, because that is the
 * unit — one market on one day is one observation.
 */
export function dayShapeReport(hist, bigPct = 1.5) {
  const rows = dayShapeOutcomes(hist, bigPct);
  const stat = rs => rs.length ? {
    n: rs.length,
    big: rs.filter(r => r.big).length / rs.length,
    up: rs.filter(r => r.bigUp).length / rs.length,
    down: rs.filter(r => r.bigDown).length / rs.length,
    rest: mean(rs.map(r => r.rest))
  } : null;
  const byMarket = {};
  for (const r of rows) (byMarket[r.k] = byMarket[r.k] || []).push(r);
  return {
    rows,
    sessions: new Set(rows.map(r => r.d)).size,
    markets: Object.keys(byMarket).length,
    base: stat(rows),
    bands: {
      quiet:    stat(rows.filter(r => r.band === "quiet")),
      lively:   stat(rows.filter(r => r.band === "lively")),
      outsized: stat(rows.filter(r => r.band === "outsized"))
    },
    outsizedUp:   stat(rows.filter(r => r.band === "outsized" && r.z > 0)),
    outsizedDown: stat(rows.filter(r => r.band === "outsized" && r.z < 0))
  };
}

/* ---- is the regime switch set the right way round? ---------------------- */

/* The question is about share prices, so it is asked of the share indices.
   Kept as a list rather than imported from instruments.mjs because this file
   deliberately depends on nothing. */
const SHARE_MARKETS = ["nq", "es", "rty", "ym"];

/**
 * "What is the market worried about?" in Settings decides whether strong
 * economic news is good or bad for share prices, and it flips the sign of every
 * macro reading. Set it wrong and half the tool is inverted. It is a manual
 * switch with a footnote, which is a poor way to hold the single highest-
 * leverage setting in the thing.
 *
 * The record can answer it. Every score in history.json is written in the
 * "growth" regime — the feed calls scoreAll() without one — so a **negative**
 * macro spread means the tape has been paying the opposite of what the lexicon
 * expected, which is what "inverse" means.
 *
 * The equity spread is the control and is the reason this is not simply a
 * regime detector. If BOTH channels come out inverted, the lexicon is wrong
 * rather than the regime, and flipping the switch would paper over that. So the
 * verdict is withheld unless the two disagree.
 */
export function regimeCheck(hist, horizons = HORIZONS) {
  const rows = forwardReturns(hist, horizons)
    .filter(r => SHARE_MARKETS.includes(r.mkt) && r.score !== 0);
  const macro = rows.filter(r => r.channel === "macro");
  const equity = rows.filter(r => r.channel === "equity");

  const spreadOf = (rs, m) => {
    const up = rs.filter(r => r.score > 0 && Number.isFinite(r.ret[m])).map(r => r.ret[m]);
    const dn = rs.filter(r => r.score < 0 && Number.isFinite(r.ret[m])).map(r => r.ret[m]);
    return up.length && dn.length ? mean(up) - mean(dn) : null;
  };

  const out = { v: 1, horizons: {} };
  for (const m of horizons)
    out.horizons[m] = { macro: spreadOf(macro, m), equity: spreadOf(equity, m) };

  out.headlines = new Set(macro.map(r => r.k)).size;
  out.days = new Set(macro.map(r => dayOf(r.seen))).size;
  out.enough = out.days >= ENOUGH_DAYS && out.headlines >= ENOUGH_HEADLINES;

  /* The longest horizon that has an answer — a regime is a thing that lasts
     months, so the four-hour reading speaks to it better than the fifteen. */
  const longest = horizons.slice().sort((a, b) => b - a)
    .find(m => out.horizons[m].macro !== null);
  const at = longest != null ? out.horizons[longest] : null;
  out.at = longest ?? null;

  out.says = null;
  out.why = "";
  if (!out.enough) {
    out.why = "not enough yet — " + out.days + "/" + ENOUGH_DAYS + " days, " +
      out.headlines + "/" + ENOUGH_HEADLINES + " economic headlines";
  } else if (!at || at.equity === null) {
    out.why = "no company-news readings to check it against";
  } else if (at.macro < 0 && at.equity < 0) {
    out.why = "both economic and company news have been reading backwards, so this " +
      "is the word list being wrong rather than the regime";
  } else if (at.macro < 0) {
    out.says = "inverse";
    out.why = "economic news has been reading backwards while company news reads " +
      "the right way round, which is what a strong economy being bad for shares looks like";
  } else {
    out.says = "growth";
    out.why = "economic news has been paying the way the word list expects";
  }
  return out;
}
