/* seriesprep.js — Series Prep sheet: one page on a whole opponent.
 *   • Their three most dangerous hitters, with how to pitch each one.
 *   • Their weakest spots — where their hitters, pitchers and defense rank worst against
 *     every other team in your records.
 *   • Steal risk — how often and when they run, and who.
 *   • Which of our pitchers matches up best, and why.
 *
 * Everything comes from the imported GameChanger games, in any scouting record.
 * Uses sitAllTeams / sitH2HStats / sitBatLine (situations.js) and the card* helpers (cards.js).
 * Every global starts with sp/SP_ so it can't collide with the other script files.
 */

// ---------- tunable rules ----------
const SP_MIN_PA = 15;          // hitters need this many PA to make the "dangerous" or "weak" lists
const SP_SHRINK_PA = 30;       // small samples are pulled toward the team's OPS by this many PA
const SP_MIN_BF = 20;          // our pitchers need this many batters faced to be ranked
const SP_BASE_MIN_GAMES = 3;   // teams with fewer games don't count toward the "normal team" baseline
const SP_WEAK_Z = 0.5;         // a stat is a weak spot when it's this many spreads worse than normal...
const SP_WEAK_REL = 0.06;      // ...and at least this far off normal (6%), so tiny gaps don't make the list

let spSel = { opp: "", ours: "" };

function spEsc(s) { return sitEsc(s); }
function spAvg(v) { return v == null ? "—" : v.toFixed(3).replace(/^0/, "").replace(/^-0/, "-"); }
function spPct(v) { return v == null ? "—" : Math.round(v) + "%"; }
function spKey(key) {
  const cut = key.indexOf("::");
  const opp = cut > 0 && state.opponents[key.slice(0, cut)];
  return opp ? { opp, team: key.slice(cut + 2) } : null;
}
const spIsUs = t => /duncan/i.test(t || "");
const spNorm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(19|20)\d\d\b/g, "").trim();
function spSameTeam(a, b) {
  const x = spNorm(a), y = spNorm(b);
  return !!x && !!y && (x === y || x.startsWith(y + " ") || y.startsWith(x + " "));
}

/* ===================== baseline: what a normal team looks like ===================== */

// Each stat the weak-spot finder looks at: where to read it, which way is bad for THEM,
// and the advice line when it's a weak spot. side "bat" = attack their hitters, "us" = our offense.
const SP_WEAK = [
  { side: "bat", get: s => s.bat.kPct, bad: +1, fmt: spPct, say: (v, n) => `Strike out ${v} of the time (normal ${n}) — get to two strikes and expand.` },
  { side: "bat", get: s => s.bat.contact, bad: -1, fmt: spPct, say: (v, n) => `Make contact on only ${v} of swings (normal ${n}) — challenge them with swing-and-miss stuff.` },
  { side: "bat", get: s => s.bat.bbPct, bad: -1, fmt: spPct, say: (v, n) => `Rarely walk — ${v} of PAs (normal ${n}). They'll chase; expand the zone.` },
  { side: "bat", get: s => s.bat.fpSwing, bad: -1, fmt: spPct, say: (v, n) => `Swing at the first pitch only ${v} (normal ${n}) — steal strike one.` },
  { side: "bat", get: s => s.bat.fpSwing, bad: +1, fmt: spPct, say: (v, n) => `Swing at the first pitch ${v} (normal ${n}) — start them with something off the plate.` },
  { side: "bat", get: s => s.bat.xbhPct, bad: -1, fmt: v => v == null ? "—" : v.toFixed(1) + "%", say: (v, n) => `Little power — extra-base hits in ${v} of PAs (normal ${n}). Attack the zone, outfield in a step.` },
  { side: "bat", get: s => s.bat.obp, bad: -1, fmt: spAvg, say: (v, n) => `Low on-base — ${v} OBP (normal ${n}). Make them earn it; no free passes.` },
  { side: "bat", get: s => s.bat.ppa, bad: -1, fmt: v => v == null ? "—" : v.toFixed(2), say: (v, n) => `Quick at-bats — ${v} pitches per PA (normal ${n}). Pound strikes early.` },
  { side: "us", get: s => s.pit.bbPct, bad: +1, fmt: spPct, say: (v, n) => `Their pitchers walk or hit ${v} of batters (normal ${n}) — be patient, make them throw strikes.` },
  { side: "us", get: s => s.pit.fpsPct, bad: -1, fmt: spPct, say: (v, n) => `Their pitchers throw a first-pitch strike only ${v} (normal ${n}) — take strike one and hunt in hitter's counts.` },
  { side: "us", get: s => s.pit.contact, bad: +1, fmt: spPct, say: (v, n) => `Hittable — batters make contact on ${v} of swings against them (normal ${n}). Be aggressive in the zone.` },
  { side: "us", get: s => s.pit.ops, bad: +1, fmt: spAvg, say: (v, n) => `Batters hit them hard — ${v} OPS against (normal ${n}).` },
  { side: "us", get: s => s.errg, bad: +1, fmt: v => v == null ? "—" : v.toFixed(2), say: (v, n) => `Make ${v} errors a game (normal ${n}) — put the ball in play and run hard.` },
  { side: "us", get: s => s.sbAllowedG, bad: +1, fmt: v => v == null ? "—" : v.toFixed(1), say: (v, n) => `Give up ${v} steals a game (normal ${n}) — run on them.` },
];

// Steals given up by this team's pitchers and catchers.
function spStealsAgainst(key) {
  const k = spKey(key);
  if (!k) return null;
  const logs = (k.opp.gameLogs || []).filter(g => (g.events || []).some(e => e.team === k.team));
  const st = logs.flatMap(g => (g.steals || []).filter(s => s.pitcherTeam === k.team));
  return { games: logs.length, sb: st.filter(s => s.type === "SB").length, cs: st.filter(s => s.type !== "SB").length };
}

function spStats(key) {
  const s = sitH2HStats(key);
  if (!s) return null;
  const sa = spStealsAgainst(key);
  s.sbAllowedG = sa && sa.games ? sa.sb / sa.games : null;
  s.stealsAgainst = sa;
  return s;
}

// Mean and spread of every SP_WEAK stat across all teams with enough games.
function spBaseline(teams) {
  const pool = teams.filter(t => t.games >= SP_BASE_MIN_GAMES).map(t => spStats(t.key)).filter(Boolean);
  return SP_WEAK.map(w => {
    const vals = pool.map(w.get).filter(v => v != null && isFinite(v));
    if (vals.length < 3) return null;
    const mean = vals.reduce((a, v) => a + v, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length) || 1e-9;
    return { mean, sd, n: vals.length };
  });
}

// How far each stat sits from normal, in spreads; + means better for THEM.
function spZ(stats, base, get, dir) {
  const i = SP_WEAK.findIndex(w => w.get === get && w.bad === dir);
  const b = base[i], v = get(stats);
  return b && v != null ? (v - b.mean) / b.sd * -dir : 0;
}

/* ===================== their hitters ===================== */

function spHitters(k) {
  const logs = k.opp.gameLogs || [];
  const ev = logs.flatMap(g => (g.events || []).filter(e => e.team === k.team));
  const totals = aggregateGameLogStats(ev,
    logs.flatMap(g => g.steals || []).filter(s => s.team === k.team),
    logs.flatMap(g => g.scores || []).filter(s => s.team === k.team), [], [], []);
  const list = Object.values(totals).filter(t => t.PA > 0 && (!t.team || t.team === k.team));
  const byName = {};
  ev.forEach(e => { (byName[e.batter] = byName[e.batter] || []).push(e); });
  const sumPA = list.reduce((a, t) => a + t.PA, 0);
  const teamOps = sumPA ? list.reduce((a, t) => a + computeBattingMetrics(t).ops * t.PA, 0) / sumPA : 0.6;
  list.forEach(t => {
    t.m = computeBattingMetrics(t);
    // Small samples pulled toward the team's OPS, so a 3-for-4 doesn't top the list.
    t.adj = (t.m.ops * t.PA + teamOps * SP_SHRINK_PA) / (t.PA + SP_SHRINK_PA);
    t.spray = cardSpray(byName[t.name]);
  });
  const regulars = list.filter(t => t.PA >= SP_MIN_PA).sort((a, b) => b.adj - a.adj);
  return { all: list, regulars, teamOps };
}

function spSprayWord(sp) {
  if (sp.located < 6) return "";
  const side = sp.leftPct >= 45 && sp.leftPct > sp.rightPct ? `pulls/left side ${sp.leftPct}%`
    : sp.rightPct >= 45 && sp.rightPct > sp.leftPct ? `right side ${sp.rightPct}%` : "all fields";
  return `${side}${sp.bip >= 8 ? ` · ${sp.gbPct}% grounders` : ""}`;
}

/* ===================== steal risk ===================== */

function spStealRisk(k, hit) {
  const logs = (k.opp.gameLogs || []).filter(g => (g.events || []).some(e => e.team === k.team));
  const G = logs.length || 1;
  const st = logs.flatMap(g => (g.steals || []).filter(s => s.team === k.team));
  const sb = st.filter(s => s.type === "SB").length, cs = st.length - sb;
  const perG = st.length / G;
  // When they go: the base state when a steal was tried during an at-bat.
  const tries = logs.flatMap(g => (g.events || []).filter(e => e.team === k.team && e.stealTry && e.basesBefore != null));
  const when = {};
  tries.forEach(e => {
    const b = e.basesBefore;
    const lab = b === 1 ? "Runner on 1st" : b === 2 ? "Runner on 2nd" : b === 3 ? "1st & 2nd" : b === 5 ? "1st & 3rd" : "Other";
    when[lab] = (when[lab] || 0) + 1;
  });
  const outsTries = [0, 0, 0];
  tries.forEach(e => { if (e.outsBeforePlay >= 0 && e.outsBeforePlay <= 2) outsTries[e.outsBeforePlay]++; });
  const runners = hit.all.filter(t => (t.SB || 0) + (t.CS || 0) > 0)
    .sort((a, b) => (b.SB + b.CS) - (a.SB + a.CS) || b.SB - a.SB).slice(0, 4);
  // Which base and what count they steal on (from the play text).
  const toBase = {}, counts = {};
  st.forEach(s => {
    const b = String(s.base || "").toLowerCase();
    const lab = /3|third/.test(b) ? "3rd" : /home|4/.test(b) ? "home" : /2|second/.test(b) ? "2nd" : null;
    if (lab) toBase[lab] = (toBase[lab] || 0) + 1;
    if (s.count && /^\d-\d$/.test(s.count)) counts[s.count] = (counts[s.count] || 0) + 1;
  });
  const bunts = hit.all.reduce((a, t) => a + (t.BUNT || 0), 0);
  const level = perG >= 2 ? "HIGH" : perG >= 1 ? "MEDIUM" : "LOW";
  return { level, perG, sb, cs, pct: st.length ? Math.round(sb / st.length * 100) : null, when, tries: tries.length, outsTries, runners, buntsG: bunts / G, games: logs.length, toBase, counts, total: st.length };
}

/* ===================== our pitchers ===================== */

// sitBatLine plus OPS.
function spLine(ev) {
  const L = sitBatLine(ev);
  L.ops = L.obp != null && L.slg != null ? L.obp + L.slg : null;
  return L;
}

function spOurPitchers(ourKey, oppTeam, oppStats, base) {
  const k = spKey(ourKey);
  if (!k) return [];
  const logs = (k.opp.gameLogs || []).filter(g => (g.events || []).some(e => e.pitcherTeam === k.team));
  const ev = logs.flatMap(g => (g.events || []).filter(e => e.pitcherTeam === k.team && e.pitcher));
  const steals = logs.flatMap(g => (g.steals || []).filter(s => s.pitcherTeam === k.team && s.pitcher));
  const byP = {};
  ev.forEach(e => { (byP[e.pitcher] = byP[e.pitcher] || []).push(e); });
  const recent = cardPitchers(k.opp.gameLogs, k.team, new Date());
  const lastBy = {};
  recent.list.forEach(p => { lastBy[p.name] = p; });

  const list = Object.keys(byP).map(name => {
    const pe = byP[name], L = spLine(pe);
    const bip = pe.filter(e => e.isBip);
    const gb = bip.filter(e => glogBattedBallType(e) === "GB").length;
    const sbA = steals.filter(s => s.pitcher === name && s.type === "SB").length;
    const vs = pe.filter(e => spSameTeam(e.team, oppTeam));
    return {
      name, bf: L.pa, kPct: L.kPct, bbPct: L.bbPct, ops: L.ops,
      avg: L.avg, strikePct: L.strikePct, whiff: L.whiff, gbPct: bip.length >= 8 ? gb / bip.length * 100 : null,
      sbPer: L.pa ? sbA / L.pa * 25 : null, // steals allowed per 25 batters (about a game)
      vs: vs.length ? spLine(vs) : null, last: lastBy[name] || null,
    };
  }).filter(p => p.bf >= SP_MIN_BF && !/unidentified/i.test(p.name));
  if (!list.length) return list;

  // Each pitcher's stats against the rest of our staff, in spreads (+ = better).
  const z = (get, dir) => {
    const vals = list.map(get).filter(v => v != null);
    const mean = vals.reduce((a, v) => a + v, 0) / (vals.length || 1);
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (vals.length || 1)) || 1;
    return p => { const v = get(p); return v == null ? 0 : (v - mean) / sd * dir; };
  };
  const zK = z(p => p.kPct, 1), zBB = z(p => p.bbPct, -1), zOps = z(p => p.ops, -1), zGB = z(p => p.gbPct, 1),
    zSB = z(p => p.sbPer, -1), zStr = z(p => p.strikePct, 1);

  // What this opponent is like, in spreads from a normal team (+ = more of it).
  const o = oppStats;
  const oppK = -spZ(o, base, SP_WEAK[0].get, +1);       // strikes out a lot
  const oppPatient = spZ(o, base, SP_WEAK[2].get, -1);  // walks a lot
  const oppPower = spZ(o, base, SP_WEAK[5].get, -1);    // hits for power
  const oppRun = o.sbg != null ? Math.max(0, (o.sbg - 1) / 1) : 0;
  const clamp = v => Math.max(0, Math.min(2, v));
  const w = { k: clamp(oppK) * 0.6, bb: clamp(oppPatient) * 0.6, pow: clamp(oppPower) * 0.6, run: clamp(oppRun) * 0.5 };

  list.forEach(p => {
    const parts = [
      { v: zOps(p) * 1.0, why: "", key: "ops" },
      { v: (zK(p) + zBB(p)) * 0.6, why: "", key: "kbb" },
      { v: zK(p) * w.k, why: `they strike out a lot, he gets K's (${spPct(p.kPct)})`, key: "k" },
      { v: zBB(p) * w.bb + zStr(p) * w.bb * 0.5, why: `they take walks, he throws strikes (${spPct(p.strikePct)} strikes, ${spPct(p.bbPct)} BB)`, key: "bb" },
      { v: zGB(p) * w.pow, why: `they hit for power, he keeps it on the ground (${spPct(p.gbPct)} grounders)`, key: "gb" },
      { v: zSB(p) * w.run, why: `they run, he holds runners (${p.sbPer == null ? "—" : p.sbPer.toFixed(1)} SB a game)`, key: "sb" },
    ];
    let score = parts.reduce((a, x) => a + x.v, 0);
    // Has he already handled this team?
    if (p.vs && p.vs.pa >= 6 && p.vs.ops != null && o.bat.ops != null) {
      const d = (o.bat.ops - p.vs.ops) * 3;
      score += Math.max(-1, Math.min(1, d));
      parts.push({ v: d, why: `held them to ${spAvg(p.vs.ops)} OPS in ${p.vs.pa} PA`, key: "vs" });
    }
    p.score = score;
    p.reasons = parts.filter(x => x.v > 0.25 && x.why).sort((a, b) => b.v - a.v).slice(0, 2).map(x => x.why);
    if (zOps(p) > 0.5) p.reasons.unshift(`${spAvg(p.ops)} OPS against — among our hardest to hit`);
    if (!p.reasons.length) p.reasons.push(`${spPct(p.kPct)} K, ${spPct(p.bbPct)} BB, ${spAvg(p.ops)} OPS against`);
    p.reasons = p.reasons.slice(0, 3);
  });
  return list.sort((a, b) => b.score - a.score);
}

/* ===================== the sheet ===================== */

const SP_CSS = `
.sp-sheet{font-family:inherit;color:#1c2733;background:#fff;border:1px solid #c9d1d8;border-radius:10px;padding:16px 18px;max-width:1000px;}
.sp-head{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;border-bottom:3px solid #1c2733;padding-bottom:8px;margin-bottom:12px;flex-wrap:wrap;}
.sp-kicker{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#5c6b78;font-weight:700;}
.sp-title{font-size:26px;font-weight:800;line-height:1.1;}
.sp-meta{font-size:13px;color:#5c6b78;text-align:right;}
.sp-meta b{color:#1c2733;}
.sp-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;}
.sp-box{border:1px solid #c9d1d8;border-radius:8px;padding:10px 12px;break-inside:avoid;}
.sp-box h3{margin:0 0 8px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#1c2733;display:flex;justify-content:space-between;align-items:center;gap:8px;}
.sp-full{grid-column:1/-1;}
.sp-hitter{display:grid;grid-template-columns:28px 1fr;gap:8px;padding:7px 0;border-top:1px solid #e6eaee;}
.sp-hitter:first-of-type{border-top:0;}
.sp-rank{width:26px;height:26px;border-radius:50%;background:#b3352c;color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:14px;}
.sp-name{font-weight:800;font-size:15px;}
.sp-line{font-size:12px;color:#5c6b78;margin-top:1px;}
.sp-tip{font-size:13px;margin-top:3px;}
.sp-list{margin:0;padding-left:18px;font-size:13px;}
.sp-list li{margin:4px 0;}
.sp-sub{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#5c6b78;margin:8px 0 2px;}
.sp-badge{font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;color:#fff;letter-spacing:.06em;}
.sp-HIGH{background:#b3352c;}.sp-MEDIUM{background:#c27c0e;}.sp-LOW{background:#2f7d4f;}
.sp-steal-nums{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;margin-bottom:4px;}
.sp-steal-nums b{font-size:18px;display:block;}
.sp-best{display:flex;gap:12px;align-items:flex-start;background:#f3f6f8;border-radius:8px;padding:10px 12px;margin-bottom:8px;}
.sp-best .sp-name{font-size:18px;}
.sp-tbl{width:100%;border-collapse:collapse;font-size:12px;}
.sp-tbl th{text-align:right;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#5c6b78;border-bottom:1px solid #c9d1d8;padding:4px 5px;}
.sp-tbl td{text-align:right;padding:4px 5px;border-bottom:1px solid #eef1f3;white-space:nowrap;}
.sp-tbl th:first-child,.sp-tbl td:first-child{text-align:left;}
.sp-tbl td.sp-why{white-space:normal;text-align:left;color:#5c6b78;min-width:160px;}
.sp-tbl tr.sp-top td{font-weight:700;color:#1c2733;}
.sp-scroll{overflow-x:auto;}
.sp-note{font-size:11px;color:#5c6b78;margin-top:10px;}
.sp-empty{font-size:13px;color:#5c6b78;}
@media (max-width:700px){.sp-sheet{padding:12px;}.sp-grid{grid-template-columns:minmax(0,1fr);}.sp-meta{text-align:left;}.sp-title{font-size:22px;}}
@media print{.sp-sheet{border:0;padding:0;max-width:none;}.sp-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);}.sp-box{padding:6px 8px;}.sp-tip,.sp-list{font-size:11px;}.sp-name{font-size:13px;}.sp-title{font-size:20px;}}
`;

function spLastOuting(p) {
  if (!p.last || !p.last.last) return "";
  const d = p.last.daysSince;
  return d == null || !isFinite(d) ? `Last outing: ${p.last.last.pitches} pitches` : `Last pitched ${d === 0 ? "today" : d === 1 ? "yesterday" : d + " days ago"} · ${p.last.last.pitches} pitches`;
}

function spSheetHtml(oppKey, ourKey, teams) {
  const k = spKey(oppKey);
  if (!k) return `<p class="hint">Pick an opponent.</p>`;
  const S = spStats(oppKey);
  if (!S) return `<p class="hint">No games for that team.</p>`;
  const base = spBaseline(teams);
  const hit = spHitters(k);
  const steal = spStealRisk(k, hit);
  const ours = ourKey && ourKey !== "none" ? spOurPitchers(ourKey, k.team, S, base) : [];
  const ourTeam = ourKey && spKey(ourKey) ? spKey(ourKey).team : "";

  // Top three dangerous hitters.
  const top = hit.regulars.slice(0, 3);
  const topHtml = top.length ? top.map((t, i) => {
    const kPct = Math.round(t.K / t.PA * 100);
    const sw = spSprayWord(t.spray);
    return `<div class="sp-hitter"><div class="sp-rank">${i + 1}</div><div>
      <div class="sp-name">${spEsc(t.name)}</div>
      <div class="sp-line">${spAvg(t.m.avg)} / ${spAvg(t.m.obp)} / ${spAvg(t.m.slg)} · ${t.PA} PA · ${t.XBH || 0} XBH · ${kPct}% K${t.SB ? ` · ${t.SB} SB` : ""}${sw ? ` · ${sw}` : ""}</div>
      <div class="sp-tip">${spEsc(cardHandleLine(t))}</div></div></div>`;
  }).join("") : `<p class="sp-empty">No hitter has ${SP_MIN_PA}+ plate appearances yet.</p>`;

  // Weak spots: each stat's distance from normal, worst first.
  const weak = [];
  SP_WEAK.forEach((w, i) => {
    const b = base[i], v = w.get(S);
    if (!b || v == null) return;
    const zBad = (v - b.mean) / b.sd * w.bad;
    const relGap = Math.abs(v - b.mean) / (Math.abs(b.mean) || 1);
    if (zBad >= SP_WEAK_Z && relGap >= SP_WEAK_REL) weak.push({ w, zBad, text: w.say(w.fmt(v), w.fmt(b.mean)) });
  });
  const bat = weak.filter(x => x.w.side === "bat").sort((a, b) => b.zBad - a.zBad).slice(0, 4);
  const us = weak.filter(x => x.w.side === "us").sort((a, b) => b.zBad - a.zBad).slice(0, 4);
  const easy = hit.regulars.slice(-3).reverse().filter(t => !top.includes(t));
  const weakHtml = `
    <div class="sp-sub">Pitching to them</div>
    ${bat.length ? `<ul class="sp-list">${bat.map(x => `<li>${spEsc(x.text)}</li>`).join("")}</ul>` : `<p class="sp-empty">No hitting stat stands out as weak — a solid lineup.</p>`}
    ${easy.length ? `<div class="sp-sub">Easiest outs</div><ul class="sp-list">${easy.map(t => `<li><b>${spEsc(t.name)}</b> — ${spAvg(t.m.avg)} AVG, ${spAvg(t.m.ops)} OPS in ${t.PA} PA. Attack the zone, don't walk him.</li>`).join("")}</ul>` : ""}
    <div class="sp-sub">When we hit</div>
    ${us.length ? `<ul class="sp-list">${us.map(x => `<li>${spEsc(x.text)}</li>`).join("")}</ul>` : `<p class="sp-empty">Their pitching and defense don't have a clear hole.</p>`}`;

  // Steal risk.
  const whenRows = Object.entries(steal.when).sort((a, b) => b[1] - a[1]);
  const baseRows = Object.entries(steal.toBase).sort((a, b) => b[1] - a[1]);
  const countRows = Object.entries(steal.counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const outsBest = steal.tries ? steal.outsTries.indexOf(Math.max(...steal.outsTries)) : -1;
  const stealHtml = `
    <div class="sp-steal-nums">
      <div><b>${steal.perG.toFixed(1)}</b>tries a game</div>
      <div><b>${steal.sb}-${steal.cs}</b>SB-CS</div>
      <div><b>${steal.pct == null ? "—" : steal.pct + "%"}</b>success</div>
      <div><b>${steal.buntsG.toFixed(1)}</b>bunts a game</div>
    </div>
    ${whenRows.length ? `<div class="sp-sub">Base state when they go</div><ul class="sp-list">${whenRows.slice(0, 3).map(([lab, n]) => `<li>${spEsc(lab)} — ${n} of ${steal.tries} tries (${Math.round(n / steal.tries * 100)}%)</li>`).join("")}
      ${outsBest >= 0 ? `<li>Most often with ${outsBest} out${outsBest === 1 ? "" : "s"} (${steal.outsTries[outsBest]} of ${steal.tries})</li>` : ""}</ul>` : ""}
    ${baseRows.length || countRows.length ? `<div class="sp-sub">Where and when</div><ul class="sp-list">
      ${baseRows.length ? `<li>Steals of ${baseRows.map(([b, n]) => `${b} ${n}`).join(", ")}</li>` : ""}
      ${countRows.length ? `<li>Run most on ${countRows.map(([c, n]) => `${c} (${n})`).join(", ")}</li>` : ""}</ul>` : ""}
    ${steal.runners.length ? `<div class="sp-sub">Who runs</div><ul class="sp-list">${steal.runners.map(t => `<li><b>${spEsc(t.name)}</b> — ${t.SB}-${t.CS} SB-CS</li>`).join("")}</ul>`
      : steal.total ? "" : `<p class="sp-empty">Nobody has a steal attempt in the imported games.</p>`}
    <p class="sp-tip" style="margin-top:6px;"><b>Plan:</b> ${steal.level === "HIGH" ? "Expect them to run. Slide step, vary holds, pitchouts in running counts, and have the catcher ready on the first pitch." : steal.level === "MEDIUM" ? "They'll pick their spots — watch the runners listed above and be quick to the plate with them on." : "They rarely run. Focus on the hitter; a normal look over is enough."}</p>`;

  // Our pitchers: the best match in its own box, the whole staff in a full-width table below.
  let pitHtml, staffHtml = "";
  if (!ourKey || ourKey === "none") pitHtml = `<p class="sp-empty">Pick our team above to match up our pitchers.</p>`;
  else if (!ours.length) pitHtml = `<p class="sp-empty">None of our pitchers has faced ${SP_MIN_BF}+ batters in the imported games yet.</p>`;
  else {
    const b = ours[0], nx = ours[1];
    pitHtml = `
      <div class="sp-best"><div class="sp-rank" style="background:#1c2733;">★</div><div>
        <div class="sp-kicker">Best match</div><div class="sp-name">${spEsc(b.name)}</div>
        <div class="sp-line">${b.bf} batters faced · ${spPct(b.kPct)} K · ${spPct(b.bbPct)} BB · ${spAvg(b.ops)} OPS against${b.vs ? ` · vs ${spEsc(k.team)} ${spAvg(b.vs.avg)} in ${b.vs.pa} PA` : ""}</div>
        <ul class="sp-list">${b.reasons.map(r => `<li>${spEsc(r)}</li>`).join("")}</ul>
        ${spLastOuting(b) ? `<div class="sp-line">${spEsc(spLastOuting(b))}</div>` : ""}
      </div></div>
      ${nx ? `<p class="sp-tip"><b>Next best:</b> ${spEsc(nx.name)} — ${spEsc(nx.reasons[0] || "")}</p>` : ""}`;
    staffHtml = `<div class="sp-box sp-full"><h3>Our staff vs ${spEsc(k.team)}</h3>
      <div class="sp-scroll"><table class="sp-tbl"><thead><tr><th>Pitcher</th><th>BF</th><th>K%</th><th>BB%</th><th>Strike%</th><th>GB%</th><th>OPS vs</th><th>Vs ${spEsc(k.team)}</th><th>Last out</th><th style="text-align:left;">Why</th></tr></thead><tbody>
      ${ours.map((p, i) => `<tr class="${i === 0 ? "sp-top" : ""}"><td>${i + 1}. ${spEsc(p.name)}</td><td>${p.bf}</td><td>${spPct(p.kPct)}</td><td>${spPct(p.bbPct)}</td><td>${spPct(p.strikePct)}</td><td>${spPct(p.gbPct)}</td><td>${spAvg(p.ops)}</td>
        <td>${p.vs ? `${spAvg(p.vs.avg)} in ${p.vs.pa} PA` : "—"}</td><td>${p.last && p.last.daysSince != null && isFinite(p.last.daysSince) ? p.last.daysSince + "d ago" : "—"}</td><td class="sp-why">${spEsc(p.reasons.join(" · "))}</td></tr>`).join("")}
      </tbody></table></div></div>`;
  }

  const rec = S.w + S.l ? `${S.w}-${S.l}` : "";
  return `<style>${SP_CSS}</style><div class="sp-sheet">
    <div class="sp-head"><div><div class="sp-kicker">Series Prep</div><div class="sp-title">${spEsc(k.team)}</div></div>
      <div class="sp-meta">${S.games} game${S.games === 1 ? "" : "s"} imported${rec ? ` · <b>${rec}</b>` : ""}${S.rpg != null ? ` · ${S.rpg.toFixed(1)} runs scored, ${S.rapg.toFixed(1)} allowed a game` : ""}<br>
      Team ${spAvg(S.bat.avg)} AVG · ${spAvg(S.bat.ops)} OPS · ${spPct(S.bat.kPct)} K${S.era7 != null ? ` · pitching ${S.era7.toFixed(2)} runs/7` : ""}</div></div>
    <div class="sp-grid">
      <div class="sp-box"><h3>Most dangerous hitters</h3>${topHtml}</div>
      <div class="sp-box"><h3>Where they're weak</h3>${weakHtml}</div>
      <div class="sp-box"><h3>Steal risk <span class="sp-badge sp-${steal.level}">${steal.level}</span></h3>${stealHtml}</div>
      <div class="sp-box"><h3>Our pitching matchup${ourTeam ? ` <span style="font-weight:600;color:#5c6b78;letter-spacing:0;text-transform:none;">${spEsc(ourTeam)}</span>` : ""}</h3>${pitHtml}</div>
      ${staffHtml}
    </div>
    <p class="sp-note">"Normal" is the average of every team with ${SP_BASE_MIN_GAMES}+ games across your scouting records. Hitters need ${SP_MIN_PA}+ PA to be ranked, and short samples are pulled toward the team average. Our pitchers need ${SP_MIN_BF}+ batters faced; the best match weighs who's hardest to hit plus what fits this lineup (strikeouts vs. a team that whiffs, strikes vs. a patient team, grounders vs. power, holding runners vs. a running team) and how he's done against them before.</p>
  </div>`;
}

function spRender() {
  const holder = document.getElementById("gcSeriesPrepHolder");
  const po = document.getElementById("spOpp"), pu = document.getElementById("spOurs");
  if (!holder || !po || !pu) return;
  const teams = typeof sitAllTeams === "function" ? sitAllTeams() : [];
  if (!teams.length) { holder.innerHTML = `<p class="hint">Import some games first.</p>`; po.innerHTML = pu.innerHTML = ""; return; }
  const keys = teams.map(t => t.key);
  const usTeams = teams.filter(t => spIsUs(t.team));
  if (!keys.includes(spSel.opp)) {
    // Default: the team in the Team filter, else the most-played opponent in this record.
    const cur = typeof currentOpponent === "function" && currentOpponent();
    const tf = document.getElementById("gcTeamFilter");
    const pick = cur && tf && tf.value ? `${cur.id}::${tf.value}` : "";
    const inRec = teams.filter(t => cur && t.key.startsWith(cur.id + "::") && !spIsUs(t.team)).sort((a, b) => b.games - a.games);
    spSel.opp = keys.includes(pick) && !spIsUs(tf.value) ? pick : (inRec[0] || teams.find(t => !spIsUs(t.team)) || teams[0]).key;
  }
  if (spSel.ours !== "none" && !keys.includes(spSel.ours)) {
    const best = usTeams.slice().sort((a, b) => b.games - a.games)[0];
    spSel.ours = best ? best.key : "none";
  }
  const opts = (list, sel) => list.map(t => `<option value="${spEsc(t.key)}"${t.key === sel ? " selected" : ""}>${spEsc(t.label)}</option>`).join("");
  po.innerHTML = opts(teams.filter(t => !spIsUs(t.team)).concat(teams.filter(t => spIsUs(t.team))), spSel.opp);
  pu.innerHTML = `<option value="none">— skip —</option>` + opts(usTeams.length ? usTeams : teams, spSel.ours);
  holder.innerHTML = spSheetHtml(spSel.opp, spSel.ours, teams);
}

(function spWire() {
  const po = document.getElementById("spOpp"), pu = document.getElementById("spOurs");
  if (po) po.addEventListener("change", () => { spSel.opp = po.value; spRender(); });
  if (pu) pu.addEventListener("change", () => { spSel.ours = pu.value; spRender(); });
  const pr = document.getElementById("btnPrintSeriesPrep");
  if (pr) pr.addEventListener("click", () => {
    const h = document.getElementById("gcSeriesPrepHolder");
    if (!h || !h.querySelector(".sp-sheet")) return;
    const win = window.open("", "_blank");
    if (!win) { alert("Your browser blocked the print window popup. Please allow popups for this site and try again."); return; }
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8" /><title>Series Prep</title>
      <style>@page{size:letter portrait;margin:0.35in;} body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style>
      </head><body>${h.innerHTML}</body></html>`);
    win.document.close();
    win.onload = () => { win.focus(); win.print(); };
  });
})();
