/**
 * The pre-open reading: is today shaped like an outsized day?
 *
 * This exists because the console could tell you, after the fact, that the
 * Nasdaq had already moved further than the options market priced — and could
 * tell you nothing at all beforehand. Every one of the six scoring factors is
 * a reading of the moment; none of them says anything about the size of the
 * day you are walking into.
 *
 * What it measures, and what it deliberately does not:
 *
 *   - It measures SIZE. The overnight gap, divided by what a day normally
 *     moves in this market, sorts sessions into ordinary, livelier and
 *     outsized, and the sort holds up: over 454 Nasdaq sessions an outsized
 *     gap doubled the chance of an outsized day.
 *   - It does NOT measure DIRECTION from here. In the same sample, the move
 *     from 9:00 am to the close after a big gap up averaged −0.40% and was
 *     positive 49% of the time. A coin flip with a negative mean. The one
 *     directional thing in the sample is about the WHOLE day rather than the
 *     rest of it: a big gap up almost never finished as a big day down.
 *
 * So the reading is a warning about range, not an invitation to buy, and the
 * page has to say so in as many words. A tool that showed a +1% gap, a 3x
 * lift and nothing else would be read as a buy signal by everybody including
 * its author, which is precisely the failure this repository keeps writing
 * down: a measurement that flatters the thing it measures.
 *
 * The block between the markers is byte-identical to the copy inside
 * os/index.html, for the same reason the scorer's is — one file, no build
 * step — and tools/check-shared.mjs fails if they drift.
 */

/* ---8<--- shared day shape: keep byte-identical to feed/dayshape.mjs ---8<--- */
/* How many completed sessions make up "a typical day" for a market. */
const SHAPE_LOOKBACK=20;

/* What the overnight gap has been worth. Measured on the Nasdaq at 9:00 am New
   York over 454 sessions, 30 April 2024 to 18 September 2026, from hourly bars.
   `big` is how often the day finished more than 1.5% from the previous close;
   `up` and `down` split that by direction; `rest` is the average move from
   9:00 am to the close — the part you could still have traded.

   Re-derive it with `npm run dayshape:study`. These are frequencies in one
   sample of one market over two and a bit years. They are not a forecast, and
   nothing here should be read as one. */
const SHAPE_SAMPLE="454 Nasdaq sessions, Apr 2024 – Sep 2026";
const SHAPE_BASE={big:.207,up:.093,down:.115};
const SHAPE_BANDS=[
  {id:"quiet",   max:.5,      n:240,big:.12,up:.05,down:.07,rest:.05,
   lab:"an ordinary-looking day"},
  {id:"lively",  max:1,       n:128,big:.23,up:.11,down:.12,rest:.01,
   lab:"a livelier day than usual"},
  {id:"outsized",max:Infinity,n:86, big:.42,up:.17,down:.24,rest:-.37,
   lab:"an outsized day"}
];
/* The outsized band split by which way the gap went. This is the only
   direction-flavoured number in here, and it is about how the day FINISHED,
   not about what happens next: `rest` is negative on both sides. */
const SHAPE_DIR={
  up:  {n:51,big:.33,up:.29,down:.04,rest:-.40},
  down:{n:35,big:.54,up:.00,down:.54,rest:-.32}
};

/**
 * z is the gap divided by what a day normally moves in this market, so that
 * one threshold means the same thing in a calm September and a violent April.
 *
 * `phase` decides whether the sample above is quoted at all:
 *   "preopen" - 8:00-9:30 am, the window the sample was measured in
 *   "early"   - overnight, the gap is still forming, so no odds are quoted
 *   "session" - the bell has gone, so this is the day's move and not a gap,
 *               and quoting odds for it would describe something half over
 *
 * Returns null rather than guessing when either input is missing.
 */
function dayShape(gapPct,typical,phase){
  if(!Number.isFinite(gapPct)||!Number.isFinite(typical)||typical<=0) return null;
  const z=gapPct/typical, a=Math.abs(z);
  const band=SHAPE_BANDS.find(b=>a<b.max)||SHAPE_BANDS[SHAPE_BANDS.length-1];
  const dir=z>=0?"up":"down";
  const odds=phase==="preopen"?(band.id==="outsized"?SHAPE_DIR[dir]:band):null;
  return {z:Math.round(z*100)/100,mult:Math.round(a*10)/10,
          gapPct:Math.round(gapPct*100)/100,typical:Math.round(typical*100)/100,
          band:band.id,label:band.lab,dir,phase:phase||"session",
          odds:odds,base:SHAPE_BASE,sample:SHAPE_SAMPLE,lookback:SHAPE_LOOKBACK};
}
/* ---8<--- end shared day shape ---8<--- */

export { dayShape, SHAPE_LOOKBACK, SHAPE_BANDS, SHAPE_DIR, SHAPE_BASE, SHAPE_SAMPLE };

/**
 * What a day normally moves in this market: the mean absolute close-to-close
 * move over the last SHAPE_LOOKBACK completed sessions.
 *
 * `closes` must already have today's unfinished bar removed. Measuring
 * "typical" partly from the very session being judged against it would shrink
 * z on exactly the days it is meant to fire, which is the wrong direction for
 * an error here to go.
 *
 * Returns null when there is not enough history, so the caller leaves the
 * reading absent rather than publishing one computed from four days.
 */
export function typicalMove(closes) {
  const use = (closes || []).filter(Number.isFinite);
  const moves = [];
  for (let i = 1; i < use.length; i++) {
    if (!use[i - 1]) continue;
    moves.push(Math.abs((use[i] / use[i - 1] - 1) * 100));
  }
  const last = moves.slice(-SHAPE_LOOKBACK);
  if (last.length < 10) return null;
  return Math.round((last.reduce((a, b) => a + b, 0) / last.length) * 1000) / 1000;
}

/* ---- the live record ---------------------------------------------------- */

/**
 * Which part of the New York day a moment falls in, for the feed's own use.
 *
 * The page works this out from sessionOf(), which knows about holidays and the
 * daily break and much else the feed does not need. These two only have to
 * agree on one boundary — 8:00 to 9:30 am, the window the calibration was
 * measured in — and the minutes below are copied from that function's `premkt`
 * branch deliberately, so a reader comparing them sees the same numbers.
 */
const MINS = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York",
  hour12: false, hour: "2-digit", minute: "2-digit", weekday: "short" });
export function phaseAt(ts) {
  const p = MINS.formatToParts(new Date(ts)).reduce((a, x) => (a[x.type] = x.value, a), {});
  if (p.weekday === "Sat" || p.weekday === "Sun") return "closed";
  const min = (+p.hour % 24) * 60 + +p.minute;
  if (min >= 480 && min < 570) return "preopen";          // 08:00–09:30
  if (min < 480 || min >= 1080) return "early";
  return "session";
}

/**
 * The readings worth writing down from one pull: every market with a gap and a
 * typical day, taken in the pre-open window and nowhere else.
 *
 * Nowhere else because the calibration was measured at 9:00 am. A reading
 * logged at 2:00 pm is the day's travel rather than its gap, and joining it to
 * how the day finished would be scoring a forecast against something it had
 * already watched happen.
 */
export function shapesFrom(snap) {
  const t = snap?.ts || Date.now();
  if (phaseAt(t) !== "preopen") return [];
  const out = [];
  for (const [k, q] of Object.entries(snap?.quotes || {})) {
    const typical = snap?.typical?.[k];
    if (!Number.isFinite(q?.last) || !Number.isFinite(q?.open) || !q.open) continue;
    const sh = dayShape((q.last / q.open - 1) * 100, typical, "preopen");
    if (sh) out.push({ k, gap: sh.gapPct, typical: sh.typical, z: sh.z, band: sh.band, pc: q.open });
  }
  return out;
}
