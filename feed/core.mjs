/**
 * Shared feed logic. Used by the CLI (feed/fetch-news.mjs, writes a file) and
 * by the AWS Lambda (aws/lambda/feed, writes to S3). No dependencies — Node's
 * built-in fetch only, so the Lambda zip is three files and nothing else.
 */
import { RSS, QUERIES, googleNews, chartUrl, dailyUrl } from "./sources.mjs";
import { INSTRUMENTS, SERIES, allSymbols, byKey } from "./instruments.mjs";
import { typicalMove } from "./dayshape.mjs";

const UA = "Mozilla/5.0 (compatible; nq-trading-os/1.0)";
const MAX_AGE_H = 12;
const log = (...a) => console.error(...a);

export const get = async (url, ms = 9000) => {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { "user-agent": UA, accept: "*/*" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
};

/* --- the smallest RSS/Atom reader that survives real feeds --- */
const ENT = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " ", "&#39;": "'" };
const strip = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, "")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, m => ENT[m] || " ")
  .replace(/\s+/g, " ").trim();

/**
 * Aggregators append the publisher to the title: " - Reuters", " - reuters.com",
 * " By Reuters", " | CNBC". The original rule wanted a capitalised name with no
 * dot and only ran on the Google News feeds, so "- reuters.com" and
 * "By Reuters" survived — and because the dedupe key is built from the title,
 * one syndicated story entered the wire up to four times and voted four times
 * in a weighted average, while an exclusive voted once.
 *
 * Stripping this is a judgement call in both directions, so it is deliberately
 * conservative: a domain always goes, a short capitalised name goes, and what
 * is left has to still look like a headline. "CATL develops US-specific
 * battery despite trade restrictions – report" keeps its dash.
 */
const SUFFIX = /\s+(?:[-\u2013\u2014|]|[Bb]y)\s+([A-Za-z][A-Za-z0-9 .&\u2019'-]{1,32})\s*$/;
export function publisherOf(txt) {
  const m = SUFFIX.exec(txt);
  if (!m) return null;
  const pub = m[1].trim(), head = txt.slice(0, m.index).trim();
  if (head.length < 25) return null;
  if (/\.[a-z]{2,6}$/.test(pub)) return { head, pub };
  if (pub.split(/\s+/).length <= 4 && /^[A-Z]/.test(pub)) return { head, pub };
  return null;
}

export function parseFeed(xml, src) {
  const out = [];
  for (const it of xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/g) || []) {
    const title = (it.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1];
    const date = (it.match(/<(pubDate|published|updated|dc:date)[^>]*>([\s\S]*?)<\/\1>/) || [])[2];
    if (!title) continue;
    let txt = strip(title), source = src;
    const p = publisherOf(txt);
    if (p) {
      txt = p.head;
      /* Only the aggregator feeds carry someone else's byline worth keeping;
         on a publisher's own feed the source is already right. */
      if (src === "Other" && /^[A-Z]/.test(p.pub) && !/\.[a-z]{2,6}$/.test(p.pub)) source = p.pub;
    }
    if (!txt || txt.length < 12) continue;
    const ts = date ? Date.parse(strip(date)) : Date.now();
    out.push({ txt, src: source, ts: Number.isFinite(ts) ? ts : Date.now() });
  }
  return out;
}

export async function headlines() {
  const jobs = [
    ...RSS.map(f => ({ url: f.url, src: f.src })),
    ...QUERIES.map(f => ({ url: googleNews(f.q), src: f.src }))
  ];
  const settled = await Promise.allSettled(jobs.map(async j => parseFeed(await get(j.url), j.src)));
  const seen = new Set(), rows = [];
  let ok = 0;
  settled.forEach((r, i) => {
    if (r.status !== "fulfilled") return log("  ! " + new URL(jobs[i].url).host + " — " + r.reason.message);
    ok++;
    for (const h of r.value) {
      const key = h.txt.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
      if (seen.has(key) || Date.now() - h.ts > MAX_AGE_H * 3600e3) continue;
      seen.add(key); rows.push(h);
    }
  });
  rows.sort((a, b) => b.ts - a.ts);

  /* One source is not allowed to be the wire.
   *
   * Measured over 1,118 recorded headlines: Yahoo Finance and Nasdaq were 67%
   * of everything the feed carried, and 16% and 8% of their output could be
   * read at all — a flood of ex-dividend reminders, insider sales of 1,400
   * shares and personal-finance filler. Because the wire is capped at 120 and
   * sorted by recency, that volume crowded out the sources that answer.
   *
   * Capping each source and keeping its most recent, on the same 120-headline
   * wire:
   *
   *     cap    relevant to NQ   readable   distinct sources
   *     none        40 (33%)       55%           17
   *       25        50 (42%)       54%           22
   *       15        60 (50%)       55%           28
   *       12        68 (57%)       56%           33
   *
   * The readable rate barely moves; what changes is how much of the wire is
   * about this market at all. 15 rather than 12 leaves room for a source that
   * is genuinely carrying a story on a busy day. */
  const PER_SOURCE = 15;
  const perSource = new Map(), capped = [];
  for (const r of rows) {
    const n = (perSource.get(r.src) || 0) + 1;
    perSource.set(r.src, n);
    if (n <= PER_SOURCE) capped.push(r);
  }
  log("  " + ok + "/" + jobs.length + " feeds answered, " + rows.length + " fresh headlines from " +
      perSource.size + " sources, " + capped.length + " after the per-source cap");
  return capped.slice(0, 120);
}

/* --- quotes, and the session levels the structure factor needs --- */
function fromChart(j) {
  const r = j?.chart?.result?.[0];
  if (!r) return null;
  const m = r.meta || {}, q = r.indicators?.quote?.[0] || {};
  const last = m.regularMarketPrice ?? (q.close || []).filter(Number.isFinite).pop();
  return { last, open: m.chartPreviousClose ?? m.previousClose ?? last,
           hi: m.regularMarketDayHigh, lo: m.regularMarketDayLow, ts: r.timestamp || [], quote: q };
}

const ETP = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false,
  hour: "2-digit", minute: "2-digit", day: "2-digit" });
const etOf = t => {
  const p = ETP.formatToParts(new Date(t * 1000)).reduce((a, x) => (a[x.type] = x.value, a), {});
  return { min: (+p.hour % 24) * 60 + +p.minute, day: +p.day };
};

/* levelsFrom() only ever compares two adjacent days, so day-of-month is enough
   there. Daily bars span three months, where two bars can share a day number,
   so the "is this today's bar" test needs the whole date. */
const ETD = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" });
const etDate = t => ETD.format(new Date(t * 1000));

export function levelsFrom(c) {
  if (!c || !c.ts.length) return null;
  const { ts, quote } = c, today = etOf(ts[ts.length - 1]).day;
  let onH = -Infinity, onL = Infinity, pdH = -Infinity, pdL = Infinity, pdC = null;
  let ibH = -Infinity, ibL = Infinity, pv = 0, vol = 0;
  for (let i = 0; i < ts.length; i++) {
    const h = quote.high?.[i], l = quote.low?.[i], cl = quote.close?.[i], v = quote.volume?.[i] || 0;
    if (!Number.isFinite(h) || !Number.isFinite(l)) continue;
    const e = etOf(ts[i]);
    if (e.day !== today) { pdH = Math.max(pdH, h); pdL = Math.min(pdL, l); pdC = cl ?? pdC; continue; }
    if (e.min < 570) { onH = Math.max(onH, h); onL = Math.min(onL, l); }                     // overnight
    if (e.min >= 570 && e.min < 630) { ibH = Math.max(ibH, h); ibL = Math.min(ibL, l); }     // initial balance
    if (e.min >= 570 && Number.isFinite(cl)) { pv += ((h + l + cl) / 3) * v; vol += v; }     // session VWAP
  }
  const t = v => (Number.isFinite(v) ? Math.round(v * 4) / 4 : undefined);
  return { onh: t(onH), onl: t(onL), pdh: t(pdH), pdl: t(pdL), pdc: t(pdC),
           ibh: t(ibH), ibl: t(ibL), vwap: t(vol ? pv / vol : undefined) };
}

/* A full option chain is a large download, so this list is deliberately short:
   the index proxies answer "is this move already priced?", and the two most
   headline-driven single names answer it for the megacaps. */
export const OPTION_UNDERLYINGS = ["QQQ", "SPY", "IWM", "GLD", "NVDA", "TSLA", "MSFT", "AAPL"];

const OCC = /^([A-Z]+)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** Nearest-expiry at-the-money straddle -> the move the market is paying for. */
export async function optionSummary(sym) {
  let j;
  try {
    j = JSON.parse(await get(
      "https://cdn.cboe.com/api/global/delayed_quotes/options/" + encodeURIComponent(sym) + ".json", 20000));
  } catch (e) { log("  ! options " + sym + " \u2014 " + e.message); return null; }

  const d = j.data || {};
  const spot = d.current_price ?? d.close;
  const rows = d.options || [];
  if (!spot || !rows.length) return null;

  const mid = o => {
    const b = +o.bid || 0, a = +o.ask || 0;
    return b && a ? (b + a) / 2 : (+o.last_trade_price || 0);
  };
  const byExpiry = new Map();
  for (const o of rows) {
    const m = OCC.exec(o.option || "");
    if (!m) continue;
    const [, , yy, mm, dd, cp, strike] = m;
    const key = "20" + yy + "-" + mm + "-" + dd;
    if (!byExpiry.has(key)) byExpiry.set(key, []);
    byExpiry.get(key).push({ cp, strike: +strike / 1000, iv: +o.iv || 0, px: mid(o) });
  }
  const today = new Date().toISOString().slice(0, 10);
  const expiries = [...byExpiry.keys()].filter(e => e >= today).sort();
  if (!expiries.length) return null;

  const near = (arr) => arr.reduce((best, o) =>
    Math.abs(o.strike - spot) < Math.abs(best.strike - spot) ? o : best, arr[0]);

  /* An expiry measured from one chain: the at-the-money straddle is what the
     market charges to be wrong about direction, so it is the move being paid
     for between now and then. */
  const read = (exp) => {
    const chain = byExpiry.get(exp) || [];
    const calls = chain.filter(o => o.cp === "C"), puts = chain.filter(o => o.cp === "P");
    if (!calls.length || !puts.length) return null;
    const c = near(calls), p = near(puts);
    const straddle = c.px + p.px;
    if (!straddle) return null;
    return {
      expiry: exp,
      days: Math.max(0, Math.round((Date.parse(exp + "T21:00:00Z") - Date.now()) / 86400000)),
      strike: c.strike,
      expectedMovePct: Math.round((straddle / spot) * 10000) / 100,
      expectedMove: Math.round(straddle * 100) / 100,
      atmIv: Math.round(((c.iv + p.iv) / 2) * 1000) / 10,
      /* Puts dearer than calls the same distance out is the market paying up
         for downside - the cheapest read on positioning there is. */
      skew: Math.round((p.px - c.px) * 100) / 100,
    };
  };

  /* Two different questions. The expiry dated today answers "how much further
     can it go before the close"; the next one out answers "is this news already
     priced", which is the one worth asking of a headline. */
  const sameDay = expiries[0] === today ? read(today) : null;
  const forward = read(expiries.find(e => e > today) || expiries[0]);
  if (!forward && !sameDay) return null;
  return { symbol: sym, spot, ...(forward || sameDay), today: sameDay || undefined };
}

/** Every instrument and context series, each with its own session levels. */
export async function marketData() {
  const syms = allSymbols();
  /* Several keys can share a symbol - usdjpy the instrument and jpy the context
     series are the same tape - so fetch each symbol once and fan it out. */
  const bySymbol = new Map();
  for (const [key, sym] of Object.entries(syms)) {
    if (!bySymbol.has(sym)) bySymbol.set(sym, []);
    bySymbol.get(sym).push(key);
  }
  const quotes = {}, levels = {}, charts = {};
  let ok = 0;
  for (const [sym, keys] of bySymbol) {
    try {
      const c = fromChart(JSON.parse(await get(chartUrl(sym))));
      if (!c || !Number.isFinite(c.last)) throw new Error("no price");
      for (const key of keys) {
        quotes[key] = { last: c.last, open: c.open, hi: c.hi, lo: c.lo, sym };
        charts[key] = c;
      }
      ok++;
    } catch (e) { log("  ! " + sym + " \u2014 " + e.message); }
    await new Promise(r => setTimeout(r, 220));   // be polite; the endpoint rate-limits
  }
  /* Levels are derived from the same chart payload, so they cost no extra call. */
  for (const i of INSTRUMENTS) {
    const c = charts[i.key];
    if (c) { const lv = levelsFrom(c); if (lv) levels[i.key] = lv; }
  }
  log("  " + ok + "/" + bySymbol.size + " symbols (" + Object.keys(quotes).length + " keys)");
  return { quotes, levels };
}

/**
 * What a day normally moves, per instrument. One extra call each (~5s for the
 * sixteen), which the 90-second function has room for.
 *
 * Today's bar is dropped before the average is taken: it is still being
 * written, and on an outsized day it would inflate "typical" by exactly the
 * amount that is supposed to make the reading fire.
 *
 * A symbol that does not answer is left out entirely. The page then shows no
 * day-shape reading for that market rather than one computed from a guess.
 */
/**
 * The completed daily closes out of one chart payload, newest last.
 *
 * Split out from typicals() so that the one rule that matters here can be
 * tested without a network call: today's bar is still being written, and
 * including it would fold the very session being judged into the average it is
 * judged against — shrinking the reading on exactly the days it should fire.
 */
export function dailyCloses(result, todayET) {
  const ts = result?.timestamp || [], cl = result?.indicators?.quote?.[0]?.close || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (!Number.isFinite(cl[i]) || etDate(ts[i]) === todayET) continue;
    out.push(cl[i]);
  }
  return out;
}

export async function typicals() {
  const today = etDate(Date.now() / 1000);
  const bySymbol = new Map();
  for (const i of INSTRUMENTS) {
    if (!bySymbol.has(i.sym)) bySymbol.set(i.sym, []);
    bySymbol.get(i.sym).push(i.key);
  }
  const out = {};
  for (const [sym, keys] of bySymbol) {
    try {
      const j = JSON.parse(await get(dailyUrl(sym)));
      const closes = dailyCloses(j?.chart?.result?.[0], today);
      const t = typicalMove(closes);
      if (t != null) for (const k of keys) out[k] = t;
      else log("  ! daily " + sym + " \u2014 only " + closes.length + " sessions, not enough");
    } catch (e) { log("  ! daily " + sym + " \u2014 " + e.message); }
    await new Promise(r => setTimeout(r, 220));
  }
  log("  " + Object.keys(out).length + "/" + INSTRUMENTS.length + " typical daily moves");
  return out;
}

export async function options() {
  const out = {};
  for (const sym of OPTION_UNDERLYINGS) {
    const o = await optionSummary(sym);
    if (o) out[sym] = o;
    await new Promise(r => setTimeout(r, 400));
  }
  log("  " + Object.keys(out).length + "/" + OPTION_UNDERLYINGS.length + " option chains");
  return out;
}

/** One snapshot, in the shape NQOS.loadSnapshot() eats. */
export async function snapshot(extra) {
  const [news, mkt, opts] = await Promise.all([headlines(), marketData(), options()]);
  /* Deliberately not in that Promise.all. marketData() spaces its calls 220ms
     apart because the Yahoo chart endpoint rate-limits, and typicals() hits the
     same host - running them together would halve the gap it is being polite
     with. Five seconds of wall clock against a 90-second timeout. */
  const typ = await typicals();
  return {
    stamp: new Date().toLocaleString("en-US", { timeZone: "America/New_York" }) + " ET",
    ts: Date.now(),
    /* Quotes are keyed by instrument, so the old single-market shape is kept
       alongside them: a page loaded moments before this deploy still reads. */
    quotes: mkt.quotes,
    levels: mkt.levels.nq || undefined,
    instrumentLevels: mkt.levels,
    options: opts,
    /* What a day normally moves in each market, so the page can say whether
       the overnight gap is ordinary or outsized. Absent for any market whose
       daily bars did not come back - never estimated. */
    typical: typ,
    headlines: news,
    ...(extra || {})
  };
}
