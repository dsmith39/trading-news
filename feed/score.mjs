/**
 * The headline scorer, shared by the page and the scheduled feed.
 *
 * The block between the markers is byte-identical to the copy inside
 * os/index.html, and CI fails if they drift. Two copies exist because the page
 * is a single file with no build step and no imports, while the feed needs the
 * same scores server-side in order to record them against what prices did next.
 */
import { INSTRUMENTS } from "./instruments.mjs";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---8<--- shared scorer: keep byte-identical to feed/score.mjs ---8<--- */
const LEX_EQ=[
  [/record (high|quarter|revenue|backlog)/i,55],[/beats? (on|estimates|expectations)/i,55],
  [/tops? (estimates|expectations|views)/i,52],[/raises? (guidance|outlook|forecast|target)/i,62],
  [/upgrade[sd]?( to buy| to overweight)?/i,42],[/surge[sd]?|soar[sd]?|rallies|rally|jumps?/i,45],
  [/buyback|repurchase|dividend (hike|increase)/i,38],[/strong demand|demand (is )?(strong|robust)/i,44],
  [/approval|approved|cleared/i,26],[/partnership|landmark deal|wins? (contract|order)/i,34],
  [/ai (capex|spending) (up|rises|accelerat)/i,46],[/settles?( lawsuit)?|dismissed/i,24],
  [/(miss|missed) (on|estimates|expectations)/i,-55],[/cuts? (guidance|outlook|forecast)/i,-64],
  [/downgrade[sd]?/i,-42],[/plunge[sd]?|slump[sd]?|tumble[sd]?|sinks?|craters?/i,-48],
  [/layoffs?|job cuts|restructuring charge/i,-30],[/probe|investigation|antitrust|subpoena/i,-38],
  [/recall|halt(s|ed)? (production|shipments)/i,-40],[/short seller|accounting (issue|irregular)/i,-52],
  [/export (ban|curb|restriction)|blacklist|entity list/i,-50],[/outage|breach|hack(ed)?|ransomware/i,-34],
  [/chip (curb|ban|restriction)/i,-52],[/guidance (below|light|soft)/i,-50],
  [/tariff/i,-36],[/escalat(es|ion)|strikes?|invasion|conflict widens/i,-40],
  [/bankrupt|default|insolven/i,-60],[/capitulat|liquidation|margin call/i,-45],
  /* The everyday price verbs. The lexicon learned the dramatic ones first -
     surge, soar, plunge, crater - and skipped rise, gain, fall, slip, which are
     far commoner in a headline. Three things keep them from misfiring:
       - they score half what the dramatic ones do, because they are weaker
         evidence and a false positive should cost little;
       - they only fire when a MARKET is named first, which is what separates
         "Nasdaq futures rise" from "AI gains' distribution will shape
         inflation" and from "3 Reasons to Buy Nvidia in the Fall";
       - "gains" is split out because it also means "acquires". A price gain is
         followed by a number or the end of the clause; "gains significance"
         and "Gains Nasdaq-100 Weight" are followed by their object, which a
         price move never is. Applying that trailing guard to every verb was
         tried first and was worse: it also threw away "Stock Skyrocketed
         Today" and "Futures Rise as yields sit at 5%".
       - bare "higher" and "lower" are not in the list at all. They are
         adjectives far more often than verbs, and "Stocks To Watch As Higher
         Treasury Yields" is about yields, not about stocks going up. */
  [/\b(stocks?|shares?|equit(y|ies)|markets?|futures|nasdaq|ndx|s&p|spx|dow|russell|wall st(reet)?|indexes|indices)\b[^.!?]{0,30}?\b(rises?|rose|advances?|advanced|climbs?|climbed|rallies|rallied|rebounds?|rebounded|bounces?|bounced|skyrockets?|skyrocketed|zoomed)\b/i,24],
  [/\b(stocks?|shares?|equit(y|ies)|markets?|futures|nasdaq|ndx|s&p|spx|dow|russell|wall st(reet)?|indexes|indices)\b[^.!?]{0,30}?\b(falls?|fell|slips?|slipped|declines?|declined|drops?|dropped|retreats?|retreated|sinks?|sank|sags?|sagged|sell-?off)\b/i,-24],
  [/\b(stocks?|shares?|equit(y|ies)|markets?|futures|nasdaq|ndx|s&p|spx|dow|russell|wall st(reet)?|indexes|indices)\b[^.!?]{0,30}?\bgain(s|ed)?\b(?=[ \t]*(?:[\d$£€]|$|[,;:]))/i,24]
];
const LEX_MACRO=[
  [/inflation (cool|ease|slow|fall|decelerat)/i,58],[/(cooler|softer|below) (than )?(expected|forecast|consensus)/i,52],
  [/rate cut|cuts? rates?|easing cycle|dovish/i,64],[/qt (ends|slows)|balance sheet (runoff ends)/i,44],
  [/disinflation|price pressures ease/i,50],[/soft landing/i,40],[/liquidity injection|stimulus/i,44],
  [/inflation (hot|accelerat|rise|jump|firm)/i,-58],[/(hotter|firmer|above) (than )?(expected|forecast|consensus)/i,-52],
  [/rate hike|hikes? rates?|hawkish|higher for longer/i,-64],[/yields? (surge|spike|jump|climb)/i,-46],
  [/yields? (ease|easing|fall|fell|drop|slip|retreat|tumble|decline)/i,46],
  [/borrowing costs? (ease|easing|fall|drop|tumble|decline)/i,40],
  [/dollar (surge|spike|strength)/i,-32],[/recession|contraction|hard landing/i,-44],
  [/credit (stress|event|spread widen)/i,-50],[/debt ceiling|shutdown|downgrade of us/i,-34],
  [/auction (tails?|weak|poor)/i,-30],[/jobs? (report )?(blowout|strong|beats)/i,-26],
  [/(oil|crude|brent|wti)( prices?)? (surge|spike|jump|climb|soar|rally|rise)/i,-30],
  [/(oil|crude|brent|wti)( prices?)? (fall|drop|tumble|slide|plunge|slump|retreat|dip|ease|pull)/i,30],
  [/unemployment (rises|jumps)/i,22],[/claims (surge|jump|rise)/i,20]
];
const MEGACAP=[["NVDA",/\bnvidia\b|\bnvda\b/i,.26],["AAPL",/\bapple\b|\baapl\b/i,.14],
  ["MSFT",/\bmicrosoft\b|\bmsft\b/i,.16],["AMZN",/\bamazon\b|\bamzn\b/i,.12],
  ["AVGO",/\bbroadcom\b|\bavgo\b/i,.12],["META",/\bmeta\b|\bfacebook\b/i,.10],
  ["GOOGL",/\balphabet\b|\bgoogle\b/i,.11],["TSLA",/\btesla\b|\btsla\b/i,.09],
  ["AMD",/\bamd\b/i,.05],["NFLX",/\bnetflix\b/i,.04]];
/* Words for a price falling mean opposite things depending on whose price it
   is, and the equity lexicon had no way of knowing. On 21 September 2026 the
   Nasdaq gained 2.96% on falling yields and falling crude, and three of the
   headlines that explained it were scored NEGATIVE - "Treasury yields ease as
   global borrowing costs tumble" came out at -30 on the word "tumble", with
   nothing in the sentence about a share price at all.
   So the equity channel is silenced on a headline that names a macro price and
   names nothing equity at all. It drops to no reading rather than to the right
   reading, which is the honest outcome: 0 here means "no phrase matched, judge
   it yourself", and that is far better than confidently inverted. */
const EQ_SUBJECT=/\b(stocks?|shares?|equit(y|ies)|nasdaq|ndx|s&p|dow|russell|index|indexes|indices|futures|etf|earnings|guidance|revenue|profits?|compan(y|ies)|shareholders?)\b/i;
const MACRO_SUBJECT=/\b(yields?|treasur(y|ies)|bonds?|borrowing costs?|oil|crude|brent|wti|gasoline|dollar|gold|bullion)\b/i;

/* Which tracked price a macro headline is actually ABOUT, keyed to the series
   names the instrument registry uses. This is what lets one headline be read
   sixteen different ways: the lexicon supplies a magnitude, and each market's
   own sign on that series supplies the direction. */
const SUBJECTS=[
  ["tnx",/\b(yields?|treasur(y|ies)|bonds?|borrowing costs?|rates? market)\b/i],
  ["cl", /\b(oil|crude|brent|wti|gasoline|opec)\b/i],
  ["gc", /\b(gold|bullion)\b/i],
  ["dxy",/\b(dollar|greenback|dxy)\b/i],
  ["vx", /\b(volatility|vix|fear gauge)\b/i]
];
/* What the macro lexicon's signs MEAN - they were all written from the
   Nasdaq's point of view, which is the market this tool was built for. Read it
   with the same convention as `drivers` in instruments.mjs: -1 is "this price
   going up is bad news here". marketScore() converts from this baseline to
   whichever market is being asked about. */
const LEX_VIEW={tnx:-1,cl:-1,gc:0,dxy:-1,vx:-1};

function subjectOf(s){
  for(const [k,re] of SUBJECTS) if(re.test(s)) return k;
  return null;
}

/**
 * One headline, read for one market.
 *
 * `driverSign` is how that market feels about the price the headline is about
 * (+1 = this price going up is good here), or null when the market has never
 * said. `holdsCompanies` is whether the equity half of the lexicon - beats,
 * guidance, downgrades - means anything for it at all.
 *
 * A market with no declared view scores zero rather than inheriting the
 * Nasdaq's, because "oil fell" is good news for an index and bad news for
 * crude, and silently handing one market another's opinion is how the record
 * fills up with confidently inverted readings.
 */
function marketScore(r,driverSign,holdsCompanies){
  let mac=r.mac||0;
  if(r.subject){
    const view=LEX_VIEW[r.subject];
    if(driverSign==null||!view) mac=0;
    else if(driverSign*view<0) mac=-mac;
  }
  return Math.round(clamp((holdsCompanies?(r.eq||0):0)+mac,-100,100));
}

const HIGH_IMPACT=/fomc|fed |powell|cpi|pce|payroll|nfp|rate decision|nvidia earnings|jobs report|inflation report/i;
const MED_IMPACT=/ppi|retail sales|ism|claims|guidance|earnings|yield|tariff|opec|treasury|downgrade|upgrade/i;

/* A headline is usually two or three clauses, and they can point opposite
   ways. "Equity Markets Fall Intraday; Treasury Yields Jump" is bearish for
   shares twice over - but running the equity word list across the whole string
   let "jump" score the SHARES side as a rally, and the two halves cancelled to
   nearly nothing.
   So the equity list reads only the clauses that are not about a macro price,
   and the macro list only the ones that are. Splitting on commas and
   semicolons alone is deliberate: "as", "after" and "amid" also join clauses,
   and also appear in the middle of perfectly ordinary ones. */
function clauses(s){
  const parts=String(s).split(/\s*[;,]\s*/).filter(x=>x.length>3);
  return parts.length>1?parts:[String(s)];
}

function scoreHeadline(text,regime){
  const s=String(text||""); let eq=0,mac=0,hits=[];
  const cs=clauses(s);
  const eqText=cs.filter(c=>!(MACRO_SUBJECT.test(c)&&!EQ_SUBJECT.test(c))).join(" ; ")||s;
  const macText=cs.filter(c=>MACRO_SUBJECT.test(c)).join(" ; ")||s;
  for(const [re,w] of LEX_EQ)   if(re.test(eqText)){eq+=w; hits.push([re.source.slice(0,28),w]);}
  for(const [re,w] of LEX_MACRO)if(re.test(macText)){mac+=w; hits.push([re.source.slice(0,28),w]);}
  if(eq&&!EQ_SUBJECT.test(s)&&MACRO_SUBJECT.test(s)){eq=0;hits.push(["macro subject, not equity",0]);}
  const negated=/\bnot\b|\bdenies\b|\bdespite\b|\bfails to\b/i.test(s);
  if(negated){eq*=-.55;mac*=-.55;}
  if(regime==="inverse") mac=-mac;                      /* good news is bad news */
  let entity=null,beta=1;
  for(const [t,re,w] of MEGACAP) if(re.test(s)){entity=t;beta=1+w*2.2;break;}
  /* The two halves are kept apart as well as summed. The sum is the Nasdaq's
     reading, which is what the page shows by default; the halves are what
     marketScore() needs to read the same headline for a different market. */
  const eqPart=eq*beta*.62, macPart=mac*.72;
  const impact=HIGH_IMPACT.test(s)?3:MED_IMPACT.test(s)?2:1;
  return {score:Math.round(clamp(eqPart+macPart,-100,100)),impact,entity,
          eq:eqPart,mac:macPart,subject:macPart?subjectOf(s):null,
          channel:Math.abs(mac)>Math.abs(eq)?"macro":"equity",hits:hits.slice(0,4)};
}

/* Topic words match whole words, not substrings. "ai" inside "chairman" tagged
   a large share of the wire as Nvidia and Microsoft news, and "dow" inside
   "down" did the same to the Dow; both were invisible while topics only
   filtered a list on screen, and both started corrupting the record the moment
   the feed began writing scores down. The optional plural keeps "earnings" and
   "deliveries" reading as before. */
const TOPIC_RE=new Map();
function topicHit(text,topics){
  if(!topics||!topics.length) return false;
  const s=String(text||"");
  for(const t of topics){
    let re=TOPIC_RE.get(t);
    if(!re){re=new RegExp("\\b"+t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"s?\\b","i");TOPIC_RE.set(t,re);}
    if(re.test(s)) return true;
  }
  return false;
}
/* ---8<--- end shared scorer ---8<--- */

export { scoreHeadline, marketScore, subjectOf, LEX_EQ, LEX_MACRO, MEGACAP,
         HIGH_IMPACT, MED_IMPACT, LEX_VIEW };

/**
 * Does this story plausibly reach this market? A mirror of the page's
 * touches(), which matches on the same fields under different names (the page
 * builds a view where `key` is `k`). Kept small deliberately: it is the one
 * piece of the page's news factor that has to run server-side, because a score
 * with no market attached cannot be measured against a price.
 */
export function touches(h, I) {
  if (topicHit(h.txt, I.topics)) return true;
  /* A headline about a price reaches every market that has declared an opinion
     about that price, which the topic lists cannot express. Before this,
     "Treasury yields ease as global borrowing costs tumble" - the story that
     explained a 2.96% day on the Nasdaq - reached no market at all, because
     "yields" is in nobody's topic list and nobody wants it in all of them. */
  const subj = h.subject !== undefined ? h.subject : subjectOf(h.txt || "");
  if (subj && driverSignFor(I, subj) != null) return true;
  if (h.entity && I.kind === "stock") return h.entity.toLowerCase() === I.key;
  /* A megacap story reaches the indices that hold the megacaps - not crude,
     gold or the Nikkei, which were swept in while this only filtered a list. */
  if (h.entity && I.giants) return true;
  return false;
}

/** The same dedupe key headlines() uses, so a story is logged once, not once a pull. */
export const keyOf = txt => String(txt || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);

/**
 * How this market feels about the price a headline is about: +1 when that
 * price going up is good news here, null when it has never said.
 *
 * A price is trivially good for itself, which is the case the registry cannot
 * state - crude declares no `cl` driver because "crude moves crude" is not a
 * fact worth writing down, and without this line an oil headline would read as
 * nothing at all for the oil market.
 */
export function driverSignFor(I, subject) {
  if (!subject) return null;
  if (I.key === subject) return 1;
  const d = (I.drivers || {})[subject];
  return Number.isFinite(d) ? d : null;
}

/** One scored headline, read for one instrument. */
export const scoreFor = (r, I) =>
  marketScore(r, driverSignFor(I, r.subject), !!(I.equities || I.kind === "stock"));

/**
 * Score a pull's headlines, tag each with the markets it reaches, and record
 * what it means FOR EACH of them.
 *
 * `score` stays the Nasdaq's reading, which is what the page shows and what
 * every record written before this existed contains. `ms` is the per-market
 * reading, written whenever anything scored at all. They differ exactly where
 * they should: "Oil prices tumble" is +30 for the Nasdaq and -30 for crude,
 * and before this the record carried +30 against the crude tape.
 */
export function scoreAll(rows, regime, modelReadings) {
  return rows.map(h => {
    const s = scoreHeadline(h.txt, regime);
    const tagged = { ...h, entity: s.entity, subject: s.subject };
    const hit = INSTRUMENTS.filter(i => touches(tagged, i));
    const ms = {};
    let any = false;
    for (const i of hit) {
      ms[i.key] = scoreFor(s, i);
      if (ms[i.key] !== 0) any = true;
    }
    const k = keyOf(h.txt);
    /* The model's reading is recorded BESIDE the lexicon's, never instead of
       it. Two readings of the same headline against the same forward returns
       is the only way to answer "is the model actually better" with a number
       rather than an opinion. */
    const ai = modelReadings && modelReadings[k];
    return {
      k, txt: h.txt, src: h.src, ts: h.ts,
      score: s.score, impact: s.impact, channel: s.channel, entity: s.entity,
      subject: s.subject || undefined,
      ms: (any || s.score !== 0) ? ms : undefined,
      ai: ai ? { score: ai.score, why: ai.why || undefined } : undefined,
      mk: hit.map(i => i.key)
    };
  });
}
