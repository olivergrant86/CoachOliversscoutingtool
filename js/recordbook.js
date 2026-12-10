/* recordbook.js — Duncan Record Book: look back across Duncan Demon seasons.
 *
 * A "season" is any scouting record whose name mentions Duncan (or Demons) and a year, e.g.
 * "2022 Duncan" or "2025 Duncan Demons". Inside it, our team is the Duncan / Demons team with
 * the most games. (GameChanger exports don't carry the year, so it comes from the record name.)
 *
 * Pick any number of seasons and the page shows:
 *   • Category leaders — who led each stat in each season, with a ★ on the best of them.
 *   • Top 10 single seasons — any stat, every player-season from the seasons picked.
 *   • Team seasons side by side.
 * Uses aggregateGameLogStats / aggregatePitchingStats (gamelog-parser.js) and computeBattingMetrics
 * (reports.js), so the numbers match the rest of the app. Globals start with rb/RB_.
 */

// ---------- tunable rules ----------
const RB_MIN_PA_PER_GAME = 1.5;   // rate stats (AVG, OPS…) need this many PA per team game
const RB_MIN_IP_PER_GAME = 0.5;   // pitching rate stats (ERA, WHIP…) need this many IP per team game
const RB_INNINGS = 7;             // high school game length, for ERA and per-7 rates
const RB_US = /duncan|demons/i;

let rbPicked = null;        // Set of season ids picked; null = not chosen yet (all)
let rbTopCat = "OPS";       // the Top 10 table's stat
let rbTab = "single";       // "single" | "career" | "search"
const RB_PS_C = { logo: "img/devil-card.png", rank: "rb-rk", top: "rb-rk-top", of: "rb-of", grp: "rb-group", cat: "rb-cat", dim: "rb-dim", yr: "rb-yr", left: "", scroll: "rb-scroll",
  tbl: "rb-tbl", ltbl: "rb-tbl", h4: "rb-h4", card: "rb-section", pname: "rb-pname", msg: "rb-sub", picks: "rb-picks", pick: "rb-chip", input: "rb-input" };

function rbEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const rb3 = v => v == null || !isFinite(v) ? "—" : v.toFixed(3).replace(/^0/, "");
const rb2 = v => v == null || !isFinite(v) ? "—" : v.toFixed(2);
const rb1 = v => v == null || !isFinite(v) ? "—" : v.toFixed(1);
const rbInt = v => v == null ? "—" : String(Math.round(v));
const rbPct = v => v == null || !isFinite(v) ? "—" : Math.round(v) + "%";
const rbIp = outs => `${Math.floor(outs / 3)}.${outs % 3}`;

/* ===================== seasons ===================== */

function rbSeasons() {
  if (typeof state === "undefined" || !state || !state.opponents) return [];
  const out = [];
  Object.values(state.opponents).forEach(opp => {
    const yr = /\b(19|20)\d\d\b/.exec(opp.name || "");
    if (!yr || !RB_US.test(opp.name || "")) return;
    const counts = {};
    (opp.gameLogs || []).forEach(g => [g.homeTeamName, g.visitorTeamName].forEach(t => { if (t && RB_US.test(t)) counts[t] = (counts[t] || 0) + 1; }));
    const team = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    if (!team) return;
    out.push({ id: opp.id, year: +yr[0], name: opp.name, team, games: counts[team] });
  });
  out.sort((a, b) => a.year - b.year || a.name.localeCompare(b.name));
  // Two records for one year: tell them apart by name.
  out.forEach(s => { s.label = out.filter(x => x.year === s.year).length > 1 ? `${s.year} (${s.name})` : String(s.year); });
  return out;
}

// Every hitter and pitcher line for one season, plus team totals.
function rbSeasonStats(season) {
  const opp = state.opponents[season.id];
  const T = season.team;
  const logs = (opp.gameLogs || []).filter(g => g.homeTeamName === T || g.visitorTeamName === T);
  const all = k => logs.flatMap(g => g[k] || []);
  const bat = aggregateGameLogStats(
    all("events").filter(e => e.team === T), all("steals").filter(s => s.team === T), all("scores").filter(s => s.team === T), [], [], []);
  const pit = aggregatePitchingStats(
    all("events").filter(e => e.pitcherTeam === T), all("scores").filter(s => s.pitcherTeam === T),
    all("outsLog").filter(o => o.team === T), all("wildPitches").filter(w => w.team === T), all("steals").filter(s => s.pitcherTeam === T));

  // Games each player appeared in (batting / pitching).
  const gBat = {}, gPit = {};
  logs.forEach(g => {
    new Set((g.events || []).filter(e => e.team === T && e.batter).map(e => e.batter)).forEach(n => { gBat[n] = (gBat[n] || 0) + 1; });
    new Set((g.events || []).filter(e => e.pitcherTeam === T && e.pitcher).map(e => e.pitcher)).forEach(n => { gPit[n] = (gPit[n] || 0) + 1; });
  });

  const hitters = Object.values(bat).filter(t => t.PA > 0 && (!t.team || t.team === T) && t.name).map(t => {
    const m = computeBattingMetrics(t);
    return {
      name: t.name, season, G: gBat[t.name] || 0, PA: t.PA, AB: t.AB, H: t.H, "2B": t["2B"], "3B": t["3B"], HR: t.HR, RBI: t.RBI, R: t.RunsScored,
      BB: t.BB, HBP: t.HBP, SB: t.SB, XBH: t.XBH, TB: m.totalBases, K: t.K,
      AVG: t.AB ? m.avg : null, OBP: t.PA ? m.obp : null, SLG: t.AB ? m.slg : null, OPS: t.PA ? m.ops : null,
      KPCT: t.PA ? t.K / t.PA * 100 : null,
    };
  });
  const pitchers = Object.values(pit).filter(p => p.battersFaced > 0 && p.name && !/unidentified/i.test(p.name)).map(p => {
    const ip = p.outs / 3;
    const ab = p.battersFaced - p.BB - p.HBP;
    return {
      name: p.name, season, G: gPit[p.name] || 0, outs: p.outs, IP: ip, BF: p.battersFaced, K: p.K, BB: p.BB, HBP: p.HBP, H: p.H, ER: p.ER, R: p.R,
      P: p.pitchesThrown || 0, S: p.strikesThrown || 0,
      ERA: ip ? p.ER / ip * RB_INNINGS : null, WHIP: ip ? (p.H + p.BB + p.HBP) / ip : null,
      K7: ip ? p.K / ip * RB_INNINGS : null, BB7: ip ? (p.BB + p.HBP) / ip * RB_INNINGS : null,
      OAVG: ab > 0 ? p.H / ab : null, STRK: p.pitchesThrown ? p.strikesThrown / p.pitchesThrown * 100 : null,
    };
  });

  // Team line: runs both ways and the win-loss record from the play-by-play.
  let w = 0, l = 0, rf = 0, ra = 0;
  logs.forEach(g => {
    const sc = g.scores || [];
    const f = sc.filter(s => s.team === T).length, a = sc.filter(s => s.team && s.team !== T && s.team !== "Unknown").length;
    rf += f; ra += a; if (f > a) w++; else if (a > f) l++;
  });
  const sum = (list, k) => list.reduce((a, x) => a + (x[k] || 0), 0);
  const tb = { PA: sum(hitters, "PA"), AB: sum(hitters, "AB"), H: sum(hitters, "H"), BB: sum(hitters, "BB"), HBP: sum(hitters, "HBP"), TB: sum(hitters, "TB") };
  const outs = sum(pitchers, "outs"), ip = outs / 3;
  const team = {
    games: logs.length, w, l, rpg: logs.length ? rf / logs.length : null, rapg: logs.length ? ra / logs.length : null,
    AVG: tb.AB ? tb.H / tb.AB : null, OBP: tb.PA ? (tb.H + tb.BB + tb.HBP) / tb.PA : null, SLG: tb.AB ? tb.TB / tb.AB : null,
    HR: sum(hitters, "HR"), SB: sum(hitters, "SB"), XBH: sum(hitters, "XBH"),
    ERA: ip ? sum(pitchers, "ER") / ip * RB_INNINGS : null, WHIP: ip ? (sum(pitchers, "H") + sum(pitchers, "BB")) / ip : null,
    K: sum(pitchers, "K"), K7: ip ? sum(pitchers, "K") / ip * RB_INNINGS : null,
  };
  if (team.OBP != null && team.SLG != null) team.OPS = team.OBP + team.SLG;
  return { season, hitters, pitchers, team, qualPA: Math.ceil(logs.length * RB_MIN_PA_PER_GAME), qualOuts: Math.ceil(logs.length * RB_MIN_IP_PER_GAME * 3) };
}

/* ===================== categories ===================== */

// [key, label, kind ("bat"|"pit"), higher is better?, rate stat (needs to qualify)?, format]
const RB_CATS = [
  ["AVG", "Batting average", "bat", true, true, rb3],
  ["OBP", "On-base %", "bat", true, true, rb3],
  ["SLG", "Slugging %", "bat", true, true, rb3],
  ["OPS", "OPS", "bat", true, true, rb3],
  ["H", "Hits", "bat", true, false, rbInt],
  ["2B", "Doubles", "bat", true, false, rbInt],
  ["3B", "Triples", "bat", true, false, rbInt],
  ["HR", "Home runs", "bat", true, false, rbInt],
  ["XBH", "Extra-base hits", "bat", true, false, rbInt],
  ["TB", "Total bases", "bat", true, false, rbInt],
  ["RBI", "RBI", "bat", true, false, rbInt],
  ["R", "Runs scored", "bat", true, false, rbInt],
  ["BB", "Walks", "bat", true, false, rbInt],
  ["SB", "Stolen bases", "bat", true, false, rbInt],
  ["KPCT", "Hardest to strike out (K%)", "bat", false, true, rbPct],
  ["ERA", "ERA (per 7 innings)", "pit", false, true, rb2],
  ["WHIP", "WHIP", "pit", false, true, rb2],
  ["OAVG", "Opponent batting avg", "pit", false, true, rb3],
  ["K", "Strikeouts (pitching)", "pit", true, false, rbInt],
  ["K7", "Strikeouts per 7 inn", "pit", true, true, rb1],
  ["BB7", "Fewest walks per 7 inn", "pit", false, true, rb1],
  ["IP", "Innings pitched", "pit", true, false, (v, p) => p ? rbIp(p.outs) : rb1(v)],
  ["STRK", "Strike %", "pit", true, true, rbPct],
];
const RB_CAT = Object.fromEntries(RB_CATS.map(c => [c[0], c]));

// Players who count for a category in their season (rate stats need to qualify).
function rbPool(st, cat) {
  const [key, , kind, , rate] = cat;
  const list = kind === "bat" ? st.hitters : st.pitchers;
  return list.filter(p => p[key] != null && isFinite(p[key]) && (!rate || (kind === "bat" ? p.PA >= st.qualPA : p.outs >= st.qualOuts)));
}
function rbBetter(cat, a, b) { return cat[3] ? a > b : a < b; }
function rbSame(a, b) { return Math.abs(a - b) < 1e-9; }

// The leader(s) of one category in one season — ties share it.
function rbLeader(st, cat) {
  const pool = rbPool(st, cat);
  if (!pool.length) return null;
  let best = pool[0][cat[0]];
  pool.forEach(p => { if (rbBetter(cat, p[cat[0]], best)) best = p[cat[0]]; });
  if (cat[3] && best <= 0) return null; // nobody has any (e.g. no triples)
  return { value: best, players: pool.filter(p => rbSame(p[cat[0]], best)) };
}


/* ===================== careers ===================== */
// A player's career = every picked season he shows up in, added together. GameChanger spells
// names differently from year to year ("C Barham", "Colten" / "Colton", "Matt" / "Matthew"), so
// names are matched loosely — but only when it's safe:
//   • the seasons don't overlap (two names in the same season are two players), and
//   • they're at most RB_CAREER_SPAN years apart (high school is four seasons);
//   • first + last name: one of them must match exactly (nicknames count), the other may be off
//     by a letter; an initial ("C Barham") joins a full name only if exactly one fits.
// Every combine is listed on the page, and a coach can mark any pair "not the same player".
const RB_CAREER_SPAN = 3;
const RB_CAREER_MIN_SEASONS = 2; // to lead a career category, a player needs this many seasons (batting for hitting, pitching for pitching)
const RB_NICKS = [
  ["matt", "matthew"], ["mike", "michael", "mikey"], ["will", "william", "bill", "billy", "liam"], ["bob", "robert", "rob", "robbie", "bobby"],
  ["jake", "jacob"], ["alex", "alexander"], ["chris", "christopher"], ["tony", "anthony"], ["josh", "joshua"],
  ["zach", "zachary", "zack", "zak"], ["sam", "samuel", "sammy"], ["ben", "benjamin"], ["dan", "daniel", "danny"],
  ["tom", "thomas", "tommy"], ["jim", "james", "jimmy", "jamie"], ["joe", "joseph", "joey"], ["nate", "nathan", "nathaniel"],
  ["andy", "andrew", "drew"], ["cam", "cameron"], ["nick", "nicholas", "nic"], ["johnny", "john", "jon", "jonathan", "jack"],
  ["dave", "david"], ["steve", "steven", "stephen"], ["tim", "timothy"], ["ed", "eddie", "edward"], ["ted", "teddy", "theodore", "theo"],
  ["greg", "gregory"], ["jeff", "jeffrey"], ["ricky", "rick", "richard", "rich", "dick"], ["charlie", "charles", "chuck"],
  ["gabe", "gabriel"], ["isaac", "ike"], ["jose", "pepe"], ["kenny", "ken", "kenneth"], ["larry", "lawrence"], ["max", "maxwell"],
  ["pat", "patrick"], ["pete", "peter"], ["ron", "ronald", "ronnie"], ["tj", "t.j."], ["jd", "j.d."], ["cj", "c.j."],
];
const RB_NICK = {};
RB_NICKS.forEach((g, i) => g.forEach(n => { RB_NICK[n] = i; }));

function rbNorm(name) {
  const words = String(name || "").toLowerCase().replace(/[.'’`]/g, "").replace(/[-_,]/g, " ").split(/\s+/)
    .filter(w => w && !/^(jr|sr|ii|iii|iv)$/.test(w));
  if (!words.length) return { first: "", last: "" };
  if (words.length === 1) return { first: "", last: words[0] };
  return { first: words[0], last: words.slice(1).join("") };
}
function rbLev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// Off by one letter (only for real words — "Hitter1" vs "Hitter2" are different players).
function rbTypo(a, b) {
  return a.length >= 4 && b.length >= 4 && /^[a-z]+$/.test(a) && /^[a-z]+$/.test(b) && rbLev(a, b) <= 1;
}
function rbFirstSame(a, b) {
  return a === b || (RB_NICK[a] != null && RB_NICK[a] === RB_NICK[b]) ||
    (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
}
// "exact" | "close" | "initial" | null
function rbNameMatch(x, y) {
  const a = rbNorm(x), b = rbNorm(y);
  if (!a.last || !b.last) return null;
  if (a.first === b.first && a.last === b.last) return "exact";
  const lastSame = a.last === b.last, lastClose = lastSame || rbTypo(a.last, b.last);
  if (!lastClose) return null;
  if (!a.first || !b.first) return null; // a lone last name could be anybody
  if (a.first.length === 1 || b.first.length === 1) return lastSame && a.first[0] === b.first[0] ? "initial" : null;
  if (rbFirstSame(a.first, b.first)) return "close";
  if (lastSame && rbTypo(a.first, b.first)) return "close";
  return null;
}
const rbPairKey = (a, b) => [a, b].map(n => n.trim()).sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())).join("|");

// Coaches' "not the same player" calls, kept on the Duncan season records so they sync.
function rbNotSame() {
  const out = new Set();
  rbSeasons().forEach(s => ((state.opponents[s.id] || {}).rbNotSame || []).forEach(k => out.add(k)));
  return out; // as saved (for showing); compare with rbNotSameLower
}

function rbCareer(stats, picked) {
  const notSame = new Set([...rbNotSame()].map(k => k.toLowerCase()));
  // One entry per name per season, holding that season's batting and pitching lines.
  const entries = {};
  picked.forEach(s => {
    const st = stats[s.id];
    const add = (p, kind) => {
      const k = s.id + "\u0000" + p.name;
      const e = entries[k] || (entries[k] = { name: p.name, season: s, bat: null, pit: null });
      e[kind] = p;
    };
    st.hitters.forEach(p => add(p, "bat"));
    st.pitchers.forEach(p => add(p, "pit"));
  });
  const list = Object.values(entries);
  const firstLen = e => rbNorm(e.name).first.length;
  const size = e => (e.bat ? e.bat.PA : 0) + (e.pit ? e.pit.BF : 0);
  list.sort((a, b) => (firstLen(b) > 1) - (firstLen(a) > 1) || size(b) - size(a) || b.season.year - a.season.year);

  const people = [], unsure = [];
  list.forEach(e => {
    const fits = people.filter(p => {
      if (p.entries.some(x => x.season.id === e.season.id)) return false;
      const years = p.entries.map(x => x.season.year).concat(e.season.year);
      if (Math.max(...years) - Math.min(...years) > RB_CAREER_SPAN) return false;
      return p.entries.every(x => {
        if (x.name === e.name) return true;
        if (notSame.has(rbPairKey(x.name, e.name).toLowerCase())) return false;
        return !!rbNameMatch(x.name, e.name);
      });
    });
    // Several fit: an exact spelling wins; otherwise leave it on its own and say so.
    const exact = fits.length > 1 ? fits.filter(p => p.entries.some(x => x.name === e.name)) : fits;
    if (exact.length === 1) exact[0].entries.push(e);
    else {
      if (fits.length > 1) unsure.push({ name: e.name, season: e.season.label, options: fits.map(p => `${rbCareerName(p)} (${p.entries.map(x => x.season.label).sort().join(", ")})`) });
      people.push({ entries: [e] });
    }
  });

  const merges = [];
  people.forEach(p => {
    p.name = rbCareerName(p);
    p.entries.sort((a, b) => a.season.year - b.season.year);
    p.yrs = p.entries.map(x => x.season.label).join(", ");
    p.nSeasons = p.entries.length;
    const others = [...new Set(p.entries.map(x => x.name))].filter(n => n !== p.name);
    others.forEach(n => merges.push({ name: p.name, other: n, seasons: p.entries.filter(x => x.name === n).map(x => x.season.label).join(", ") }));
  });

  const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const hitters = [], pitchers = [];
  people.forEach(p => {
    const b = p.entries.map(x => x.bat).filter(Boolean);
    if (b.length) {
      const t = {}; ["G", "PA", "AB", "H", "2B", "3B", "HR", "RBI", "R", "BB", "HBP", "SB", "XBH", "TB", "K"].forEach(k => { t[k] = sum(b, k); });
      hitters.push(Object.assign(t, {
        name: p.name, yrs: p.yrs, nSeasons: b.length,
        AVG: t.AB ? t.H / t.AB : null, OBP: t.PA ? (t.H + t.BB + t.HBP) / t.PA : null, SLG: t.AB ? t.TB / t.AB : null,
        KPCT: t.PA ? t.K / t.PA * 100 : null,
      }));
      const h = hitters[hitters.length - 1];
      h.OPS = h.OBP != null && h.SLG != null ? h.OBP + h.SLG : null;
      p.bat = h;
    }
    const q = p.entries.map(x => x.pit).filter(Boolean);
    if (q.length) {
      const t = {}; ["G", "outs", "BF", "K", "BB", "HBP", "H", "ER", "R", "P", "S"].forEach(k => { t[k] = sum(q, k); });
      const ip = t.outs / 3, ab = t.BF - t.BB - t.HBP;
      pitchers.push(Object.assign(t, {
        name: p.name, yrs: p.yrs, nSeasons: q.length, IP: ip,
        ERA: ip ? t.ER / ip * RB_INNINGS : null, WHIP: ip ? (t.H + t.BB + t.HBP) / ip : null,
        K7: ip ? t.K / ip * RB_INNINGS : null, BB7: ip ? (t.BB + t.HBP) / ip * RB_INNINGS : null,
        OAVG: ab > 0 ? t.H / ab : null, STRK: t.P ? t.S / t.P * 100 : null,
      }));
      p.pit = pitchers[pitchers.length - 1];
    }
  });
  // Career rate stats need a full qualifying season's worth (the biggest of the seasons picked).
  const minPA = Math.max(0, ...picked.map(s => stats[s.id].qualPA));
  const minOuts = Math.max(0, ...picked.map(s => stats[s.id].qualOuts));
  return { hitters, pitchers, merges, unsure, minPA, minOuts, players: people.length, people };
}

// Players who can lead a career category: RB_CAREER_MIN_SEASONS seasons, and rate stats need minPA / minOuts.
function rbCareerPool(car, cat) {
  const [key, , kind, , rate] = cat;
  const list = kind === "bat" ? car.hitters : car.pitchers;
  return list.filter(p => p.nSeasons >= RB_CAREER_MIN_SEASONS && p[key] != null && isFinite(p[key]) && (!rate || (kind === "bat" ? p.PA >= car.minPA : p.outs >= car.minOuts)));
}
function rbCareerLeader(car, cat) {
  const pool = rbCareerPool(car, cat);
  if (!pool.length) return null;
  let best = pool[0][cat[0]];
  pool.forEach(p => { if (rbBetter(cat, p[cat[0]], best)) best = p[cat[0]]; });
  if (cat[3] && best <= 0) return null;
  return { value: best, players: pool.filter(p => rbSame(p[cat[0]], best)) };
}

// Which spelling to show: the fullest first name, then the most recent season.
function rbCareerName(p) {
  return p.entries.slice().sort((a, b) => rbNorm(b.name).first.length - rbNorm(a.name).first.length || b.season.year - a.season.year || b.name.length - a.name.length)[0].name;
}

// Table columns: [key, header, format code] — the same codes the team sites use.
const RB_CAREER_HIT_COLS = [["G", "G", "i"], ["PA", "PA", "i"], ["AVG", "AVG", "3"], ["OBP", "OBP", "3"], ["SLG", "SLG", "3"], ["OPS", "OPS", "3"],
  ["H", "H", "i"], ["2B", "2B", "i"], ["3B", "3B", "i"], ["HR", "HR", "i"], ["RBI", "RBI", "i"], ["R", "R", "i"], ["BB", "BB", "i"], ["SB", "SB", "i"]];
const RB_CAREER_PIT_COLS = [["G", "G", "i"], ["IP", "IP", "ip"], ["ERA", "ERA", "2"], ["WHIP", "WHIP", "2"], ["K", "K", "i"], ["BB", "BB", "i"],
  ["H", "H", "i"], ["OAVG", "Opp AVG", "3"], ["K7", "K/7", "1"], ["STRK", "Strike %", "pct"]];
const RB_RATE_KEYS = new Set(RB_CATS.filter(c => c[4]).map(c => c[0]));
function rbFmtCode(code, v, row) {
  if (code === "ip") return row ? rbIp(row.outs) : rb1(v);
  return ({ "3": rb3, "2": rb2, "1": rb1, i: rbInt, pct: rbPct })[code](v);
}

let rbCareerKind = "bat";     // career table: hitters or pitchers
let rbCareerSort = { bat: "H", pit: "IP" };
let rbCareerAll = false;      // show every player, not just the top 25

function rbCareerHtml(car, picked) {
  // Career leaders, one row per category.
  let group = "";
  const leadRows = RB_CATS.map(cat => {
    const g = cat[2] === "bat" ? "Hitting" : "Pitching";
    const head = g !== group ? (group = g, `<tr class="rb-group mc-g"><td class="rb-cat">${g}</td><td></td><td></td><td></td></tr>`) : "";
    const ld = rbCareerLeader(car, cat);
    if (!ld) return head + `<tr><td class="rb-cat">${rbEsc(cat[1])}</td><td><span class="rb-none">—</span></td><td></td><td></td></tr>`;
    const who = ld.players.length > 3 ? `${ld.players.length} tied` : ld.players.map(p => rbEsc(p.name)).join(" / ");
    return head + `<tr><td class="rb-cat">${rbEsc(cat[1])}</td><td class="rb-name">${who}</td><td class="rb-num" style="font-weight:800;">${cat[5](ld.value, ld.players[0])}</td><td>${ld.players.length <= 3 ? ld.players.map(p => rbEsc(p.yrs)).join(" / ") : ""}</td></tr>`;
  }).join("");

  // Career stats table.
  const isBat = rbCareerKind === "bat";
  const cols = isBat ? RB_CAREER_HIT_COLS : RB_CAREER_PIT_COLS;
  const key = rbCareerSort[rbCareerKind];
  const cat = RB_CAT[key];
  const hi = cat ? cat[3] : true;
  let rows = (isBat ? car.hitters : car.pitchers).filter(p => p[key] != null && isFinite(p[key]));
  if (RB_RATE_KEYS.has(key)) rows = rows.filter(p => isBat ? p.PA >= car.minPA : p.outs >= car.minOuts);
  rows.sort((a, b) => (hi ? b[key] - a[key] : a[key] - b[key]) || a.name.localeCompare(b.name));
  const shown = rbCareerAll ? rows : rows.slice(0, 25);
  const sortCol = cols.find(c => c[0] === key) || cols[0];
  const opts = cols.filter(c => c[0] !== "G").map(c => `<option value="${c[0]}"${c[0] === key ? " selected" : ""}>${rbEsc(RB_CAT[c[0]] ? RB_CAT[c[0]][1] : c[1])}</option>`).join("");
  const body = shown.map((p, i) => `<tr><td class="rb-rank">${i + 1}</td><td><span class="rb-name">${rbEsc(p.name)}</span></td><td class="mc-sc rb-num" style="font-weight:800;">${rbFmtCode(sortCol[2], p[key], p)}</td><td style="white-space:nowrap;">${rbEsc(p.yrs)}</td>` +
    cols.map(c => `<td class="rb-num${c[0] === key ? " mc-so" : ""}"${c[0] === key ? ' style="font-weight:800;"' : ""}>${rbFmtCode(c[2], p[c[0]], p)}</td>`).join("") + `</tr>`).join("");

  const mergeList = car.merges.length ? `<ul class="rb-merge">${car.merges.map(m =>
    `<li><b>${rbEsc(m.name)}</b> also appears as <b>${rbEsc(m.other)}</b> (${rbEsc(m.seasons)}) <button class="btn small rb-noprint" type="button" data-rb-notsame="${rbEsc(rbPairKey(m.name, m.other))}">Not the same player</button></li>`).join("")}</ul>` : `<p class="rb-sub">No names needed combining.</p>`;
  const apart = [...rbNotSame()];
  const apartList = apart.length ? `<p class="rb-sub" style="margin-top:8px;">Kept apart by a coach: ${apart.map(k => `${rbEsc(k.split("|").join(" & "))} <button class="btn small rb-noprint" type="button" data-rb-same="${rbEsc(k)}">Combine again</button>`).join(" · ")}</p>` : "";
  const unsure = car.unsure.length ? `<p class="rb-sub" style="margin-top:8px;">Left on their own because more than one player fits: ${car.unsure.map(u => `${rbEsc(u.name)} (${rbEsc(u.season)}) — ${u.options.map(rbEsc).join(" or ")}`).join("; ")}.</p>` : "";

  return `<div class="rb-section"><h3>Career leaders</h3>
      <p class="rb-sub">Each player's seasons added together (${rbEsc(picked.map(s => s.label).join(", "))}). To lead a category a player needs at least ${RB_CAREER_MIN_SEASONS} seasons (seasons batting for hitting, seasons pitching for pitching). Career AVG, OPS, ERA and other rates need ${car.minPA} PA / ${Math.round(car.minOuts / 3)} innings — a full qualifying season's worth.</p>
      <div class="rb-scroll mc-wrap"><table class="rb-tbl mc-rec"><thead><tr><th class="rb-cat">Category</th><th>Player</th><th class="rb-num">Career</th><th>Seasons</th></tr></thead><tbody>${leadRows}</tbody></table></div></div>
    <div class="rb-section"><h3>Career stats</h3>
      <div class="rb-top-row rb-noprint">
        <label style="font-weight:700;font-size:14px;">Show <select id="rbCareerKind"><option value="bat"${isBat ? " selected" : ""}>Hitters</option><option value="pit"${isBat ? "" : " selected"}>Pitchers</option></select></label>
        <label style="font-weight:700;font-size:14px;">Sort by <select id="rbCareerSort">${opts}</select></label>
        <span class="rb-sub" style="margin:0;">${rows.length} ${isBat ? "hitters" : "pitchers"}${RB_RATE_KEYS.has(key) ? " who qualify" : ""}</span>
      </div>
      ${rows.length ? `<div class="rb-scroll"><table class="rb-tbl mc-wide"><thead><tr><th>#</th><th>Player</th><th class="mc-sc rb-num">${rbEsc(sortCol[1])}</th><th>Seasons</th>${cols.map(c => `<th class="rb-num${c[0] === key ? " mc-so" : ""}">${rbEsc(c[1])}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>
        ${rows.length > 25 ? `<p class="rb-noprint" style="margin:8px 0 0;"><button class="btn small" type="button" id="rbCareerMore">${rbCareerAll ? "Show top 25" : `Show all ${rows.length}`}</button></p>` : ""}`
        : `<p class="rb-sub">Nobody qualifies for this one yet.</p>`}
    </div>
    <div class="rb-section rb-noprint"><h3>Names combined for careers</h3>
      <p class="rb-sub">Spellings that look like the same player in different seasons — an initial, a nickname or a one-letter typo — are added together, as long as the seasons don't overlap and are no more than ${RB_CAREER_SPAN + 1} years apart. If any of these are really two different players, tap <b>Not the same player</b>.</p>
      ${mergeList}${apartList}${unsure}</div>`;
}


// ---------- Player card (the same code runs in the coaches' app and on both websites) ----------
// From Player Search: draws a 1080x1350 picture (the size Instagram and phones like) with the
// player's best all-time ranks, then offers Share (phones) and Save image.
const PC_CSS = `.pc-make{display:inline-flex;align-items:center;gap:8px;margin:10px 0 4px;padding:10px 16px;border-radius:999px;border:0;background:#c8102e;color:#fff;font:700 16px/1.1 system-ui,sans-serif;cursor:pointer;min-height:44px}
.pc-make:focus-visible{outline:3px solid #141414;outline-offset:2px}
.pc-make svg{width:20px;height:20px}
.rbc-modal{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:1000;display:flex;align-items:center;justify-content:center;padding:12px}
.rbc-box{background:#fff;color:#141414;border-radius:16px;padding:14px;width:100%;max-width:440px;max-height:100%;overflow:auto;display:flex;flex-direction:column;gap:12px;box-sizing:border-box}
.rbc-box img{width:100%;height:auto;border-radius:10px;display:block;-webkit-touch-callout:default}
.rbc-acts{display:flex;gap:8px;flex-wrap:wrap}
.rbc-acts>*{flex:1 1 30%;display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:10px 12px;border-radius:12px;font:700 16px/1.1 system-ui,sans-serif;text-decoration:none;cursor:pointer;border:2px solid #141414;background:#fff;color:#141414;box-sizing:border-box}
.rbc-acts>.rbc-main{background:#c8102e;border-color:#c8102e;color:#fff}
.rbc-note{margin:0;font:400 14px/1.4 system-ui,sans-serif;color:#555}
.rbc-wait{margin:20px 0;text-align:center;font:600 16px system-ui,sans-serif}
.rbc-kinds{display:flex;gap:6px;background:#eee;border-radius:12px;padding:4px}
.rbc-kinds button{flex:1;min-height:42px;border:0;border-radius:9px;background:none;color:#141414;font:700 15px/1.1 system-ui,sans-serif;cursor:pointer}
.rbc-kinds button.on{background:#141414;color:#fff}
.rbc-kinds button:focus-visible{outline:3px solid #c8102e;outline-offset:1px}`;
const PC_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12M7 8l5-5 5 5"/></svg>`;
const PC_TOTALS = { Hitting: ["AVG", "OPS", "H", "HR", "RBI", "SB"], Pitching: ["ERA", "K", "IP", "WHIP"] };
// The big numbers on the Hitting and Pitching cards (the season table under them shows the rest).
const PC_BIG = { Hitting: ["AVG", "OBP", "SLG", "OPS", "H", "HR", "RBI", "SB"], Pitching: ["ERA", "WHIP", "IP", "K", "K7", "OAVG", "STRK", "BB7"] };
const PC_KINDS = [["top", "Top ranks"], ["hit", "Hitting"], ["pit", "Pitching"]];
const pcHas = (p, k) => p.lines.some(l => k === "hit" ? l.b && l.b.PA > 0 : l.p && l.p.outs > 0);

// One number for the Hitting / Pitching card: career (or the only season) and its all-time rank.
function pcBig(d, p, cat) {
  const minS = (d.career && d.career.minSeasons) || 2, k = cat.group === "Hitting" ? "b" : "p", ck = k === "b" ? "cb" : "cp";
  const one = p.lines.length === 1, row = one ? p.lines[0][k] : p[ck];
  if (!row || row[cat.key] == null || !isFinite(row[cat.key])) return { cat, v: "—", r: null };
  let r = null;
  if (one && psCounts(row, cat)) {
    const pool = []; (d.players || []).forEach(x => x.lines.forEach(l => { if (psCounts(l[k], cat)) pool.push(l[k][cat.key]); }));
    r = psRank(pool, row[cat.key], cat.hi);
  } else if (!one && row.n >= minS && psCounts(row, cat))
    r = psRank((d.players || []).map(x => x[ck]).filter(x => x && x.n >= minS && psCounts(x, cat)).map(x => x[cat.key]), row[cat.key], cat.hi);
  return { cat, v: psFmt(cat.fmt, row[cat.key], row), r: r && r.rank <= 10 ? r : null };
}

// The tiles: the stats where the player ranks best all-time (career or a single season), then
// plain career numbers to fill out the card.
function pcPicks(d, p) {
  const minS = (d.career && d.career.minSeasons) || 2, lines = [];
  (d.players || []).forEach(x => x.lines.forEach(l => lines.push(l)));
  const one = p.lines.length === 1, out = [];
  d.cats.forEach(cat => {
    const k = cat.group === "Hitting" ? "b" : "p", ck = k === "b" ? "cb" : "cp";
    const mine = p.lines.filter(l => psCounts(l[k], cat));
    let best = null;
    if (mine.length) {
      const b = mine.reduce((a, c) => (cat.hi ? c[k][cat.key] > a[k][cat.key] : c[k][cat.key] < a[k][cat.key]) ? c : a);
      const r = psRank(lines.filter(l => psCounts(l[k], cat)).map(l => l[k][cat.key]), b[k][cat.key], cat.hi);
      best = { cat, v: psFmt(cat.fmt, b[k][cat.key], b[k]), r, sub: `${b.s} season` };
    }
    const mc = p[ck];
    let car = null;
    if (mc && mc.n >= minS && psCounts(mc, cat)) {
      const r = psRank((d.players || []).map(x => x[ck]).filter(x => x && x.n >= minS && psCounts(x, cat)).map(x => x[cat.key]), mc[cat.key], cat.hi);
      car = { cat, v: psFmt(cat.fmt, mc[cat.key], mc), r, sub: "career" };
    }
    const pick = car && (!best || car.r.rank <= best.r.rank) ? car : best;
    if (pick && pick.r.rank <= 10) out.push(pick);
  });
  out.sort((a, b) => a.r.rank - b.r.rank || (a.sub === "career" ? -1 : 1));
  const tiles = out.slice(0, 6);
  ["Hitting", "Pitching"].forEach(g => PC_TOTALS[g].forEach(key => {
    if (tiles.length >= 6 || tiles.some(t => t.cat.key === key && t.cat.group === g)) return;
    const cat = d.cats.find(c => c.key === key && c.group === g), k = g === "Hitting" ? "b" : "p", ck = k === "b" ? "cb" : "cp";
    if (!cat) return;
    const row = p[ck] || (one && p.lines[0][k]);
    if (!row || row[key] == null || !isFinite(row[key]) || (cat.rate && !row.q) || (cat.hi && !cat.rate && row[key] <= 0)) return;
    tiles.push({ cat, v: psFmt(cat.fmt, row[key], row), r: null, sub: one ? `${p.lines[0].s} season` : "career" });
  }));
  return tiles;
}

const pcLoadImg = src => new Promise(res => { if (!src) return res(null); const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
function pcRound(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

async function pcDraw(d, p, opt, kind) {
  const red = "#c8102e", dark = "#141414", W = 1080, H = 1350;
  try { await Promise.all(['800 100px "Barlow Condensed"', '700 40px "Barlow Condensed"', '600 30px "Barlow"'].map(f => document.fonts.load(f))); } catch (e) {}
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  const C = (w, sz) => `${w} ${sz}px "Barlow Condensed", "Arial Narrow", sans-serif`, B = (w, sz) => `${w} ${sz}px Barlow, system-ui, sans-serif`;
  const fit = (txt, w, sz, max) => { let n = sz; g.font = C(w, n); while (n > 20 && g.measureText(txt).width > max) { n -= 2; g.font = C(w, n); } return n; };
  // background and red banner
  g.fillStyle = dark; g.fillRect(0, 0, W, H);
  g.fillStyle = red; g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, 330); g.lineTo(0, 410); g.closePath(); g.fill();
  g.fillStyle = "#fff"; g.beginPath(); g.moveTo(0, 410); g.lineTo(W, 330); g.lineTo(W, 342); g.lineTo(0, 422); g.closePath(); g.fill();
  const logo = await pcLoadImg(opt.logo);
  if (logo) { const h = 620, w = h * logo.width / logo.height; g.globalAlpha = 0.07; g.drawImage(logo, W - w + 120, H - h - 60, w, h); g.globalAlpha = 1; }
  // header: logo on a white badge, school, name, seasons
  let x0 = 64;
  if (logo) {
    g.fillStyle = "#fff"; g.beginPath(); g.arc(160, 180, 112, 0, Math.PI * 2); g.fill();
    const h = 170, w = h * logo.width / logo.height; g.drawImage(logo, 160 - w / 2, 180 - h / 2, w, h); x0 = 310;
  }
  g.fillStyle = "#fff"; g.textBaseline = "alphabetic";
  g.font = C(700, 38); g.globalAlpha = 0.92; g.fillText("DUNCAN DEMONS BASEBALL", x0, 112); g.globalAlpha = 1;
  const name = (p.name || "").toUpperCase(), nm = fit(name, 800, 124, W - x0 - 56);
  g.fillText(name, x0, 112 + nm * 0.95);
  const ys = p.lines.map(l => l.s), span = ys.length > 1 ? `${ys[0]}–${ys[ys.length - 1]}` : ys[0] || "";
  g.font = C(700, 36); g.globalAlpha = 0.92; g.fillText(`${span} · ${kind === "hit" ? "HITTING" : kind === "pit" ? "PITCHING" : "RECORD BOOK"}`, x0, 112 + nm * 0.95 + 52); g.globalAlpha = 1;
  const badge = (r, x, y, sz) => { // rank pill with its right edge at x, vertical center at y
    const txt = `${r.tied ? "T-" : "#"}${r.rank}`; g.font = C(800, sz); const bw = g.measureText(txt).width + sz * 0.6, bh = sz * 1.3;
    g.fillStyle = r.rank === 1 ? "#f2c94c" : red; pcRound(g, x - bw, y - bh / 2, bw, bh, bh / 2); g.fill();
    g.fillStyle = r.rank === 1 ? dark : "#fff"; g.textAlign = "center"; g.fillText(txt, x - bw / 2, y + sz * 0.36); g.textAlign = "left";
  };
  const footer = () => {
    g.fillStyle = red; g.fillRect(0, H - 76, W, 76);
    g.fillStyle = "#fff"; g.font = C(700, 34); g.textAlign = "center";
    g.fillText("DUNCANBASEBALLRECORDBOOK.VERCEL.APP", W / 2, H - 27); g.textAlign = "left";
  };
  if (kind === "hit" || kind === "pit") {
    const grp = kind === "hit" ? "Hitting" : "Pitching", k = kind === "hit" ? "b" : "p", ck = kind === "hit" ? "cb" : "cp";
    const one = p.lines.length === 1;
    g.fillStyle = "rgba(255,255,255,.72)"; g.font = C(700, 34);
    g.fillText(one ? `${p.lines[0].s} SEASON` : "CAREER", 64, 486);
    // eight big numbers, 4 across
    const gap = 18, tw = (W - 128 - gap * 3) / 4, th = 156;
    PC_BIG[grp].map(key => d.cats.find(c => c.key === key && c.group === grp)).filter(Boolean).slice(0, 8).forEach((cat, i) => {
      const t = pcBig(d, p, cat), x = 64 + (i % 4) * (tw + gap), y = 508 + Math.floor(i / 4) * (th + gap);
      g.fillStyle = "rgba(255,255,255,0.08)"; pcRound(g, x, y, tw, th, 20); g.fill();
      g.fillStyle = red; pcRound(g, x, y, 10, th, 5); g.fill();
      const lab = (cat.key === "K" ? "K" : cat.key === "STRK" ? "STRIKE %" : cat.key === "OAVG" ? "OPP AVG" : cat.key === "K7" ? "K / 7" : cat.key === "BB7" ? "BB / 7" : cat.key).toUpperCase();
      g.fillStyle = "rgba(255,255,255,.78)"; g.font = C(700, 30); g.fillText(lab, x + 30, y + 44);
      g.fillStyle = "#fff"; const vs = fit(t.v, 800, 72, tw - 48); g.fillText(t.v, x + 30, y + 52 + vs * 0.85);
      if (t.r) badge(t.r, x + tw - 14, y + 34, 30);
    });
    // season-by-season table, career on the last row
    const cols = (k === "b" ? d.career.hitCols : d.career.pitCols) || [];
    const rows = p.lines.filter(l => l[k]).map(l => [l.s, l[k], false]);
    if (rows.length > 1 && p[ck]) rows.push(["Career", p[ck], true]);
    let ty = 508 + 2 * (th + gap) + 40;
    g.fillStyle = "rgba(255,255,255,.72)"; g.font = C(700, 34); g.fillText("BY SEASON", 64, ty); ty += 22;
    const rh = Math.min(64, Math.floor((H - 100 - ty) / (rows.length + 1)));
    const cells = rows.map(([lab, row]) => [String(lab).toUpperCase(), ...cols.map(c => psFmt(c.fmt, row[c.key], row))]);
    const head = ["", ...cols.map(c => c.label.toUpperCase())];
    // each column as wide as its widest number; the biggest font that fits across
    const avail = W - 128, colsW = (n, hn) => head.map((h, ci) => {
      g.font = C(800, n + (ci ? 0 : 2)); let w = Math.max(...cells.map(r => g.measureText(r[ci]).width));
      g.font = C(700, hn); return Math.max(w, ci ? g.measureText(h).width : 0) + (ci ? 14 : 30);
    });
    let fs = 34, ws = colsW(fs, Math.min(fs, 24));
    while (fs > 14 && ws.reduce((a, b) => a + b, 0) > avail) { fs -= 1; ws = colsW(fs, Math.min(fs, 24)); }
    const hs = Math.min(fs, 24), extra = (avail - ws.reduce((a, b) => a + b, 0)) / ws.length;
    const xs = []; ws.reduce((x, w) => (xs.push(x), x + w + extra), 64);
    const mid = ci => xs[ci] + (ws[ci] + extra) / 2;
    g.fillStyle = "rgba(255,255,255,.12)"; pcRound(g, 64, ty, W - 128, rh, 12); g.fill();
    g.fillStyle = "rgba(255,255,255,.8)"; g.font = C(700, hs); g.textAlign = "center";
    head.forEach((t, ci) => { if (ci) g.fillText(t, mid(ci), ty + rh / 2 + hs * 0.36); });
    cells.forEach((r, ri) => {
      const y = ty + (ri + 1) * rh, car = rows[ri][2];
      if (car) { g.fillStyle = "rgba(200,16,46,.35)"; pcRound(g, 64, y, W - 128, rh, 12); g.fill(); }
      else { g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(64, y + rh - 1, W - 128, 1); }
      g.fillStyle = "#fff"; g.textAlign = "left"; g.font = C(800, fs + 2); g.fillText(r[0], 80, y + rh / 2 + fs * 0.36);
      g.textAlign = "center"; g.font = C(car ? 800 : 600, fs);
      r.slice(1).forEach((t, ci) => g.fillText(t, mid(ci + 1), y + rh / 2 + fs * 0.36));
    });
    g.textAlign = "left";
    footer();
    return cv;
  }
  // tiles
  const tiles = pcPicks(d, p), ranked = tiles.some(t => t.r);
  g.fillStyle = "rgba(255,255,255,.72)"; g.font = C(700, 34);
  g.fillText(ranked ? "ALL-TIME DUNCAN RANKS" : p.lines.length > 1 ? "CAREER NUMBERS" : "SEASON NUMBERS", 64, 486);
  const gap = 22, colW = (W - 128 - gap) / 2, tileH = 192;
  tiles.forEach((t, i) => {
    const x = 64 + (i % 2) * (colW + gap), y = 512 + Math.floor(i / 2) * (tileH + gap);
    g.fillStyle = "rgba(255,255,255,0.08)"; pcRound(g, x, y, colW, tileH, 24); g.fill();
    g.fillStyle = red; pcRound(g, x, y, 12, tileH, 6); g.fill();
    g.fillStyle = "rgba(255,255,255,.78)"; const ls = fit(t.cat.label.toUpperCase(), 700, 32, colW - 70); g.font = C(700, ls); g.fillText(t.cat.label.toUpperCase(), x + 38, y + 52);
    g.fillStyle = "#fff"; const vs = fit(t.v, 800, 100, colW * 0.5); g.fillText(t.v, x + 38, y + 62 + vs * 0.82);
    g.textAlign = "left";
    if (t.r) {
      const txt = `${t.r.tied ? "T-" : "#"}${t.r.rank}`; g.font = C(800, 56); const bw = g.measureText(txt).width + 36;
      g.fillStyle = t.r.rank === 1 ? "#f2c94c" : red; pcRound(g, x + colW - bw - 22, y + 74, bw, 74, 37); g.fill();
      g.fillStyle = t.r.rank === 1 ? dark : "#fff"; g.textAlign = "center"; g.fillText(txt, x + colW - 22 - bw / 2, y + 131); g.textAlign = "left";
    }
    g.fillStyle = "rgba(255,255,255,.7)"; g.font = B(600, 27);
    g.fillText(t.r ? `${t.sub === "career" ? "Career" : t.sub}, out of ${t.r.of}` : t.sub[0].toUpperCase() + t.sub.slice(1), x + 38, y + tileH - 24);
  });
  // career line
  const rows = Math.ceil(tiles.length / 2), ly = rows ? 512 + rows * (tileH + gap) + 24 : 540;
  const line = (row, parts) => parts.filter(([k]) => row[k] != null && isFinite(row[k])).map(([k, f, l]) => `${psFmt(f, row[k], row)} ${l}`).join("  ·  ");
  const cb = p.cb || (p.lines.length === 1 && p.lines[0].b), cp = p.cp || (p.lines.length === 1 && p.lines[0].p);
  const ll = [];
  if (cb && (cb.PA >= 10 || (cb.PA && !(cp && cp.outs >= 3)))) ll.push("BATTING  " + line(cb, [["G", "", "G"], ["H", "", "H"], ["HR", "", "HR"], ["RBI", "", "RBI"], ["R", "", "R"], ["SB", "", "SB"]]));
  if (cp && cp.outs >= 3) ll.push("PITCHING  " + line(cp, [["G", "", "G"], ["IP", "ip", "IP"], ["K", "", "K"], ["ERA", "2", "ERA"]]));
  g.fillStyle = "rgba(255,255,255,.85)";
  ll.slice(0, Math.max(0, Math.floor((H - 76 - ly) / 46))).forEach((t, i) => { let n = 32; g.font = B(600, n); while (n > 18 && g.measureText(t).width > W - 128) { n -= 1; g.font = B(600, n); } g.fillText(t, 64, ly + 20 + i * 46); });
  footer();
  return cv;
}

async function pcOpen(d, p, opt) {
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const wrap = document.createElement("div"); wrap.className = "rbc-modal"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", `${p.name} player card`);
  wrap.innerHTML = `<style>${PC_CSS}</style><div class="rbc-box"><p class="rbc-wait">Making the card…</p></div>`;
  document.body.appendChild(wrap);
  let url = "";
  const close = () => { wrap.remove(); if (url) URL.revokeObjectURL(url); document.removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  wrap.onclick = e => { if (e.target === wrap) close(); };
  const kinds = PC_KINDS.filter(([k]) => k === "top" || pcHas(p, k));
  let kind = "top", file = null, turn = 0;
  const label = { top: "", hit: " hitting", pit: " pitching" };
  const draw = async () => {
    const mine = ++turn, img = wrap.querySelector(".rbc-box img");
    if (img) img.style.opacity = ".4";
    const cv = await pcDraw(d, p, opt, kind);
    // toDataURL works right away; toBlob can wait up to a second for the page to go idle.
    const bin = atob(cv.toDataURL("image/jpeg", 0.92).split(",")[1]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: "image/jpeg" });
    if (mine !== turn || !wrap.isConnected) return; // a newer card type was picked, or the box was closed
    const fname = `${p.name.replace(/[^\w -]/g, "")} Duncan${label[kind]} card.jpg`;
    file = new File([blob], fname, { type: "image/jpeg" });
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    wrap.querySelector(".rbc-box").innerHTML = `${kinds.length > 1 ? `<div class="rbc-kinds" role="group" aria-label="Card type">${kinds.map(([k, l]) => `<button type="button" data-pc-kind="${k}" class="${k === kind ? "on" : ""}" aria-pressed="${k === kind}">${l}</button>`).join("")}</div>` : ""}
      <img src="${url}" alt="${esc(p.name)}${label[kind]} card">
      <div class="rbc-acts">${canShare ? `<button type="button" class="rbc-main" data-pc="share">Share</button>` : ""}<a class="${canShare ? "" : "rbc-main"}" href="${url}" download="${esc(fname)}">Save image</a><button type="button" data-pc="close">Close</button></div>
      <p class="rbc-note">${canShare ? "Share sends it to Messages, Instagram, Snapchat, X and more. You can also press and hold the picture to save it to your photos." : "Tap Save image to download it. On a phone you can also press and hold the picture to save it to your photos."}</p>`;
    wrap.querySelector('[data-pc="close"]').onclick = close;
    const sh = wrap.querySelector('[data-pc="share"]');
    if (sh) sh.onclick = () => navigator.share({ files: [file], title: `${p.name} — Duncan Baseball Record Book` }).catch(() => {});
    wrap.querySelectorAll("[data-pc-kind]").forEach(b => b.onclick = () => { if (b.dataset.pcKind === kind) return; kind = b.dataset.pcKind; b.closest(".rbc-kinds").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); draw(); });
  };
  await draw();
}
// ---------- end player card ----------
// ---------- Phone layout (the same code runs in the coaches' app and on both websites) ----------
// On narrow screens the record tables turn into stacked cards; computers keep the tables.
//   mc-rec  : Category | Player | Value | Season   -> one card per stat
//   mc-top  : # | Player | Season | Value          -> ranked list
//   mc-ps   : Stat | Best season | Career          -> one card per stat, two halves
//   mc-wide : career stats                         -> stays a table, player name pinned
//   .mc-only / .mc-hide : blocks shown only on a phone / only on a computer
const MC_CSS = `.mc-only{display:none}
@media (max-width:600px){
.mc-hide{display:none !important}
.mc-only{display:block}
.mc-wrap{overflow:visible !important;border:0 !important;background:none !important;border-radius:0 !important;box-shadow:none !important;padding:0 !important}
table.mc-rec,table.mc-top,table.mc-ps{min-width:0 !important;width:100% !important;table-layout:auto !important;display:block}
table.mc-rec thead,table.mc-top thead,table.mc-ps thead{display:none}
table.mc-rec tbody,table.mc-top tbody,table.mc-ps tbody{display:block}
table.mc-rec td,table.mc-top td,table.mc-ps td{display:block;padding:0 !important;border:0 !important;position:static !important;background:none !important;width:auto !important;min-width:0 !important;text-align:left;white-space:normal !important}
table.mc-rec tr,table.mc-ps tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:baseline;padding:12px 14px;margin:0 0 8px;border:1px solid var(--line,var(--border,rgba(128,128,128,.3)));border-radius:12px;background:var(--panel,rgba(128,128,128,.07))}
table.mc-rec tr>td:nth-child(1){grid-column:1;grid-row:1;font-size:12px !important;font-weight:800 !important;text-transform:uppercase;letter-spacing:.06em;opacity:.7}
table.mc-rec tr>td:nth-child(4){grid-column:2;grid-row:1;text-align:right;font-size:13px;opacity:.85}
table.mc-rec tr{grid-template-columns:minmax(50%,1fr) minmax(0,auto)}
table.mc-rec tr>td:nth-child(4){overflow-wrap:anywhere}
table.mc-rec tr>td:nth-child(2){grid-column:1;grid-row:2;font-size:17px;font-weight:700;overflow-wrap:anywhere}
table.mc-rec tr>td:nth-child(3){grid-column:2;grid-row:2;text-align:right;font-size:26px !important;font-weight:800;line-height:1;font-variant-numeric:tabular-nums}
table.mc-rec tr>td[colspan]{grid-column:1 / -1;grid-row:2}
table.mc-rec tr.mc-g,table.mc-ps tr.mc-g{display:block;border:0;background:none;padding:14px 2px 6px;margin:0}
table.mc-rec tr.mc-g td,table.mc-ps tr.mc-g td{font-size:14px !important;font-weight:800;text-transform:uppercase;letter-spacing:.08em;opacity:.75}
table.mc-top tr{display:grid;grid-template-columns:2.2em minmax(0,1fr) auto;grid-template-rows:auto auto;gap:2px 10px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line,var(--border,rgba(128,128,128,.3)))}
table.mc-top tr:last-child{border-bottom:0}
table.mc-top tr>td:nth-child(n+5){display:none}
table.mc-top tr>td:nth-child(1){grid-row:1 / span 2;font-size:22px !important;font-weight:800;text-align:center;opacity:.75}
table.mc-top tr>td:nth-child(2){grid-column:2;grid-row:1;font-size:17px;font-weight:700;overflow-wrap:anywhere}
table.mc-top tr>td:nth-child(3){grid-column:2;grid-row:2;font-size:13px}
table.mc-top tr>td:nth-child(4){grid-column:3;grid-row:1 / span 2;font-size:24px !important;font-weight:800;text-align:right;font-variant-numeric:tabular-nums}
table.mc-top tr.mc-r1{background:rgba(212,170,0,.16) !important}
table.mc-top tr.mc-r2{background:rgba(160,160,170,.16) !important}
table.mc-top tr.mc-r3{background:rgba(190,110,50,.14) !important}
table.mc-top tr.mc-r1>td:nth-child(1),table.mc-top tr.mc-r2>td:nth-child(1),table.mc-top tr.mc-r3>td:nth-child(1){opacity:1}
table.mc-ps tr{grid-template-columns:1fr 1fr;gap:6px 12px}
table.mc-ps tr>td:nth-child(1){grid-column:1 / -1;font-size:13px !important;font-weight:800 !important;text-transform:uppercase;letter-spacing:.06em;opacity:.75}
table.mc-ps tr>td:nth-child(2)::before{content:"Best season";display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;opacity:.6;margin-bottom:2px}
table.mc-ps tr>td:nth-child(3)::before{content:"Career";display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;opacity:.6;margin-bottom:2px}
table.mc-ps tr>td:nth-child(2) b,table.mc-ps tr>td:nth-child(3) b{font-size:20px}
table.mc-ps tr.mc-g>td::before{content:none}
table.mc-wide th:nth-child(2),table.mc-wide td:nth-child(2){position:sticky;left:0;z-index:1;box-shadow:2px 0 0 var(--line,rgba(128,128,128,.3))}table.mc-wide td:nth-child(2){background:var(--panel,var(--bg,#fff))}table.mc-wide thead th:nth-child(2){z-index:2}
table.mc-wide td:nth-child(2){white-space:nowrap}
table.mc-wide .mc-sc{display:table-cell !important}
table.mc-wide .mc-so{display:none}
}
table.mc-wide .mc-sc{display:none}
.mc-team{display:grid;gap:10px}
.mc-tcard{border:1px solid var(--line,var(--border,rgba(128,128,128,.3)));border-radius:12px;background:var(--panel,rgba(128,128,128,.07));padding:12px 14px}
.mc-tcard h4{margin:0 0 6px;font-size:18px;font-weight:800}
.mc-tcard dl{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;margin:0}
.mc-tcard dt{opacity:.8}
.mc-tcard dd{margin:0;font-weight:800;text-align:right;font-variant-numeric:tabular-nums}
.mc-tcard dd.mc-tb{color:var(--red-ink,#b3352c)}`;
// Team seasons as one card per season (newest first), for phones.
function mcTeamCards(d, picked, esc) {
  return `<div class="mc-only mc-team">${picked.slice().reverse().map(l => `<div class="mc-tcard"><h4>${esc(l)}</h4><dl>${d.team.map(r => {
    const ns = picked.map(x => (r.cells[x] || {}).n);
    let best = null; if (r.hi != null && picked.length > 1) ns.forEach(n => { if (n != null && (best == null || (r.hi ? n > best : n < best))) best = n; });
    const c = r.cells[l] || {}, top = best != null && c.n != null && Math.abs(c.n - best) < 1e-9;
    return `<dt>${esc(r.label)}</dt><dd class="${top ? "mc-tb" : ""}">${top ? "★ " : ""}${esc(c.text || "—")}</dd>`; }).join("")}</dl></div>`).join("")}</div>`;
}
// ---------- end phone layout ----------
// ---------- Season picker (the same code runs in the coaches' app and on both websites) ----------
// The season chips stay folded into one "Seasons: All (10)" button until someone opens it.
let spOpen = false;
const SEASON_PICK_CSS = `.sp{margin:4px 0 12px}
.sp>summary{display:inline-flex;align-items:center;gap:8px;cursor:pointer;list-style:none;font-weight:800;padding:9px 16px;border-radius:999px;border:2px solid rgba(128,128,128,.45);min-height:44px;user-select:none}
.sp>summary::-webkit-details-marker{display:none}
.sp>summary::after{content:"▾";font-size:.9em;transition:transform .15s}
.sp[open]>summary::after{transform:rotate(180deg)}
.sp>summary:focus-visible{outline:3px solid currentColor;outline-offset:2px}
.sp-lbl{font-weight:600;opacity:.75}
.sp-in{margin-top:10px}
.sp-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}`;
function spSummary(all, picked) {
  if (!picked.length) return "None picked";
  if (picked.length === all.length) return `All (${all.length})`;
  return picked.length <= 3 ? picked.join(", ") : `${picked.length} of ${all.length}`;
}
// chips = the existing chip buttons/checkboxes; acts = optional extra buttons (All / None).
function spHtml(all, picked, chips, esc, acts) {
  return `<style>${SEASON_PICK_CSS}</style><details class="sp" data-sp${spOpen ? " open" : ""}><summary><span class="sp-lbl">Seasons:</span> ${esc(spSummary(all, picked))}</summary>
    <div class="sp-in">${chips}${acts ? `<div class="sp-acts">${acts}</div>` : ""}</div></details>`;
}
function spWire(root) {
  const d = root.querySelector("[data-sp]");
  if (d) d.addEventListener("toggle", () => { spOpen = d.open; });
}
// ---------- end season picker ----------
// ---------- Season leaders (the same code runs in the coaches' app and on both websites) ----------
// Two easy-to-read views in place of one giant grid (By stat shows first):
//   By season — pick a year (◀ ▶ or the list): who led the team in every stat that season.
//   By stat   — pick a stat: who led it each season, newest first, ★ on the best of them.
// d = { cats: [{key,label,group,hi}], leaders: {key: {season: {names, value, v}}} }; seasons = labels.
const ldView = { mode: "stat", season: null, stat: null };
const LD_CSS = `.ld-modes{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 10px}
.ld-nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 12px}
.ld-nav select{font:inherit;font-weight:700;padding:8px 10px;border-radius:10px;min-width:9em}
.ld-step{font:inherit;font-weight:800;min-width:44px;min-height:40px;border-radius:10px;cursor:pointer;border:1px solid rgba(128,128,128,.45);background:transparent;color:inherit}
.ld-step:disabled{opacity:.35;cursor:default}
.ld-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:14px;align-items:start}
.ld-box{padding:12px 14px !important;margin:0 !important;min-width:0}
.ld-h{font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;opacity:.8;margin:0 0 6px}
.ld-t{width:100%;border-collapse:collapse;font-size:15px;table-layout:auto}
.ld-t td{padding:7px 6px;border:0;border-bottom:1px solid rgba(128,128,128,.22);vertical-align:baseline;text-align:left;background:none}
.ld-t tr:last-child td{border-bottom:0}
.ld-t .ld-k,.ld-t .ld-n{white-space:normal}
.ld-t .ld-k{font-weight:700;width:42%;padding-right:10px;opacity:.85}
.ld-t .ld-n{font-weight:600;overflow-wrap:anywhere}
.ld-t .ld-v{text-align:right;font-weight:800;font-size:17px;white-space:nowrap;font-variant-numeric:tabular-nums;width:1%;padding-left:10px}
.ld-t .ld-none{opacity:.45}
.ld-t tr.ld-best td{background:rgba(212,170,0,.16)}
.ld-star{color:#c79a00;margin-right:4px}
@media (max-width:600px){.ld-t{font-size:14px}.ld-t .ld-k{width:38%;font-size:13px}.ld-t .ld-v{font-size:16px}}`;
function ldHtml(d, seasons, esc, C) {
  if (!seasons.length) return "";
  if (!seasons.includes(ldView.season)) ldView.season = seasons[seasons.length - 1];
  const cats = d.cats || [];
  if (!cats.some(c => c.key === ldView.stat)) ldView.stat = (cats.find(c => c.key === "AVG") || cats[0] || {}).key;
  const modes = `<div class="ld-modes" role="group" aria-label="Leaders view">${[["stat", "By stat"], ["season", "By season"]].map(([k, l]) =>
    `<button type="button" class="${C.pick}${ldView.mode === k ? " on" : ""}" aria-pressed="${ldView.mode === k}" data-ld-mode="${k}">${l}</button>`).join("")}</div>`;
  const row = (k, ld, best) => ld
    ? `<tr class="${best ? "ld-best" : ""}"><td class="ld-k">${k}</td><td class="ld-n">${best ? `<span class="ld-star" aria-label="best">★</span>` : ""}${ld.names.map(esc).join(" / ")}</td><td class="ld-v">${esc(ld.value)}</td></tr>`
    : `<tr><td class="ld-k">${k}</td><td class="ld-n ld-none">—</td><td class="ld-v ld-none">—</td></tr>`;
  let body;
  if (ldView.mode === "stat") {
    const cat = cats.find(c => c.key === ldView.stat);
    const lines = seasons.slice().reverse().map(s => [s, (d.leaders[cat.key] || {})[s] || null]);
    let best = null;
    lines.forEach(([, x]) => { if (x && (best == null || (cat.hi ? x.v > best : x.v < best))) best = x.v; });
    const sel = `<select id="ld-stat" aria-label="Stat">${["Hitting", "Pitching"].map(g => `<optgroup label="${g}">${cats.filter(c => c.group === g).map(c =>
      `<option value="${esc(c.key)}"${c.key === cat.key ? " selected" : ""}>${esc(c.label)}</option>`).join("")}</optgroup>`).join("")}</select>`;
    body = `<div class="ld-nav">${sel}</div>
      <div class="${C.box} ld-box"><div class="ld-h">${esc(cat.label)} leader, season by season</div>
      <table class="ld-t"><tbody>${lines.map(([s, x]) => row(`<span class="${C.yr}">${esc(s)}</span>`, x, seasons.length > 1 && x && Math.abs(x.v - best) < 1e-9)).join("")}</tbody></table></div>
      ${seasons.length > 1 ? `<p class="${C.hint}">★ = the best of the seasons shown.</p>` : ""}`;
  } else {
    const i = seasons.indexOf(ldView.season);
    const nav = `<div class="ld-nav"><button type="button" class="ld-step" data-ld-step="-1" aria-label="Earlier season"${i <= 0 ? " disabled" : ""}>◀</button>
      <select id="ld-season" aria-label="Season">${seasons.map(s => `<option${s === ldView.season ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>
      <button type="button" class="ld-step" data-ld-step="1" aria-label="Later season"${i >= seasons.length - 1 ? " disabled" : ""}>▶</button></div>`;
    const list = g => `<div class="${C.box} ld-box"><div class="ld-h">${g} — ${esc(ldView.season)}</div><table class="ld-t"><tbody>${cats.filter(c => c.group === g)
      .map(c => row(esc(c.label), (d.leaders[c.key] || {})[ldView.season] || null, false)).join("")}</tbody></table></div>`;
    body = nav + `<div class="ld-grid">${list("Hitting")}${list("Pitching")}</div>`;
  }
  return `<style>${LD_CSS}</style>${modes}${body}`;
}
function ldWire(root, seasons, redraw) {
  root.querySelectorAll("[data-ld-mode]").forEach(b => b.onclick = () => { ldView.mode = b.dataset.ldMode; redraw(); });
  root.querySelectorAll("[data-ld-step]").forEach(b => b.onclick = () => {
    const i = seasons.indexOf(ldView.season) + Number(b.dataset.ldStep);
    if (i >= 0 && i < seasons.length) { ldView.season = seasons[i]; redraw(); }
  });
  const s = root.querySelector("#ld-season"); if (s) s.onchange = () => { ldView.season = s.value; redraw(); };
  const t = root.querySelector("#ld-stat"); if (t) t.onchange = () => { ldView.stat = t.value; redraw(); };
}
// ---------- end season leaders ----------
// ---------- Player Search (the same code runs in the coaches' app and on both websites) ----------
// Type part of a name; each matching player gets a card: for every stat, his best single season with
// its all-time single-season rank, and his career total with its all-time career rank.
// Ranks: 1 + the number of player-seasons (or careers) that are strictly better, so ties share a rank.
const psView = { q: "" };
function psNorm(s) { return String(s || "").toLowerCase().replace(/[.'’`]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
function psFmt(code, v, row) {
  if (code === "ip") return row && row.outs != null ? `${Math.floor(row.outs / 3)}.${row.outs % 3}` : (v == null ? "—" : Number(v).toFixed(1));
  if (v == null || !isFinite(v)) return "—";
  if (code === "3") return v.toFixed(3).replace(/^0/, "");
  if (code === "2") return v.toFixed(2);
  if (code === "1") return v.toFixed(1);
  if (code === "pct") return Math.round(v) + "%";
  return String(Math.round(v));
}
// Can this line/career be ranked in this stat? Rates need to qualify; a counting stat of 0 isn't ranked.
function psCounts(row, cat) {
  if (!row || row[cat.key] == null || !isFinite(row[cat.key])) return false;
  if (cat.rate) return !!row.q;
  return !(cat.hi && row[cat.key] <= 0);
}
function psRank(values, v, hi) {
  let better = 0, same = 0;
  values.forEach(x => { if (Math.abs(x - v) < 1e-9) same++; else if (hi ? x > v : x < v) better++; });
  return { rank: better + 1, tied: same > 1, of: values.length };
}
function psMatches(d, q) {
  const n = psNorm(q);
  if (n.length < 2) return [];
  const words = n.split(" ");
  const hit = p => [p.name].concat(p.alt || []).some(name => { const w = psNorm(name); return words.every(x => w.split(" ").some(t => t.startsWith(x)) || w.includes(x)); });
  const last = p => psNorm(p.name).split(" ").slice(-1)[0];
  return (d.players || []).filter(hit).sort((a, b) => (last(b).startsWith(words[0]) - last(a).startsWith(words[0])) || a.name.localeCompare(b.name));
}
function psCard(d, p, esc, C) {
  const minS = (d.career && d.career.minSeasons) || 2;
  const lines = [];
  (d.players || []).forEach(x => x.lines.forEach(l => lines.push(l)));
  const badge = r => `<span class="${C.rank}${r.rank <= 10 ? " " + C.top : ""}">${r.tied ? "T-" : "#"}${r.rank}</span><span class="${C.of}"> of ${r.of}</span>`;
  let group = "", rows = "";
  d.cats.forEach(cat => {
    const k = cat.group === "Hitting" ? "b" : "p", ck = k === "b" ? "cb" : "cp";
    if (!p.lines.some(l => l[k])) return; // never batted / never pitched
    if (cat.group !== group) { group = cat.group; rows += `<tr class="${C.grp} mc-g"><td class="${C.cat}">${esc(group)}</td><td colspan="2"></td></tr>`; }
    // best single season
    let one = `<span class="${C.dim}">—</span>`;
    const mine = p.lines.filter(l => psCounts(l[k], cat));
    if (mine.length) {
      const best = mine.reduce((a, b) => (cat.hi ? b[k][cat.key] > a[k][cat.key] : b[k][cat.key] < a[k][cat.key]) ? b : a);
      const pool = lines.filter(l => psCounts(l[k], cat)).map(l => l[k][cat.key]);
      one = `<b>${psFmt(cat.fmt, best[k][cat.key], best[k])}</b> ${badge(psRank(pool, best[k][cat.key], cat.hi))}<div><span class="${C.yr}">${esc(best.s)}</span></div>`;
    } else if (cat.rate && p.lines.some(l => l[k] && l[k][cat.key] != null)) one = `<span class="${C.dim}">not enough ${k === "b" ? "PA" : "innings"}</span>`;
    // career
    let car = `<span class="${C.dim}">—</span>`;
    const mc = p[ck];
    if (mc && mc[cat.key] != null) {
      const val = `<b>${psFmt(cat.fmt, mc[cat.key], mc)}</b>`;
      if (mc.n < minS) car = `${val} <span class="${C.dim}">needs ${minS} seasons to rank</span>`;
      else if (!psCounts(mc, cat)) car = `${val} <span class="${C.dim}">${cat.rate ? `not enough ${k === "b" ? "PA" : "innings"}` : ""}</span>`;
      else {
        const pool = (d.players || []).map(x => x[ck]).filter(x => x && x.n >= minS && psCounts(x, cat)).map(x => x[cat.key]);
        car = `${val} ${badge(psRank(pool, mc[cat.key], cat.hi))}`;
      }
    }
    rows += `<tr><td class="${C.cat}">${esc(cat.label)}</td><td class="${C.left}">${one}</td><td class="${C.left}">${car}</td></tr>`;
  });
  // season-by-season lines
  const lineTable = (k, cols, title) => {
    const ls = p.lines.filter(l => l[k]);
    if (!ls.length) return "";
    const ck = k === "b" ? "cb" : "cp";
    const tr = (label, row) => `<tr><td class="${C.left}"><b>${esc(label)}</b></td>${cols.map(c => `<td>${psFmt(c.fmt, row[c.key], row)}</td>`).join("")}</tr>`;
    return `<h4 class="${C.h4}">${title}</h4><div class="${C.scroll}"><table class="${C.ltbl || ""}" style="min-width:${120 + cols.length * 56}px"><thead><tr><th class="${C.left}">Season</th>${cols.map(c => `<th>${esc(c.label)}</th>`).join("")}</tr></thead>
      <tbody>${ls.map(l => tr(l.s, l[k])).join("")}${ls.length > 1 && p[ck] ? tr("Career", p[ck]) : ""}</tbody></table></div>`;
  };
  const alt = (p.alt || []).length ? ` <span class="${C.dim}">(also listed as ${p.alt.map(esc).join(", ")})</span>` : "";
  return `<div class="${C.card}">
    <div class="${C.pname}">${esc(p.name)}${alt}</div><div class="${C.dim}">Seasons: ${esc(p.yrs)}</div>
    <button type="button" class="pc-make" data-pc-name="${esc(p.name)}">${PC_ICON} Make player card</button>
    <p class="${C.dim}" style="margin:8px 0 6px">Ranks are all-time: #1 is the best ever, “T-” means tied.</p>
    <div class="${C.scroll} mc-wrap"><table class="${C.tbl} mc-ps" style="min-width:330px"><thead><tr><th class="${C.cat}">Stat</th><th class="${C.left}">Best season</th><th class="${C.left}">Career</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${lineTable("b", d.career.hitCols, "Hitting by season")}${lineTable("p", d.career.pitCols, "Pitching by season")}
  </div>`;
}
function psResults(d, esc, C) {
  const q = psView.q;
  if (psNorm(q).length < 2) return `<p class="${C.dim}">Type at least two letters of a first or last name. ${(d.players || []).length} players in the record book.</p>`;
  let m = psMatches(d, q);
  const exact = m.filter(p => psNorm(p.name) === psNorm(q));
  if (exact.length) m = exact;
  if (!m.length) return `<div class="${C.msg}">No player found for “${esc(q)}”. Try just the last name, or part of it.</div>`;
  const pick = m.length > 3 ? `<p class="${C.dim}">${m.length} players match — tap one:</p><div class="${C.picks}">${m.map(p => `<button type="button" class="${C.pick}" data-ps-name="${esc(p.name)}">${esc(p.name)} <small>${esc(p.yrs)}</small></button>`).join("")}</div>` : "";
  return pick || m.map(p => psCard(d, p, esc, C)).join("");
}
function psShell(d, esc, C) {
  return `<style>${PC_CSS}</style><p class="${C.dim}" style="margin-top:0">Find a player and see where he ranks all-time — his best single season and his career — in every stat.</p>
    <input id="ps-q" class="${C.input}" type="search" placeholder="Last name, e.g. Rother" autocomplete="off" autocapitalize="words" value="${esc(psView.q)}" aria-label="Search for a player">
    <div id="ps-results">${psResults(d, esc, C)}</div>`;
}
function psWire(root, d, esc, C) {
  const input = root.querySelector("#ps-q"), out = root.querySelector("#ps-results");
  if (!input || !out) return;
  const show = () => { out.innerHTML = psResults(d, esc, C); };
  input.oninput = () => { psView.q = input.value; show(); };
  out.onclick = e => {
    const c = e.target.closest("[data-pc-name]");
    if (c) { const p = (d.players || []).find(x => x.name === c.dataset.pcName); if (p) pcOpen(d, p, { logo: C.logo }); return; }
    const b = e.target.closest("[data-ps-name]"); if (!b) return; psView.q = b.dataset.psName; input.value = psView.q; show(); };
}

/* ===================== page ===================== */

const RB_CSS = `
.rb-wrap{max-width:1100px;}
.rb-head{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;border-bottom:3px solid var(--text);padding-bottom:8px;margin-bottom:14px;}
.rb-brand{display:flex;align-items:center;gap:12px;}
.rb-logo{width:56px;height:auto;}
.rb-kicker{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);font-weight:700;}
.rb-title{font-size:28px;font-weight:800;line-height:1.1;}
.rb-chips{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0 4px;}
.rb-chip{display:inline-flex;align-items:center;gap:6px;border:2px solid var(--border);border-radius:999px;padding:7px 14px;font-weight:700;font-size:15px;cursor:pointer;background:#fff;user-select:none;min-height:40px;}
.rb-chip input{width:18px;height:18px;margin:0;}
.rb-chip.on{border-color:#b3352c;background:#fbe9e7;color:#8a2820;}
.rb-chip small{font-weight:500;color:var(--muted);}
.rb-section{background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px 16px;margin:16px 0;}
.rb-section h3{margin:0 0 4px;font-size:13px;letter-spacing:.1em;text-transform:uppercase;}
.rb-sub{font-size:13px;color:var(--muted);margin:0 0 10px;}
.rb-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;}
.rb-tbl{border-collapse:separate;border-spacing:0;width:100%;font-size:14px;}
.rb-tbl th{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);text-align:left;padding:6px 10px;border-bottom:2px solid var(--text);white-space:nowrap;background:#fff;}
.rb-tbl td{padding:7px 10px;border-bottom:1px solid #e6eaee;vertical-align:top;background:#fff;}
.rb-tbl .rb-cat{position:sticky;left:0;z-index:1;font-weight:700;min-width:150px;max-width:190px;}
.rb-tbl th.rb-cat{z-index:2;}
.rb-tbl tr.rb-group td{background:#f3f5f7;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:800;padding:6px 10px;}
.rb-cell{min-width:130px;}
.rb-name{font-weight:700;}
.rb-val{font-variant-numeric:tabular-nums;color:var(--muted);font-size:13px;}
.rb-best{background:#fff4d6 !important;}
.rb-best .rb-val{color:#6b5200;font-weight:800;}
.rb-star{color:#c27c0e;font-weight:900;margin-right:3px;}
.rb-none{color:#9aa5ae;}
.rb-top-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px;}
.rb-rank{font-weight:800;width:28px;}
.rb-yr{display:inline-block;font-size:11px;font-weight:800;padding:2px 7px;border-radius:999px;background:#1c2733;color:#fff;letter-spacing:.04em;}
.rb-note{font-size:12px;color:var(--muted);margin-top:8px;line-height:1.5;}
.rb-num{text-align:right !important;font-variant-numeric:tabular-nums;}
.rb-team-best{font-weight:800;color:#8a2820;}
.rb-tabs{display:flex;gap:6px;margin:12px 0 4px;border-bottom:2px solid var(--border);flex-wrap:wrap;}
.rb-tab{border:0;background:none;padding:10px 14px;font-weight:800;font-size:15px;color:var(--muted);border-bottom:3px solid transparent;margin-bottom:-2px;cursor:pointer;min-height:44px;}
.rb-tab.on{color:#8a2820;border-bottom-color:#b3352c;}
.rb-input{width:100%;max-width:420px;font-size:17px;padding:10px 12px;border:2px solid var(--border);border-radius:10px;margin:4px 0 12px;}
.rb-pname{font-size:22px;font-weight:800;}
.rb-dim{color:var(--muted);font-size:13px;}
.rb-rk{display:inline-block;font-weight:800;font-size:12px;padding:1px 7px;border-radius:999px;background:#e6eaee;color:#1c2733;margin-left:4px;}
.rb-rk-top{background:#b3352c;color:#fff;}
.rb-of{font-size:11px;color:var(--muted);}
.rb-h4{margin:14px 0 6px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;}
.rb-picks{display:flex;flex-wrap:wrap;gap:8px;}
.rb-picks small{font-weight:500;color:var(--muted);}
.rb-merge{margin:4px 0 0;padding-left:18px;font-size:14px;line-height:1.5;}
.rb-merge li{margin:4px 0;}
.rb-merge .btn{margin-left:6px;}
@media (max-width:700px){.rb-title{font-size:22px;}.rb-section{padding:12px;}.rb-tbl{font-size:13px;}.rb-tbl .rb-cat{min-width:120px;}}
@media print{.rb-chips,.rb-noprint{display:none !important;}.rb-section{border:0;padding:0;margin:10px 0;break-inside:avoid;}.rb-scroll{overflow:visible;}.rb-tbl{font-size:11px;}.rb-tbl td,.rb-tbl th{padding:3px 6px;}}
`;

// Each season's leaders in the same shape the websites get, for the shared leaders views.
function rbLeadersData(stats, picked) {
  const fmtCode = c => c[0] === "IP" ? "ip" : c[5] === rb3 ? "3" : c[5] === rb2 ? "2" : c[5] === rb1 ? "1" : c[5] === rbPct ? "pct" : "i";
  const cats = RB_CATS.map(c => ({ key: c[0], label: c[1], group: c[2] === "bat" ? "Hitting" : "Pitching", hi: c[3], rate: c[4], fmt: fmtCode(c) }));
  const leaders = {};
  RB_CATS.forEach(cat => {
    leaders[cat[0]] = {};
    picked.forEach(s => {
      const ld = rbLeader(stats[s.id], cat);
      if (ld) leaders[cat[0]][s.label] = {
        names: ld.players.length > 3 ? [`${ld.players.length} tied`] : ld.players.map(p => p.name),
        value: cat[5](ld.value, ld.players[0]), v: ld.value,
      };
    });
  });
  return { cats, leaders };
}
const RB_LD_C = { pick: "rb-chip", box: "rb-section", yr: "rb-yr", hint: "rb-sub" };

function rbTopHtml(stats, picked) {
  const cat = RB_CAT[rbTopCat] || RB_CAT.OPS;
  const pool = picked.flatMap(s => rbPool(stats[s.id], cat));
  pool.sort((a, b) => cat[3] ? b[cat[0]] - a[cat[0]] : a[cat[0]] - b[cat[0]]);
  const top = pool.filter(p => !cat[3] || p[cat[0]] > 0).slice(0, 10);
  const isBat = cat[2] === "bat";
  const extra = isBat ? ["PA", "AVG", "OPS", "HR", "RBI"] : ["IP", "ERA", "K", "WHIP"];
  const fmt = k => (RB_CAT[k] || [, , , , , k === "PA" ? rbInt : rbInt])[5];
  const opts = RB_CATS.map(c => `<option value="${c[0]}"${c[0] === cat[0] ? " selected" : ""}>${rbEsc(c[1])}</option>`).join("");
  let rank = 0, prev = null;
  const rows = top.map((p, i) => {
    if (prev == null || !rbSame(p[cat[0]], prev)) rank = i + 1;
    prev = p[cat[0]];
    return `<tr${rank <= 3 ? ` class="mc-r${rank}"` : ""}><td class="rb-rank">${rank}</td><td><span class="rb-name">${rbEsc(p.name)}</span></td><td><span class="rb-yr">${rbEsc(p.season.label)}</span></td>
      <td class="rb-num" style="font-weight:800;">${cat[5](p[cat[0]], p)}</td>
      ${extra.filter(k => k !== cat[0]).map(k => `<td class="rb-num">${fmt(k)(p[k], p)}</td>`).join("")}</tr>`;
  }).join("");
  return `<div class="rb-top-row rb-noprint"><label style="font-weight:700;font-size:14px;">Stat <select id="rbTopCat">${opts}</select></label></div>
    ${top.length ? `<div class="rb-scroll"><table class="rb-tbl mc-top"><thead><tr><th>#</th><th>Player</th><th>Season</th><th class="rb-num">${rbEsc(cat[1])}</th>
      ${extra.filter(k => k !== cat[0]).map(k => `<th class="rb-num">${k === "PA" ? "PA" : rbEsc((RB_CAT[k] || [k, k])[0])}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="rb-sub">Nobody qualifies for this one in the seasons picked.</p>`}`;
}

// The best single season in each category, across the seasons picked.
function rbSingleHtml(stats, picked) {
  let group = "";
  const rows = RB_CATS.map(cat => {
    const g = cat[2] === "bat" ? "Hitting" : "Pitching";
    const head = g !== group ? (group = g, `<tr class="rb-group mc-g"><td class="rb-cat">${g}</td><td></td><td></td><td></td></tr>`) : "";
    const pool = picked.flatMap(s => rbPool(stats[s.id], cat));
    let best = null;
    pool.forEach(p => { if (best == null || rbBetter(cat, p[cat[0]], best)) best = p[cat[0]]; });
    if (best == null || (cat[3] && best <= 0)) return head + `<tr><td class="rb-cat">${rbEsc(cat[1])}</td><td><span class="rb-none">—</span></td><td></td><td></td></tr>`;
    const top = pool.filter(p => rbSame(p[cat[0]], best));
    const who = top.length > 3 ? `${top.length} tied` : top.map(p => rbEsc(p.name)).join(" / ");
    const yrs = top.length > 3 ? "" : top.map(p => `<span class="rb-yr">${rbEsc(p.season.label)}</span>`).join(" ");
    return head + `<tr><td class="rb-cat">${rbEsc(cat[1])}</td><td class="rb-name">${who}</td><td class="rb-num" style="font-weight:800;">${cat[5](best, top[0])}</td><td>${yrs}</td></tr>`;
  }).join("");
  return `<div class="rb-scroll mc-wrap"><table class="rb-tbl mc-rec"><thead><tr><th class="rb-cat">Category</th><th>Player</th><th class="rb-num">Record</th><th>Season</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// [label, shown text, number used to pick the best season, higher is better? (null = not compared)]
function rbTeamRows() {
  return [
    ["Record", s => s.w + s.l ? `${s.w}-${s.l}` : "—", s => s.w + s.l ? s.w / (s.w + s.l) : null, true],
    ["Games imported", s => s.games, null, null],
    ["Runs per game", s => rb1(s.rpg), s => s.rpg, true],
    ["Runs allowed per game", s => rb1(s.rapg), s => s.rapg, false],
    ["Team AVG", s => rb3(s.AVG), s => s.AVG, true],
    ["Team OBP", s => rb3(s.OBP), s => s.OBP, true],
    ["Team OPS", s => rb3(s.OPS), s => s.OPS, true],
    ["Home runs", s => rbInt(s.HR), s => s.HR, true],
    ["Stolen bases", s => rbInt(s.SB), s => s.SB, true],
    ["Team ERA", s => rb2(s.ERA), s => s.ERA, false],
    ["Team WHIP", s => rb2(s.WHIP), s => s.WHIP, false],
    ["Strikeouts per 7", s => rb1(s.K7), s => s.K7, true],
  ];
}
function rbTeamHtml(stats, picked) {
  const rows = rbTeamRows().map(([lab, show, num, hi]) => {
    const vals = picked.map(p => num ? num(stats[p.id].team) : null);
    let best = null;
    if (hi != null && picked.length > 1) vals.forEach(v => { if (v != null && (best == null || (hi ? v > best : v < best))) best = v; });
    return `<tr><td class="rb-cat">${lab}</td>${picked.map((p, i) => `<td class="rb-num${best != null && vals[i] != null && rbSame(vals[i], best) ? " rb-team-best" : ""}">${show(stats[p.id].team)}</td>`).join("")}</tr>`;
  }).join("");
  return `<div class="rb-scroll mc-hide"><table class="rb-tbl"><thead><tr><th class="rb-cat">Team</th>${picked.map(s => `<th class="rb-num">${rbEsc(s.label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>` +
    mcTeamCards({ team: rbTeamRows().map(([label, show, num, hi]) => ({ label, hi: num ? hi : null, cells: Object.fromEntries(picked.map(p => [p.label, { text: String(show(stats[p.id].team)), n: num ? num(stats[p.id].team) : null }])) })) }, picked.map(p => p.label), rbEsc);
}

/* ===================== publish to the team website ===================== */

// Everything the team site's Record Book page shows (no scouting data). Each season's leaders and
// top 10 come with the raw number too, so the team site can pick the best of whichever seasons a
// player ticks there.
function rbSnapshot(stats, picked) {
  const { cats, leaders } = rbLeadersData(stats, picked);
  const top = {};
  RB_CATS.forEach(cat => {
    top[cat[0]] = [];
    picked.forEach(s => {
      const pool = rbPool(stats[s.id], cat).filter(p => !cat[3] || p[cat[0]] > 0);
      pool.sort((a, b) => cat[3] ? b[cat[0]] - a[cat[0]] : a[cat[0]] - b[cat[0]]);
      pool.slice(0, 10).forEach(p => top[cat[0]].push({ name: p.name, season: s.label, value: cat[5](p[cat[0]], p), v: p[cat[0]] }));
    });
  });
  const team = rbTeamRows().map(([label, show, num, hi]) => ({
    label, hi,
    cells: Object.fromEntries(picked.map(s => {
      const t = stats[s.id].team, n = num ? num(t) : null;
      return [s.label, { text: String(show(t)), n: n != null && isFinite(n) ? n : null }];
    })),
  }));
  const car = rbCareer(stats, picked);
  const careerLeaders = {};
  RB_CATS.forEach(cat => {
    const ld = rbCareerLeader(car, cat);
    if (ld) careerLeaders[cat[0]] = {
      names: ld.players.length > 3 ? [`${ld.players.length} tied`] : ld.players.map(p => p.name),
      yrs: ld.players.length > 3 ? "" : ld.players.map(p => p.yrs).join(" / "),
      value: cat[5](ld.value, ld.players[0]), v: ld.value,
    };
  });
  const pick = (rows, cols, rate) => rows.map(p => {
    const o = { name: p.name, yrs: p.yrs, q: rate(p) };
    cols.forEach(c => { o[c[0]] = p[c[0]] == null || !isFinite(p[c[0]]) ? null : Math.round(p[c[0]] * 10000) / 10000; });
    if (p.outs != null) o.outs = p.outs;
    return o;
  });
  const colDefs = cols => cols.map(c => ({ key: c[0], label: c[1], name: RB_CAT[c[0]] ? RB_CAT[c[0]][1] : c[1], fmt: c[2], hi: RB_CAT[c[0]] ? RB_CAT[c[0]][3] : true, rate: RB_RATE_KEYS.has(c[0]) }));
  const career = {
    minPA: car.minPA, minIP: Math.round(car.minOuts / 3), minSeasons: RB_CAREER_MIN_SEASONS,
    leaders: careerLeaders,
    hitCols: colDefs(RB_CAREER_HIT_COLS), pitCols: colDefs(RB_CAREER_PIT_COLS),
    hitters: pick(car.hitters, RB_CAREER_HIT_COLS, p => p.PA >= car.minPA),
    pitchers: pick(car.pitchers, RB_CAREER_PIT_COLS, p => p.outs >= car.minOuts),
  };
  // Every player with each season's line and his career line, for the Player Search tab.
  const r4 = v => v == null || !isFinite(v) ? null : Math.round(v * 10000) / 10000;
  const keysOf = kind => [...new Set(RB_CATS.filter(c => c[2] === kind).map(c => c[0]).concat((kind === "bat" ? RB_CAREER_HIT_COLS : RB_CAREER_PIT_COLS).map(c => c[0])))];
  const BK = keysOf("bat").concat("PA"), PK = keysOf("pit").concat("outs");
  const nums = (row, keys, extra) => { const o = {}; keys.forEach(k => { o[k] = r4(row[k]); }); return Object.assign(o, extra); };
  const players = car.people.map(p => ({
    name: p.name, yrs: p.yrs,
    alt: [...new Set(p.entries.map(e => e.name))].filter(n => n !== p.name),
    lines: p.entries.map(e => ({
      s: e.season.label,
      b: e.bat ? nums(e.bat, BK, { q: e.bat.PA >= stats[e.season.id].qualPA }) : null,
      p: e.pit ? nums(e.pit, PK, { q: e.pit.outs >= stats[e.season.id].qualOuts }) : null,
    })),
    cb: p.bat ? nums(p.bat, BK, { q: p.bat.PA >= car.minPA, n: p.bat.nSeasons }) : null,
    cp: p.pit ? nums(p.pit, PK, { q: p.pit.outs >= car.minOuts, n: p.pit.nSeasons }) : null,
  }));
  return {
    version: 4,
    career, players,
    title: "Duncan Demons Baseball — Record Book",
    publishedAt: new Date().toISOString(),
    seasons: picked.map(s => ({ label: s.label, year: s.year, games: s.games, qualPA: stats[s.id].qualPA, qualIP: Math.round(stats[s.id].qualOuts / 3) })),
    cats, leaders, top, team,
    rules: `Rate stats (AVG, OBP, SLG, OPS, K%) need ${RB_MIN_PA_PER_GAME} plate appearances per team game; pitching rates (ERA, WHIP, opponent AVG, per-7 rates, strike %) need ${RB_MIN_IP_PER_GAME} innings per team game. ERA is over ${RB_INNINGS}-inning games. Numbers come from the GameChanger games imported for each season, so a season with fewer games imported has smaller totals.`,
  };
}

let rbPublishMsg = "";
let rbPublishedAt;   // undefined = not checked yet
async function rbCheckPublished() {
  if (typeof scoutRecordBookPublishedAt !== "function" || typeof scoutOffline === "undefined" || scoutOffline) return;
  try { rbPublishedAt = await scoutRecordBookPublishedAt(); } catch (e) { rbPublishedAt = null; }
  const m = document.getElementById("rbPublishStatus");
  if (m && !rbPublishMsg) m.textContent = rbPublishedStatus();
}
function rbPublishedStatus() {
  if (!rbPublishedAt) return rbPublishedAt === null ? "Not on the team site yet." : "";
  return "On the team site since " + new Date(rbPublishedAt).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + ".";
}
async function rbPublish() {
  const seasons = rbSeasons().filter(s => rbPicked && rbPicked.has(s.id));
  if (!seasons.length) { alert("Tick at least one season first."); return; }
  if (!confirm(`Publish the Record Book for ${seasons.map(s => s.label).join(", ")} to the team websites (duncanbaseball.vercel.app and the public duncanbaseballrecordbook.vercel.app)?\n\nAnyone on the internet will be able to see these player names and stats. It replaces whatever was published before.`)) return;
  const stats = {};
  seasons.forEach(s => { stats[s.id] = rbSeasonStats(s); });
  rbPublishMsg = "Publishing…"; rbRender();
  try {
    await scoutPublishRecordBook(rbSnapshot(stats, seasons));
    rbPublishedAt = new Date().toISOString();
    rbPublishMsg = "Published ✓ — players will see it on the team site now.";
  } catch (err) {
    rbPublishMsg = err && err.offline ? "You're offline — publish again when you have signal."
      : "Couldn't publish: " + ((err && err.message) || err) + (/row-level|policy|permission/i.test(String(err && err.message)) ? " (only admin accounts can publish)" : "");
  }
  rbRender();
  setTimeout(() => { rbPublishMsg = ""; const m = document.getElementById("rbPublishStatus"); if (m) m.textContent = rbPublishedStatus(); }, 10000);
}

function rbRender() {
  const holder = document.getElementById("recordBookHolder");
  if (!holder) return;
  const seasons = rbSeasons();
  if (!seasons.length) {
    holder.innerHTML = `<style>${RB_CSS}${MC_CSS}</style><div class="rb-wrap"><p class="hint">No Duncan seasons found yet. The Record Book uses scouting records whose name has "Duncan" and a year in it — for example <b>2022 Duncan</b> or <b>2025 Duncan Demons</b> — with our games imported into them.</p></div>`;
    return;
  }
  if (!rbPicked) rbPicked = new Set(seasons.map(s => s.id));
  const picked = seasons.filter(s => rbPicked.has(s.id));
  const stats = {};
  picked.forEach(s => { stats[s.id] = rbSeasonStats(s); });
  const chips = seasons.map(s => `<label class="rb-chip${rbPicked.has(s.id) ? " on" : ""}"><input type="checkbox" data-rb-season="${rbEsc(s.id)}"${rbPicked.has(s.id) ? " checked" : ""}> ${rbEsc(s.label)} <small>${s.games} g</small></label>`).join("");
  const range = picked.length ? (picked.length === 1 ? picked[0].label : `${picked.map(s => s.label).join(", ")}`) : "";
  holder.innerHTML = `<style>${RB_CSS}${MC_CSS}</style><div class="rb-wrap">
    <div class="rb-head"><div class="rb-brand"><img class="rb-logo" src="${rbEsc(new URL("img/logo.png", location.href).href)}" alt=""><div><div class="rb-kicker">Duncan Demons Baseball</div><div class="rb-title">Record Book</div></div></div>
      <div class="rb-noprint" style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn small" data-rb-all="1" type="button">All seasons</button>
        <button class="btn small" data-rb-all="0" type="button">Clear</button>
        <button class="btn small" id="btnRbPrint" type="button">Print to PDF</button>
        ${typeof scoutUser !== "undefined" && scoutUser && scoutUser.isAdmin ? `<button class="btn small primary" id="btnRbPublish" type="button">Publish to team site</button>` : ""}
      </div></div>
    ${typeof scoutUser !== "undefined" && scoutUser && scoutUser.isAdmin ? `<p class="rb-sub rb-noprint" style="text-align:right;margin:-6px 0 6px;"><span id="rbPublishStatus">${rbEsc(rbPublishMsg || rbPublishedStatus())}</span> Publishing sends the seasons ticked below to duncanbaseball.vercel.app and duncanbaseballrecordbook.vercel.app.</p>` : ""}
    ${spHtml(seasons.map(s => s.label), picked.map(s => s.label), `<div class="rb-chips">${chips}</div>`, rbEsc, "")}
    <div class="rb-tabs rb-noprint" role="tablist">${[["single", "Single Season Records"], ["career", "Career Records"], ["search", "Player Search"]].map(([k, l]) =>
      `<button type="button" role="tab" class="rb-tab${rbTab === k ? " on" : ""}" aria-selected="${rbTab === k}" data-rb-tab="${k}">${l}</button>`).join("")}</div>
    ${!picked.length ? `<p class="hint" style="margin-top:14px;">Tap one or more seasons above.</p>` : rbTab === "career" ? rbCareerHtml(rbCareer(stats, picked), picked)
      : rbTab === "search" ? `<div class="rb-section"><h3>Player search</h3>${psShell(rbSnapshot(stats, picked), rbEsc, RB_PS_C)}</div>` : `
    <div class="rb-section"><h3>Single-season records</h3><p class="rb-sub">The best single season in each stat${picked.length > 1 ? ` across ${rbEsc(range)}` : ""}.</p>${rbSingleHtml(stats, picked)}</div>
    <div class="rb-section"><h3>Season leaders</h3>
      ${ldHtml(rbLeadersData(stats, picked), picked.map(s => s.label), rbEsc, RB_LD_C)}</div>
    <div class="rb-section"><h3>Top 10 single seasons</h3><p class="rb-sub">Every player-season from ${rbEsc(range)}, best first.</p>${rbTopHtml(stats, picked)}</div>
    <div class="rb-section"><h3>Team seasons</h3>${rbTeamHtml(stats, picked)}</div>
    <p class="rb-note">Rate stats (AVG, OBP, SLG, OPS, K%) need ${RB_MIN_PA_PER_GAME} plate appearances per team game; pitching rates (ERA, WHIP, opponent AVG, per-7 rates, strike %) need ${RB_MIN_IP_PER_GAME} innings per team game — ${picked.map(s => `${rbEsc(s.label)}: ${stats[s.id].qualPA} PA / ${Math.round(stats[s.id].qualOuts / 3)} IP`).join(" · ")}.
      ERA counts every run marked earned in the play-by-play over ${RB_INNINGS}-inning games. Everything comes from the GameChanger games imported for each season, so a season with fewer games imported will have smaller totals.</p>`}
  </div>`;
  spWire(holder);
  if (rbTab === "single" && picked.length) ldWire(holder, picked.map(s => s.label), rbRender);
  if (rbTab === "search" && picked.length) {
    psWire(holder, rbSnapshot(stats, picked), rbEsc, RB_PS_C);
    const q = holder.querySelector("#ps-q"); if (q && document.activeElement !== q && psView.q === "") q.focus({ preventScroll: true });
  }
}

function rbPrint() {
  const h = document.getElementById("recordBookHolder");
  if (!h || !h.querySelector(".rb-section")) return;
  const win = window.open("", "_blank");
  if (!win) { alert("Your browser blocked the print window popup. Please allow popups for this site and try again."); return; }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8" /><title>Duncan Record Book</title>
    <style>@page{size:letter landscape;margin:0.35in;} :root{--text:#1c2733;--muted:#5c6b78;--border:#c9d1d8;} body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;margin:0;color:#1c2733;-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style>
    </head><body>${h.innerHTML}</body></html>`);
  win.document.close();
  win.onload = () => { win.focus(); win.print(); };
}

// Saves a "not the same player" call (or undoes one) on the newest Duncan season you can edit.
function rbSetNotSame(key, apart) {
  const seasons = rbSeasons().slice().reverse();
  const home = seasons.map(s => state.opponents[s.id]).find(o => o && oppCanEdit(o));
  if (!home) { alert("You need edit access to a Duncan season to change this."); return; }
  seasons.forEach(s => { const o = state.opponents[s.id]; if (o && o.rbNotSame && oppCanEdit(o)) o.rbNotSame = o.rbNotSame.filter(k => k.toLowerCase() !== key.toLowerCase()); });
  if (apart) home.rbNotSame = (home.rbNotSame || []).concat(key);
  persist();
  rbRender();
}

(function rbWire() {
  const holder = document.getElementById("recordBookHolder");
  if (!holder) return;
  holder.addEventListener("change", e => {
    const t = e.target;
    if (t.matches("[data-rb-season]")) {
      if (!rbPicked) rbPicked = new Set(rbSeasons().map(s => s.id));
      if (t.checked) rbPicked.add(t.dataset.rbSeason); else rbPicked.delete(t.dataset.rbSeason);
      rbRender();
    } else if (t.id === "rbTopCat") { rbTopCat = t.value; rbRender(); }
    else if (t.id === "rbCareerKind") { rbCareerKind = t.value; rbCareerAll = false; rbRender(); }
    else if (t.id === "rbCareerSort") { rbCareerSort[rbCareerKind] = t.value; rbRender(); }
  });
  holder.addEventListener("click", e => {
    const b = e.target.closest("[data-rb-all]");
    if (b) { rbPicked = b.dataset.rbAll === "1" ? new Set(rbSeasons().map(s => s.id)) : new Set(); rbRender(); return; }
    const tabBtn = e.target.closest("[data-rb-tab]");
    if (tabBtn) { rbTab = tabBtn.dataset.rbTab; rbRender(); return; }
    if (e.target.closest("#rbCareerMore")) { rbCareerAll = !rbCareerAll; rbRender(); return; }
    const ns = e.target.closest("[data-rb-notsame], [data-rb-same]");
    if (ns) { rbSetNotSame(ns.dataset.rbNotsame || ns.dataset.rbSame, !!ns.dataset.rbNotsame); return; }
    if (e.target.closest("#btnRbPrint")) rbPrint();
    if (e.target.closest("#btnRbPublish")) rbPublish();
  });
  const tab = document.querySelector('.tab-btn[data-tab="recordbook"]');
  if (tab) tab.addEventListener("click", () => { rbRender(); if (rbPublishedAt === undefined) rbCheckPublished(); });
})();
