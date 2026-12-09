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
const RB_MIN_PA_PER_GAME = 2;     // rate stats (AVG, OPS…) need this many PA per team game
const RB_MIN_IP_PER_GAME = 0.75;  // pitching rate stats (ERA, WHIP…) need this many IP per team game
const RB_INNINGS = 7;             // high school game length, for ERA and per-7 rates
const RB_US = /duncan|demons/i;

let rbPicked = null;        // Set of season ids picked; null = not chosen yet (all)
let rbTopCat = "OPS";       // the Top 10 table's stat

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

  const hitters = Object.values(bat).filter(t => t.PA > 0 && (!t.team || t.team === T) && t.name).map(t => {
    const m = computeBattingMetrics(t);
    return {
      name: t.name, season, PA: t.PA, AB: t.AB, H: t.H, "2B": t["2B"], "3B": t["3B"], HR: t.HR, RBI: t.RBI, R: t.RunsScored,
      BB: t.BB, HBP: t.HBP, SB: t.SB, XBH: t.XBH, TB: m.totalBases, K: t.K,
      AVG: t.AB ? m.avg : null, OBP: t.PA ? m.obp : null, SLG: t.AB ? m.slg : null, OPS: t.PA ? m.ops : null,
      KPCT: t.PA ? t.K / t.PA * 100 : null,
    };
  });
  const pitchers = Object.values(pit).filter(p => p.battersFaced > 0 && p.name && !/unidentified/i.test(p.name)).map(p => {
    const ip = p.outs / 3;
    const ab = p.battersFaced - p.BB - p.HBP;
    return {
      name: p.name, season, outs: p.outs, IP: ip, BF: p.battersFaced, K: p.K, BB: p.BB, H: p.H, ER: p.ER, R: p.R,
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

/* ===================== page ===================== */

const RB_CSS = `
.rb-wrap{max-width:1100px;}
.rb-head{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;border-bottom:3px solid var(--text);padding-bottom:8px;margin-bottom:14px;}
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
@media (max-width:700px){.rb-title{font-size:22px;}.rb-section{padding:12px;}.rb-tbl{font-size:13px;}.rb-tbl .rb-cat{min-width:120px;}}
@media print{.rb-chips,.rb-noprint{display:none !important;}.rb-section{border:0;padding:0;margin:10px 0;break-inside:avoid;}.rb-scroll{overflow:visible;}.rb-tbl{font-size:11px;}.rb-tbl td,.rb-tbl th{padding:3px 6px;}}
`;

function rbLeadersHtml(stats, picked) {
  const rows = [];
  let group = "";
  RB_CATS.forEach(cat => {
    const g = cat[2] === "bat" ? "Hitting" : "Pitching";
    if (g !== group) { group = g; rows.push(`<tr class="rb-group"><td class="rb-cat">${g}</td>${picked.map(() => "<td></td>").join("")}</tr>`); }
    const leads = picked.map(s => rbLeader(stats[s.id], cat));
    const vals = leads.filter(Boolean).map(x => x.value);
    let best = null;
    vals.forEach(v => { if (best == null || rbBetter(cat, v, best)) best = v; });
    const cells = leads.map(ld => {
      if (!ld) return `<td class="rb-cell"><span class="rb-none">—</span></td>`;
      const isBest = picked.length > 1 && rbSame(ld.value, best);
      const who = ld.players.length > 3 ? `${ld.players.length} tied` : ld.players.map(p => rbEsc(p.name)).join(" / ");
      return `<td class="rb-cell${isBest ? " rb-best" : ""}"><div class="rb-name">${isBest ? '<span class="rb-star">★</span>' : ""}${who}</div><div class="rb-val">${cat[5](ld.value, ld.players[0])}</div></td>`;
    }).join("");
    rows.push(`<tr><td class="rb-cat">${rbEsc(cat[1])}</td>${cells}</tr>`);
  });
  return `<div class="rb-scroll"><table class="rb-tbl" style="table-layout:fixed;min-width:${180 + picked.length * 140}px;"><colgroup><col style="width:180px">${picked.map(() => "<col>").join("")}</colgroup><thead><tr><th class="rb-cat">Category</th>${picked.map(s => `<th>${rbEsc(s.label)} <span style="font-weight:500;text-transform:none;letter-spacing:0;">· ${s.games} g</span></th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table></div>`;
}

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
    return `<tr><td class="rb-rank">${rank}</td><td><span class="rb-name">${rbEsc(p.name)}</span></td><td><span class="rb-yr">${rbEsc(p.season.label)}</span></td>
      <td class="rb-num" style="font-weight:800;">${cat[5](p[cat[0]], p)}</td>
      ${extra.filter(k => k !== cat[0]).map(k => `<td class="rb-num">${fmt(k)(p[k], p)}</td>`).join("")}</tr>`;
  }).join("");
  return `<div class="rb-top-row rb-noprint"><label style="font-weight:700;font-size:14px;">Stat <select id="rbTopCat">${opts}</select></label></div>
    ${top.length ? `<div class="rb-scroll"><table class="rb-tbl"><thead><tr><th>#</th><th>Player</th><th>Season</th><th class="rb-num">${rbEsc(cat[1])}</th>
      ${extra.filter(k => k !== cat[0]).map(k => `<th class="rb-num">${k === "PA" ? "PA" : rbEsc((RB_CAT[k] || [k, k])[0])}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="rb-sub">Nobody qualifies for this one in the seasons picked.</p>`}`;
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
  return `<div class="rb-scroll"><table class="rb-tbl"><thead><tr><th class="rb-cat">Team</th>${picked.map(s => `<th class="rb-num">${rbEsc(s.label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ===================== publish to the team website ===================== */

// Everything the team site's Record Book page shows (no scouting data). Each season's leaders and
// top 10 come with the raw number too, so the team site can pick the best of whichever seasons a
// player ticks there.
function rbSnapshot(stats, picked) {
  const cats = RB_CATS.map(c => ({ key: c[0], label: c[1], group: c[2] === "bat" ? "Hitting" : "Pitching", hi: c[3] }));
  const leaders = {}, top = {};
  RB_CATS.forEach(cat => {
    leaders[cat[0]] = {};
    top[cat[0]] = [];
    picked.forEach(s => {
      const ld = rbLeader(stats[s.id], cat);
      if (ld) leaders[cat[0]][s.label] = {
        names: ld.players.length > 3 ? [`${ld.players.length} tied`] : ld.players.map(p => p.name),
        value: cat[5](ld.value, ld.players[0]), v: ld.value,
      };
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
  return {
    version: 2,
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
  if (!confirm(`Publish the Record Book for ${seasons.map(s => s.label).join(", ")} to the team website (duncanbaseball.vercel.app)?\n\nAnyone with the team's player link will be able to see these player names and stats. It replaces whatever was published before.`)) return;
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
    holder.innerHTML = `<style>${RB_CSS}</style><div class="rb-wrap"><p class="hint">No Duncan seasons found yet. The Record Book uses scouting records whose name has "Duncan" and a year in it — for example <b>2022 Duncan</b> or <b>2025 Duncan Demons</b> — with our games imported into them.</p></div>`;
    return;
  }
  if (!rbPicked) rbPicked = new Set(seasons.map(s => s.id));
  const picked = seasons.filter(s => rbPicked.has(s.id));
  const stats = {};
  picked.forEach(s => { stats[s.id] = rbSeasonStats(s); });
  const chips = seasons.map(s => `<label class="rb-chip${rbPicked.has(s.id) ? " on" : ""}"><input type="checkbox" data-rb-season="${rbEsc(s.id)}"${rbPicked.has(s.id) ? " checked" : ""}> ${rbEsc(s.label)} <small>${s.games} g</small></label>`).join("");
  const range = picked.length ? (picked.length === 1 ? picked[0].label : `${picked.map(s => s.label).join(", ")}`) : "";
  holder.innerHTML = `<style>${RB_CSS}</style><div class="rb-wrap">
    <div class="rb-head"><div><div class="rb-kicker">Duncan Demons Baseball</div><div class="rb-title">Record Book</div></div>
      <div class="rb-noprint" style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn small" data-rb-all="1" type="button">All seasons</button>
        <button class="btn small" data-rb-all="0" type="button">Clear</button>
        <button class="btn small" id="btnRbPrint" type="button">Print to PDF</button>
        ${typeof scoutUser !== "undefined" && scoutUser && scoutUser.isAdmin ? `<button class="btn small primary" id="btnRbPublish" type="button">Publish to team site</button>` : ""}
      </div></div>
    ${typeof scoutUser !== "undefined" && scoutUser && scoutUser.isAdmin ? `<p class="rb-sub rb-noprint" style="text-align:right;margin:-6px 0 6px;"><span id="rbPublishStatus">${rbEsc(rbPublishMsg || rbPublishedStatus())}</span> Publishing sends the seasons ticked below to the Record Book page on duncanbaseball.vercel.app.</p>` : ""}
    <div class="rb-chips">${chips}</div>
    ${!picked.length ? `<p class="hint" style="margin-top:14px;">Tap one or more seasons above.</p>` : `
    <div class="rb-section"><h3>Category leaders${picked.length > 1 ? " — season by season" : ""}</h3>
      <p class="rb-sub">${rbEsc(range)}.${picked.length > 1 ? " ★ marks the best season among the ones picked." : ""}</p>
      ${rbLeadersHtml(stats, picked)}</div>
    <div class="rb-section"><h3>Top 10 single seasons</h3><p class="rb-sub">Every player-season from ${rbEsc(range)}, best first.</p>${rbTopHtml(stats, picked)}</div>
    <div class="rb-section"><h3>Team seasons</h3>${rbTeamHtml(stats, picked)}</div>
    <p class="rb-note">Rate stats (AVG, OBP, SLG, OPS, K%) need ${RB_MIN_PA_PER_GAME} plate appearances per team game; pitching rates (ERA, WHIP, opponent AVG, per-7 rates, strike %) need ${RB_MIN_IP_PER_GAME} innings per team game — ${picked.map(s => `${rbEsc(s.label)}: ${stats[s.id].qualPA} PA / ${Math.round(stats[s.id].qualOuts / 3)} IP`).join(" · ")}.
      ERA counts every run marked earned in the play-by-play over ${RB_INNINGS}-inning games. Everything comes from the GameChanger games imported for each season, so a season with fewer games imported will have smaller totals.</p>`}
  </div>`;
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
  });
  holder.addEventListener("click", e => {
    const b = e.target.closest("[data-rb-all]");
    if (b) { rbPicked = b.dataset.rbAll === "1" ? new Set(rbSeasons().map(s => s.id)) : new Set(); rbRender(); return; }
    if (e.target.closest("#btnRbPrint")) rbPrint();
    if (e.target.closest("#btnRbPublish")) rbPublish();
  });
  const tab = document.querySelector('.tab-btn[data-tab="recordbook"]');
  if (tab) tab.addEventListener("click", () => { rbRender(); if (rbPublishedAt === undefined) rbCheckPublished(); });
})();
