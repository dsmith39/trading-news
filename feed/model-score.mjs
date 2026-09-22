/**
 * Reading the wire with a model instead of a word list.
 *
 * This is the one thing in this repository that breaks a stated invariant, so
 * the trade is written down rather than assumed. CLAUDE.md said "the score is
 * not AI", deliberately: a keyword lexicon is auditable, reproducible and
 * free, and the stack held no credential anywhere. Turning this on costs all
 * three. It is off unless ANTHROPIC_API_KEY is set, and the lexicon keeps
 * running underneath either way — see the measurement note below.
 *
 * What it buys, measured on 1,118 recorded headlines: the word list reads 46%
 * of the stories that reach a given market, and most of what it misses is not
 * lexicon-shaped — corporate actions ("Amazon taps the UK bond market to fund
 * its AI buildout"), index mechanics ("SpaceX Nasdaq-100 reweighting fuels
 * passive demand", which is forced buying and no keyword will ever catch it),
 * and stories whose meaning is in what the words are ABOUT.
 *
 * Three things keep it honest and affordable:
 *
 *   - **Only headlines nobody has scored before.** The record already tracks
 *     what it has seen, so a pull scores the two or three stories that are new
 *     rather than the hundred and twenty on the wire. That is the difference
 *     between about $10 a month and about $290.
 *   - **The lexicon still runs.** Both readings are recorded, so the
 *     scoreboard can answer "is the model actually better" with the same
 *     forward-return machinery that judges the lexicon, rather than the
 *     question being settled by assumption.
 *   - **It fails soft, always.** Any error — no key, rate limit, malformed
 *     reply — logs and returns nothing. The feed is the product; this is an
 *     improvement to it and may never take it down.
 */
import { byKey } from "./instruments.mjs";

const log = (...a) => console.error(...a);

/** Bulk classification, so the cheapest sensible ceiling. */
const MAX_TOKENS = 8000;
/** Never spend more than this many headlines' worth on one pull. */
export const MAX_PER_PULL = 40;

export const MODEL = process.env.SCORER_MODEL || "claude-opus-5";

/* Stable, so it caches. Everything that varies goes in the user turn. */
const SYSTEM =
  "You score financial headlines for what they mean for one specific market over the next few hours.\n\n" +
  "Rules that matter more than coverage:\n" +
  "- 0 means you genuinely cannot tell. Opinion pieces, question headlines, stories about companies too " +
  "small to move the market, retrospectives — all 0. A gap is far better than a guess.\n" +
  "- A story about a price is about what that price means FOR THIS MARKET. Falling yields are good for " +
  "the Nasdaq and bad for the dollar-yen. Falling oil is good for an equity index and bad for crude.\n" +
  "- Size the number by how far it could actually move this market today, not by how dramatic it sounds.\n" +
  "- Never invent a headline and never skip one. Every headline gets a row, even if that row is 0.\n\n" +
  "Reply with nothing but a JSON array: [{\"n\": 1, \"score\": -35, \"why\": \"six words\"}, ...]";

/**
 * Score headlines for one market. Returns { key: {score, why} }, empty on any
 * failure at all.
 *
 * @param rows   [{ k, txt }] - the dedupe key and the headline
 * @param mktKey which instrument this reading is for
 */
export async function scoreWithModel(rows, mktKey = "nq") {
  if (!process.env.ANTHROPIC_API_KEY) return {};
  const I = byKey(mktKey);
  if (!I || !rows || !rows.length) return {};
  const batch = rows.slice(0, MAX_PER_PULL);

  try {
    /* Loaded here rather than at the top of the file on purpose. Without a key
       this function returns before this line, so the default build needs no
       dependency at all and `npm run feed` works in a clean checkout - which is
       the property the rest of the feed is built around ("Node's built-in fetch
       only"). If the SDK is genuinely missing, the catch below reports it and
       the feed carries on with the lexicon. */
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic();
    const listing = batch.map((r, i) => (i + 1) + ". " + r.txt).join("\n");
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      /* A bulk classifier does not need to deliberate, and effort is the first
         lever that trades quality for spend. */
      output_config: { effort: "low" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{
        role: "user",
        content: "Market: " + I.name + " (" + I.short + "). " + I.note +
          "\n\nHeadlines:\n" + listing
      }]
    });

    if (response.stop_reason === "refusal") {
      log("  ! model scorer declined (" + (response.stop_details?.category || "no category") + ")");
      return {};
    }
    const text = response.content
      .filter(b => b.type === "text").map(b => b.text).join("");
    const m = text.match(/\[[\s\S]*\]/);
    if (!m) { log("  ! model scorer returned no JSON array"); return {}; }

    const parsed = JSON.parse(m[0]);
    const out = {};
    let used = 0;
    for (const r of Array.isArray(parsed) ? parsed : []) {
      const v = Number(r && r.score), n = Number(r && r.n);
      const row = Number.isFinite(n) ? batch[n - 1] : null;
      if (!row || !Number.isFinite(v)) continue;
      out[row.k] = { score: Math.max(-100, Math.min(100, Math.round(v))),
                     why: String(r.why || "").slice(0, 120) };
      used++;
    }
    const u = response.usage || {};
    log("  " + used + "/" + batch.length + " headlines read by " + MODEL +
        " (" + (u.input_tokens || 0) + " in, " + (u.output_tokens || 0) + " out, " +
        (u.cache_read_input_tokens || 0) + " cached)");
    return out;
  } catch (e) {
    /* Every failure path lands here on purpose. The feed is the product. */
    log("  ! model scorer skipped — " + (e && e.message ? e.message : String(e)));
    return {};
  }
}

/** Is it switched on at all? Used to keep the log honest about what ran. */
export const modelScoringOn = () => !!process.env.ANTHROPIC_API_KEY;
