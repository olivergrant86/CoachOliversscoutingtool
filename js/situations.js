/* situations.js — "Game Situations" and "Compare Teams" report tabs.
 *
 * Game Situations (one team, from the Team filter):
 *   - Run expectancy: for each base/out state, the runs they scored from that point to the end
 *     of the inning, and how often they bunted or tried to steal there.
 *   - Inning by inning: runs scored and given up per inning, per game.
 *   - Count leverage: how they hit once an at-bat reaches each count (0-0 through 3-2).
 * Compare Teams: two teams on one radar (contact, walks, avoiding strikeouts, power, speed,
 *   getting on base) with the numbers underneath.
 *
 * The base/out state and the inning come from the importer (gamelog-parser.js). Games imported
 * before it saved them don't have them until they're Re-run, so those charts say how many games
 * they cover. Everything here is a plain function of the imported game logs.
 * Every global here starts with sit so it can't collide with the other script files.
 */

const SIT_MIN = 6;   // plate appearances before a cell's number is shown at full strength

function sitEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function sitPct(a, b) { return b ? Math.round((a / b) * 100) : null; }
function sitRate3(a, b) { return b ? (a / b).toFixed(3).replace(/^0/, "") : "—"; }

// Games this team batted in: [{ g, events (theirs, in order), scores (all, in this game) }].
function sitTeamGames(gameLogs, team) {
  return (gameLogs || []).map(g => {
    const events = (g.events || []).filter(e => e.team === team);
    return events.length ? { g, events, scores: g.scores || [] } : null;
  }).filter(Boolean);
}

/* ===================== run expectancy ===================== */

const SIT_BASES = [
  [0, "Bases empty"], [1, "Runner on 1st"], [2, "Runner on 2nd"], [4, "Runner on 3rd"],
  [3, "1st & 2nd"], [5, "1st & 3rd"], [6, "2nd & 3rd"], [7, "Bases loaded"],
];

// Base states where a runner has an open base to steal: 1st, 2nd, 1st & 2nd, 1st & 3rd.
const SIT_CAN_STEAL = new Set([1, 2, 3, 5]);

function sitRunExpectancy(games, team) {
  const cell = {};
  let used = 0;
  games.forEach(({ events, scores }) => {
    if (!events.every(e => Number.isInteger(e.basesBefore) && Number.isInteger(e.seq) && Number.isInteger(e.inning))) return;
    used++;
    const runs = scores.filter(s => s.team === team && Number.isInteger(s.seq));
    events.forEach(e => {
      const k = `${e.basesBefore}-${e.outsBeforePlay}`;
      const c = cell[k] || (cell[k] = { n: 0, runs: 0, bunt: 0, steal: 0, scored: 0 });
      const after = runs.filter(s => s.inning === e.inning && s.side === e.side && s.seq >= e.seq).length;
      c.n++; c.runs += after; if (after) c.scored++;
      if (e.isBunt || e.code === "SAC") c.bunt++;
      if (e.stealTry) c.steal++;
    });
  });
  return { cell, used, total: games.length };
}

function sitRunExpectancyHtml(re) {
  if (!re.used) return sitNeedRerun("run expectancy", re.total);
  const all = Object.values(re.cell);
  const maxRuns = Math.max(0.5, ...all.filter(c => c.n >= SIT_MIN).map(c => c.runs / c.n));
  const row = ([mask, label]) => `<tr><th>${label}</th>${[0, 1, 2].map(o => {
    const c = re.cell[`${mask}-${o}`];
    if (!c) return `<td class="sit-re-cell sit-thin">—</td>`;
    const avg = c.runs / c.n;
    const thin = c.n < SIT_MIN;
    const shade = thin ? 0 : Math.min(1, avg / maxRuns);
    const flags = [];
    if (mask && c.bunt) flags.push(`<span class="sit-flag bunt">Bunt ${sitPct(c.bunt, c.n)}%</span>`);
    if (SIT_CAN_STEAL.has(mask) && c.steal) flags.push(`<span class="sit-flag steal">Steal ${sitPct(c.steal, c.n)}%</span>`);
    return `<td class="sit-re-cell${thin ? " sit-thin" : ""}" style="background:rgba(179,53,44,${(shade * 0.55).toFixed(2)});${shade > 0.6 ? "color:#fff;" : ""}">
      <div class="sit-re-v">${avg.toFixed(2)}</div><div class="sit-re-n">${c.n} PA · scored ${sitPct(c.scored, c.n)}%</div>${flags.join("")}</td>`;
  }).join("")}</tr>`;

  // Plain-language reads, only from cells with enough trips.
  const notes = [];
  const solid = Object.entries(re.cell).filter(([, c]) => c.n >= SIT_MIN);
  const label = k => { const [m, o] = k.split("-"); return `${SIT_BASES.find(b => b[0] === +m)[1].toLowerCase()}, ${o} out${o === "1" ? "" : "s"}`; };
  const top = (f, min) => solid.filter(([k, c]) => f(k, c) >= min).sort((a, b) => f(b[0], b[1]) - f(a[0], a[1]))[0];
  const bunt = top((k, c) => (+k.split("-")[0] ? c.bunt / c.n : 0), 0.15);
  if (bunt) notes.push(`<b>Bunt alert:</b> they bunted in ${sitPct(bunt[1].bunt, bunt[1].n)}% of trips with ${label(bunt[0])}.`);
  const steal = top((k, c) => (SIT_CAN_STEAL.has(+k.split("-")[0]) ? c.steal / c.n : 0), 0.15);
  if (steal) notes.push(`<b>Run alert:</b> they tried a steal in ${sitPct(steal[1].steal, steal[1].n)}% of at-bats with ${label(steal[0])}.`);
  const best = top((k, c) => c.runs / c.n, 0);
  if (best) notes.push(`<b>Most dangerous:</b> ${label(best[0])} — ${(best[1].runs / best[1].n).toFixed(2)} runs on average from there.`);
  const lead = re.cell["0-0"];
  if (lead && lead.n >= SIT_MIN) notes.push(`An inning that starts clean scores ${sitPct(lead.scored, lead.n)}% of the time (${(lead.runs / lead.n).toFixed(2)} runs). Keep the leadoff hitter off.`);

  return `
    <div class="sit-sec">
      <div class="sit-h">RUN EXPECTANCY BY SITUATION</div>
      <p class="hint">Runs they scored from that situation to the end of the inning, on average. Darker = more runs.
        Bunt / Steal = how often they bunted or tried a steal in that spot. Grey = under ${SIT_MIN} plate appearances, so read it lightly.</p>
      ${notes.length ? `<ul class="sit-notes">${notes.map(n => `<li>${n}</li>`).join("")}</ul>` : ""}
      <div class="sit-scroll"><table class="sit-re">
        <thead><tr><th></th><th>0 outs</th><th>1 out</th><th>2 outs</th></tr></thead>
        <tbody>${SIT_BASES.map(row).join("")}</tbody>
      </table></div>
      ${sitCoverage(re.used, re.total)}
    </div>`;
}

/* ===================== inning by inning ===================== */

function sitInnings(games, team) {
  const rows = {};
  let used = 0;
  games.forEach(({ g, events, scores }) => {
    if (!scores.every(s => Number.isInteger(s.inning)) || !events.every(e => Number.isInteger(e.inning))) return;
    used++;
    const last = Math.max(...(g.events || []).map(e => e.inning || 0), ...scores.map(s => s.inning || 0));
    for (let i = 1; i <= last; i++) {
      const k = Math.min(i, 8);
      const r = rows[k] || (rows[k] = { games: 0, scored: 0, allowed: 0, scoredIn: 0, allowedIn: 0 });
      const sc = scores.filter(s => s.inning === i && s.team === team).length;
      const al = scores.filter(s => s.inning === i && s.team && s.team !== team).length;
      r.games++; r.scored += sc; r.allowed += al; if (sc) r.scoredIn++; if (al) r.allowedIn++;
    }
  });
  return { rows, used, total: games.length };
}

function sitInningsHtml(inn) {
  if (!inn.used) return sitNeedRerun("inning-by-inning scoring", inn.total);
  const keys = Object.keys(inn.rows).map(Number).sort((a, b) => a - b);
  const per = k => ({ s: inn.rows[k].scored / inn.rows[k].games, a: inn.rows[k].allowed / inn.rows[k].games });
  const max = Math.max(0.5, ...keys.map(k => Math.max(per(k).s, per(k).a)));
  const W = 560, H = 190, L = 34, B = 34, T = 14, R = 8;
  const slot = (W - L - R) / keys.length;
  const y = v => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 2, max].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="sit-grid"/><text x="${L - 4}" y="${y(v) + 3}" class="sit-ax" text-anchor="end">${v.toFixed(1)}</text>`).join("");
  const bars = keys.map((k, i) => {
    const p = per(k), x0 = L + i * slot + slot * 0.14, bw = slot * 0.34;
    return `<rect x="${x0}" y="${y(p.s)}" width="${bw}" height="${Math.max(0, y(0) - y(p.s))}" class="sit-bar-s"><title>${p.s.toFixed(2)} runs scored</title></rect>
      <rect x="${x0 + bw + 2}" y="${y(p.a)}" width="${bw}" height="${Math.max(0, y(0) - y(p.a))}" class="sit-bar-a"><title>${p.a.toFixed(2)} runs allowed</title></rect>
      <text x="${x0 + bw / 2}" y="${y(p.s) - 3}" class="sit-ax sit-v" text-anchor="middle">${p.s.toFixed(1)}</text>
      <text x="${x0 + bw * 1.5 + 2}" y="${y(p.a) - 3}" class="sit-ax sit-v" text-anchor="middle">${p.a.toFixed(1)}</text>
      <text x="${L + i * slot + slot / 2}" y="${H - 18}" class="sit-ax sit-inn" text-anchor="middle">${k >= 8 ? "8+" : k}</text>
      <text x="${L + i * slot + slot / 2}" y="${H - 5}" class="sit-ax" text-anchor="middle">${sitPct(inn.rows[k].scoredIn, inn.rows[k].games)}%</text>`;
  }).join("");

  // Early vs late, per inning played.
  const sum = (ks, f) => ks.reduce((a, k) => a + inn.rows[k][f], 0);
  const avg = (ks, f) => { const g = sum(ks, "games"); return g ? sum(ks, f) / g : null; };
  const early = keys.filter(k => k <= 3), late = keys.filter(k => k >= 4 && k <= 7);
  const notes = [];
  const es = avg(early, "scored"), ls = avg(late, "scored"), ea = avg(early, "allowed"), la = avg(late, "allowed");
  if (es != null && ls != null) {
    if (es > ls * 1.35 && es - ls > 0.15) notes.push(`<b>Fast starters:</b> ${es.toFixed(2)} runs an inning in the 1st–3rd, ${ls.toFixed(2)} in the 4th–7th. Their bats cool off — get through the top of the order early.`);
    else if (ls > es * 1.35 && ls - es > 0.15) notes.push(`<b>Slow starters:</b> ${es.toFixed(2)} runs an inning in the 1st–3rd, ${ls.toFixed(2)} in the 4th–7th. They do their damage late, once they've seen the pitcher.`);
    else notes.push(`Scoring is about even early (${es.toFixed(2)} an inning, 1st–3rd) and late (${ls.toFixed(2)}, 4th–7th).`);
  }
  if (ea != null && la != null) {
    if (la > ea * 1.35 && la - ea > 0.15) notes.push(`<b>Their pitching fades:</b> they give up ${ea.toFixed(2)} runs an inning early but ${la.toFixed(2)} late. Stay patient — the runs come in the back half.`);
    else if (ea > la * 1.35 && ea - la > 0.15) notes.push(`<b>Get to them early:</b> they give up ${ea.toFixed(2)} runs an inning in the 1st–3rd and ${la.toFixed(2)} after that.`);
  }
  const big = keys.slice().sort((a, b) => per(b).s - per(a).s)[0];
  if (big) notes.push(`Biggest inning: the ${big >= 8 ? "8th and later" : sitOrd(big)} (${per(big).s.toFixed(2)} runs a game, scored in ${sitPct(inn.rows[big].scoredIn, inn.rows[big].games)}% of games).`);

  return `
    <div class="sit-sec">
      <div class="sit-h">INNING-BY-INNING SCORING</div>
      <p class="hint">Average runs per game in each inning. Bottom row = how often they scored at least once in that inning.</p>
      ${notes.length ? `<ul class="sit-notes">${notes.map(n => `<li>${n}</li>`).join("")}</ul>` : ""}
      <div class="sit-key"><span><i class="sit-k-s"></i> Runs scored</span><span><i class="sit-k-a"></i> Runs allowed</span></div>
      <svg viewBox="0 0 ${W} ${H}" class="sit-svg" role="img" aria-label="Runs scored and allowed by inning">${ticks}${bars}
        <line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="sit-base"/></svg>
      ${sitCoverage(inn.used, inn.total)}
    </div>`;
}

function sitOrd(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

/* ===================== count leverage ===================== */

function sitCounts(events) {
  const c = {};
  for (let b = 0; b <= 3; b++) for (let s = 0; s <= 2; s++) c[`${b}-${s}`] = { pa: 0, on: 0, k: 0, hits: 0, ab: 0, pitches: 0, swings: 0 };
  events.forEach(e => {
    const ps = e.pitches || [];
    if (!ps.length && !["BB", "HBP"].includes(e.code)) return;
    const seen = new Set(ps.map(p => p.countBefore).filter(k => c[k]));
    if (!seen.size) seen.add("0-0");
    const on = e.isHit || e.code === "BB" || e.code === "HBP";
    const ab = !["BB", "HBP", "SAC", "SF"].includes(e.code);
    seen.forEach(k => {
      const x = c[k];
      x.pa++; if (on) x.on++; if (e.code === "K") x.k++; if (e.isHit) x.hits++; if (ab) x.ab++;
    });
    ps.forEach(p => { const x = c[p.countBefore]; if (x) { x.pitches++; if (p.swing) x.swings++; } });
  });
  return c;
}

function sitCountsHtml(c, events) {
  const all = events.length;
  if (!all) return "";
  const teamOn = events.filter(e => e.isHit || e.code === "BB" || e.code === "HBP").length / all;
  const cellHtml = k => {
    const x = c[k];
    if (!x.pa) return `<td class="sit-cnt sit-thin"><div class="sit-cnt-k">${k}</div>—</td>`;
    const obp = x.on / x.pa, thin = x.pa < SIT_MIN;
    // Red = they're better than their normal; grey-blue = they're in trouble.
    const d = Math.max(-1, Math.min(1, (obp - teamOn) / 0.25));
    const bg = thin ? "#f4f6f8" : d >= 0 ? `rgba(179,53,44,${(d * 0.6).toFixed(2)})` : `rgba(28,39,51,${(-d * 0.45).toFixed(2)})`;
    const light = !thin && Math.abs(d) > 0.65;
    return `<td class="sit-cnt${thin ? " sit-thin" : ""}" style="background:${bg};${light ? "color:#fff;" : ""}">
      <div class="sit-cnt-k">${k}</div><div class="sit-cnt-v">${sitRate3(x.on, x.pa)}</div>
      <div class="sit-cnt-s">AVG ${sitRate3(x.hits, x.ab)} · K ${sitPct(x.k, x.pa)}%</div>
      <div class="sit-cnt-s">Swing ${x.pitches ? sitPct(x.swings, x.pitches) + "%" : "—"} · ${x.pa} PA</div></td>`;
  };
  const grid = [0, 1, 2].map(s => `<tr><th>${s} strike${s === 1 ? "" : "s"}</th>${[0, 1, 2, 3].map(b => cellHtml(`${b}-${s}`)).join("")}</tr>`).join("");

  const notes = [];
  const solid = Object.entries(c).filter(([, x]) => x.pa >= SIT_MIN);
  const worst = solid.slice().sort((a, b) => a[1].on / a[1].pa - b[1].on / b[1].pa)[0];
  const best = solid.slice().sort((a, b) => b[1].on / b[1].pa - a[1].on / a[1].pa)[0];
  if (worst) notes.push(`<b>Falls apart at ${worst[0]}:</b> they reach base ${sitRate3(worst[1].on, worst[1].pa)} once an at-bat gets there and strike out ${sitPct(worst[1].k, worst[1].pa)}% of the time. Get to it.`);
  if (best) notes.push(`<b>Dangerous at ${best[0]}:</b> they reach base ${sitRate3(best[1].on, best[1].pa)} from there. Don't fall behind.`);
  const fp = c["0-0"];
  if (fp && fp.pitches >= 10) notes.push(`They swing at ${sitPct(fp.swings, fp.pitches)}% of first pitches${sitPct(fp.swings, fp.pitches) >= 40 ? " — aggressive; start them with something off the plate." : sitPct(fp.swings, fp.pitches) <= 20 ? " — they take; steal a strike with the first pitch." : "."}`);
  const two = ["0-2", "1-2"].map(k => c[k]).filter(x => x.pa);
  const twoPa = two.reduce((a, x) => a + x.pa, 0), twoOn = two.reduce((a, x) => a + x.on, 0);
  const ahead = ["2-0", "3-0", "3-1"].map(k => c[k]).filter(x => x.pa);
  const ahPa = ahead.reduce((a, x) => a + x.pa, 0), ahOn = ahead.reduce((a, x) => a + x.on, 0);
  if (twoPa >= SIT_MIN && ahPa >= SIT_MIN) notes.push(`Pitcher ahead (0-2, 1-2): they reach ${sitRate3(twoOn, twoPa)}. Hitter ahead (2-0, 3-0, 3-1): ${sitRate3(ahOn, ahPa)}.`);

  return `
    <div class="sit-sec">
      <div class="sit-h">COUNT LEVERAGE</div>
      <p class="hint">Big number = how often they reach base once an at-bat gets to that count (OBP after the count).
        Red = better than their normal ${sitRate3(teamOn * all, all)}; dark = where they struggle. Swing = how often they swing at a pitch in that count.</p>
      ${notes.length ? `<ul class="sit-notes">${notes.map(n => `<li>${n}</li>`).join("")}</ul>` : ""}
      <div class="sit-scroll"><table class="sit-counts">
        <thead><tr><th></th><th>0 balls</th><th>1 ball</th><th>2 balls</th><th>3 balls</th></tr></thead>
        <tbody>${grid}</tbody>
      </table></div>
    </div>`;
}

/* ===================== shared bits ===================== */

function sitCoverage(used, total) {
  if (used >= total) return `<p class="sit-cov">From all ${total} game${total === 1 ? "" : "s"}.</p>`;
  return `<p class="sit-cov">From ${used} of ${total} games. The rest were imported before the app tracked this — tap <b>Re-run</b>
    under the imported games list to add them (games without their saved text need to be imported again).</p>`;
}

function sitNeedRerun(what, total) {
  return `<div class="sit-sec"><p class="hint">None of these ${total} game${total === 1 ? "" : "s"} has the ${what} data yet — they were imported
    before the app tracked it. Tap <b>Re-run</b> under the imported games list (or import the games again) and this fills in.</p></div>`;
}

const SIT_CSS = `
.sit-wrap{display:flex;flex-direction:column;gap:18px;color:#1c2733;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.sit-title{background:#000;color:#fff;border-radius:10px;padding:10px 14px;}
.sit-title .k{font-size:11px;letter-spacing:.1em;color:#d5dce2;}
.sit-title .t{font-size:22px;font-weight:900;}
.sit-sec{border:1.5px solid #1c2733;border-radius:10px;padding:10px 12px;background:#fff;}
.sit-h{font-size:12.5px;font-weight:900;letter-spacing:.08em;margin-bottom:2px;}
.sit-sec .hint{margin:2px 0 6px;font-size:12px;color:#5c6b78;}
.sit-notes{margin:4px 0 8px;padding-left:18px;font-size:13px;line-height:1.4;}
.sit-re,.sit-counts{border-collapse:separate;border-spacing:3px;width:100%;min-width:420px;}
.sit-re th,.sit-counts th{font-size:11px;text-align:left;padding:2px 6px;white-space:nowrap;}
.sit-re thead th,.sit-counts thead th{text-align:center;}
.sit-re-cell,.sit-cnt{border-radius:6px;padding:5px 6px;text-align:center;border:1px solid #e3e7ea;vertical-align:top;}
.sit-re-v{font-size:18px;font-weight:900;}
.sit-re-n,.sit-cnt-s{font-size:10.5px;opacity:.85;}
.sit-flag{display:inline-block;font-size:10px;font-weight:800;border-radius:4px;padding:0 4px;margin:2px 2px 0;background:#fff;color:#1c2733;border:1px solid #1c2733;}
.sit-flag.bunt{border-color:#e0a52c;color:#7a5410;}
.sit-thin{color:#9aa5ae;}
.sit-cnt-k{font-size:11px;font-weight:800;}
.sit-cnt-v{font-size:19px;font-weight:900;line-height:1.1;}
.sit-svg{width:100%;max-width:640px;height:auto;display:block;}
.sit-grid{stroke:#e3e7ea;}
.sit-base{stroke:#1c2733;}
.sit-ax{font-size:10px;fill:#5c6b78;}
.sit-v{fill:#1c2733;font-weight:700;}
.sit-inn{font-size:12px;font-weight:800;fill:#1c2733;}
.sit-bar-s{fill:#b3352c;}
.sit-bar-a{fill:#9aa5ae;}
.sit-key{display:flex;gap:14px;font-size:11.5px;color:#5c6b78;margin:2px 0;}
.sit-key i{display:inline-block;width:12px;height:12px;border-radius:2px;vertical-align:middle;margin-right:4px;}
.sit-k-s{background:#b3352c;}.sit-k-a{background:#9aa5ae;}
.sit-scroll{overflow-x:auto;}
.sit-cov{font-size:11px;color:#5c6b78;margin:6px 0 0;}
.sit-cmp{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;}
.sit-radar{flex:1 1 340px;max-width:460px;}
.sit-radar svg{width:100%;height:auto;display:block;}
.sit-ring{fill:none;stroke:#e3e7ea;}
.sit-spoke{stroke:#e3e7ea;}
.sit-lbl{font-size:12px;font-weight:800;fill:#1c2733;}
.sit-poly-a{fill:rgba(179,53,44,.28);stroke:#b3352c;stroke-width:2.5;}
.sit-poly-b{fill:rgba(28,39,51,.18);stroke:#1c2733;stroke-width:2.5;stroke-dasharray:6 3;}
.sit-cmp-t{flex:1 1 300px;border-collapse:collapse;font-size:13.5px;min-width:0;}
.sit-cmp-t th,.sit-cmp-t td{padding:6px 8px;border-bottom:1px solid #d8dee3;text-align:center;}
.sit-cmp-t th:first-child,.sit-cmp-t td:first-child{text-align:left;}
.sit-cmp-t thead th{background:#1c2733;color:#fff;font-size:11.5px;}
.sit-cmp-t .edge{font-weight:900;color:#b3352c;}
.sit-h2h-top{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:center;margin:6px 0 10px;}
.sit-h2h-team{font-size:18px;font-weight:900;}
.sit-h2h-team span{display:block;font-size:11px;font-weight:600;color:#5c6b78;}
.sit-h2h-team.cb{text-align:right;}
.sit-h2h-verdict{text-align:center;font-size:13px;}
.sit-h2h-verdict .big{font-size:30px;font-weight:900;line-height:1.1;}
.ca{color:#b3352c;}.cb{color:#1c2733;}
.sit-h2h-sec{margin-top:10px;}
.sit-h2h-h{display:flex;justify-content:space-between;gap:8px;font-size:11.5px;font-weight:900;letter-spacing:.07em;border-bottom:1.5px solid #1c2733;padding-bottom:3px;margin-bottom:4px;}
.sit-h2h-score{letter-spacing:0;font-weight:700;}
.sit-h2h-row{display:grid;grid-template-columns:72px 1fr 72px;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid #eef0f2;}
.sit-h2h-v{font-size:14px;font-variant-numeric:tabular-nums;}
.sit-h2h-v.b{text-align:right;}
.w-a .sit-h2h-v.a{font-weight:900;color:#b3352c;}
.w-b .sit-h2h-v.b{font-weight:900;color:#1c2733;}
.sit-h2h-row:not(.w-a) .sit-h2h-v.a,.sit-h2h-row:not(.w-b) .sit-h2h-v.b{color:#5c6b78;}
.sit-h2h-l{font-size:12.5px;font-weight:700;text-align:center;}
.sit-h2h-sub{font-size:10.5px;font-weight:500;color:#5c6b78;}
.sit-h2h-bar{display:flex;height:9px;border-radius:5px;overflow:hidden;margin-top:3px;background:#eef0f2;}
.sit-h2h-bar .ba{background:#b3352c;}.sit-h2h-bar .bb{background:#1c2733;}
.w-b .sit-h2h-bar .ba,.w-a .sit-h2h-bar .bb{opacity:.35;}
.sit-h2h-row:not(.w-a):not(.w-b) .sit-h2h-bar span{opacity:.35;}
.sit-h2h-bar.neutral span{background:#9aa5ae !important;opacity:.5;}
@media (max-width:520px){.sit-h2h-row{grid-template-columns:58px 1fr 58px;gap:5px;}.sit-h2h-v{font-size:12.5px;}.sit-h2h-team{font-size:15px;}.sit-h2h-verdict .big{font-size:24px;}}
.sit-swatch{display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:5px;vertical-align:middle;}
`;

/* ===================== the Game Situations tab ===================== */

function sitRenderSituations(holder, opp, team) {
  if (!team) { holder.innerHTML = `<p class="hint">Select a specific team from the Team filter above to see its game situations.</p>`; return; }
  const games = sitTeamGames(opp.gameLogs, team);
  if (!games.length) { holder.innerHTML = `<p class="hint">No hitting data recorded yet for ${sitEsc(team)}.</p>`; return; }
  const events = games.flatMap(x => x.events);
  holder.innerHTML = `<style>${SIT_CSS}</style>
    <div class="sit-wrap">
      <div class="sit-title"><div class="k">GAME SITUATIONS · ${games.length} GAME${games.length === 1 ? "" : "S"}</div><div class="t">${sitEsc(team)}</div></div>
      ${sitRunExpectancyHtml(sitRunExpectancy(games, team))}
      ${sitInningsHtml(sitInnings(games, team))}
      ${sitCountsHtml(sitCounts(events), events)}
    </div>`;
}

/* ===================== the Compare Teams tab ===================== */

// Every team in every record this account can see: [{ key: "oppId::Team", team, label, games }].
function sitAllTeams() {
  if (typeof state === "undefined" || !state || !state.opponents) return [];
  const out = [];
  Object.values(state.opponents).forEach(opp => {
    const counts = {};
    (opp.gameLogs || []).forEach(g => new Set((g.events || []).map(e => e.team).filter(t => t && t !== "Unknown")).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
    Object.keys(counts).forEach(team => out.push({
      key: `${opp.id}::${team}`, team, games: counts[team],
      label: `${team}${opp.name && opp.name.trim().toLowerCase() !== team.trim().toLowerCase() ? ` — ${opp.name}` : ""} (${counts[team]} g)`,
    }));
  });
  return out.sort((a, b) => a.team.localeCompare(b.team) || b.games - a.games);
}

function sitProfile(key) {
  const cut = key.indexOf("::");
  const opp = cut > 0 && state.opponents[key.slice(0, cut)];
  const team = key.slice(cut + 2);
  if (!opp) return null;
  const games = sitTeamGames(opp.gameLogs, team);
  const ev = games.flatMap(x => x.events);
  const steals = (opp.gameLogs || []).flatMap(g => (g.steals || []).filter(s => s.team === team && games.some(x => x.g === g)));
  const pa = ev.length;
  let swings = 0, contact = 0;
  ev.forEach(e => (e.pitches || []).forEach(p => { if (p.swing) { swings++; if (p.type !== "strike_swinging") contact++; } }));
  const on = ev.filter(e => e.isHit || e.code === "BB" || e.code === "HBP").length;
  const obpDen = ev.filter(e => e.code !== "SAC").length;
  return {
    team, games: games.length, pa,
    contact: swings ? contact / swings * 100 : null,
    walk: pa ? ev.filter(e => e.code === "BB" || e.code === "HBP").length / pa * 100 : null,
    k: pa ? ev.filter(e => e.code === "K").length / pa * 100 : null,
    power: pa ? ev.filter(e => e.isXbh).length / pa * 100 : null,
    speed: games.length ? steals.length / games.length : null,
    sbPct: steals.length ? steals.filter(s => s.type === "SB").length / steals.length * 100 : null,
    obp: obpDen ? on / obpDen : null,
  };
}

// Each axis: the number, how it's shown, and the range that maps to the middle..edge of the radar.
const SIT_AXES = [
  { key: "contact", label: "Contact", fmt: v => Math.round(v) + "%", lo: 60, hi: 92, note: "of swings touch the ball" },
  { key: "obp", label: "On base", fmt: v => v.toFixed(3).replace(/^0/, ""), lo: 0.25, hi: 0.48, note: "OBP" },
  { key: "walk", label: "Walks", fmt: v => Math.round(v) + "%", lo: 4, hi: 18, note: "of PAs are BB/HBP" },
  { key: "power", label: "Power", fmt: v => v.toFixed(1) + "%", lo: 1, hi: 11, note: "of PAs go for extra bases" },
  { key: "speed", label: "Speed", fmt: v => v.toFixed(1), lo: 0, hi: 4, note: "steal tries a game" },
  { key: "k", label: "Avoid K", fmt: v => Math.round(v) + "% K", lo: 30, hi: 8, note: "strikeout rate (lower is better)" },
];

function sitAxisScore(ax, v) {
  if (v == null) return 0;
  return Math.max(0.06, Math.min(1, (v - ax.lo) / (ax.hi - ax.lo)));
}

function sitRadarSvg(a, b) {
  const S = 360, cx = S / 2, cy = S / 2 + 6, R = 120, n = SIT_AXES.length;
  const pt = (i, r) => { const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]; };
  const rings = [0.25, 0.5, 0.75, 1].map(f => `<polygon class="sit-ring" points="${SIT_AXES.map((_, i) => pt(i, R * f).join(",")).join(" ")}"/>`).join("");
  const spokes = SIT_AXES.map((_, i) => { const [x, y] = pt(i, R); return `<line class="sit-spoke" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/>`; }).join("");
  const labels = SIT_AXES.map((ax, i) => {
    const [x, y] = pt(i, R + 22);
    return `<text class="sit-lbl" x="${x}" y="${y + 4}" text-anchor="${Math.abs(x - cx) < 10 ? "middle" : x > cx ? "start" : "end"}">${ax.label}</text>`;
  }).join("");
  const poly = (p, cls) => p ? `<polygon class="${cls}" points="${SIT_AXES.map((ax, i) => pt(i, R * sitAxisScore(ax, p[ax.key])).join(",")).join(" ")}"/>` : "";
  return `<svg viewBox="0 0 ${S} ${S + 10}" role="img" aria-label="Team comparison radar">${rings}${spokes}${poly(b, "sit-poly-b")}${poly(a, "sit-poly-a")}${labels}</svg>`;
}

function sitCompareHtml(a, b) {
  const better = (ax, x, y) => {
    if (x == null || y == null) return "";
    const lowerBetter = ax.hi < ax.lo;
    return (lowerBetter ? x < y : x > y) ? "edge" : "";
  };
  const rows = SIT_AXES.map(ax => {
    const va = a[ax.key], vb = b ? b[ax.key] : null;
    return `<tr><td><b>${ax.label}</b><div class="sit-cnt-s">${ax.note}</div></td>
      <td class="${better(ax, va, vb)}">${va == null ? "—" : ax.fmt(va)}</td>
      ${b ? `<td class="${better(ax, vb, va)}">${vb == null ? "—" : ax.fmt(vb)}</td>` : ""}</tr>`;
  }).join("");
  return `
    <div class="sit-wrap">
      <div class="sit-title"><div class="k">TEAM COMPARISON · OFFENSE</div>
        <div class="t">${sitEsc(a.team)}${b ? ` <span style="font-weight:400;color:#d5dce2;">vs</span> ${sitEsc(b.team)}` : ""}</div></div>
      <div class="sit-sec">
        <div class="sit-cmp">
          <div class="sit-radar">${sitRadarSvg(a, b)}
            <div class="sit-key"><span><i class="sit-swatch" style="background:#b3352c"></i>${sitEsc(a.team)} (${a.games} g)</span>
              ${b ? `<span><i class="sit-swatch" style="background:#1c2733"></i>${sitEsc(b.team)} (${b.games} g)</span>` : ""}</div>
          </div>
          <table class="sit-cmp-t">
            <thead><tr><th></th><th>${sitEsc(a.team)}</th>${b ? `<th>${sitEsc(b.team)}</th>` : ""}</tr></thead>
            <tbody>${rows}
              <tr><td><b>Steal success</b></td><td>${a.sbPct == null ? "—" : Math.round(a.sbPct) + "%"}</td>${b ? `<td>${b.sbPct == null ? "—" : Math.round(b.sbPct) + "%"}</td>` : ""}</tr>
              <tr><td><b>Plate appearances</b></td><td>${a.pa}</td>${b ? `<td>${b.pa}</td>` : ""}</tr>
            </tbody>
          </table>
        </div>
        <p class="sit-cov">Farther out = better at it (for strikeouts, farther out = fewer). Red text marks who has the edge.
          Each axis runs from a weak high-school number at the middle to a strong one at the edge.</p>
      </div>
    </div>`;
}


/* ===================== head-to-head scorecard ===================== */

// Batting line for a list of plate appearances (theirs as hitters, or everyone a pitcher faced).
function sitBatLine(ev) {
  const pa = ev.length;
  const bb = ev.filter(e => e.code === "BB").length, hbp = ev.filter(e => e.code === "HBP").length;
  const sf = ev.filter(e => e.code === "SF").length, sac = ev.filter(e => e.code === "SAC").length;
  const ab = ev.filter(e => !["BB", "HBP", "SF", "SAC", "CI"].includes(e.code)).length;
  const h = ev.filter(e => e.isHit).length, k = ev.filter(e => e.code === "K").length;
  const tb = ev.reduce((a, e) => a + ({ "1B": 1, "2B": 2, "3B": 3, HR: 4 }[e.code] || 0), 0);
  const hr = ev.filter(e => e.code === "HR").length;
  const bip = ev.filter(e => e.isBip && e.code !== "SAC").length;
  const ld = ev.filter(e => e.isBip && (e.code === "LO" || /line drive|\blines\b/i.test(e.raw || ""))).length;
  let pitches = 0, swings = 0, whiffs = 0, strikes = 0, fp = 0, fpStrike = 0, fpSwing = 0, twoK = 0;
  ev.forEach(e => {
    const ps = e.pitches || [];
    pitches += ps.length;
    ps.forEach((p, i) => {
      if (p.swing) { swings++; if (p.type === "strike_swinging") whiffs++; }
      if (p.type !== "ball") strikes++;
      if (i === 0) { fp++; if (p.type !== "ball") fpStrike++; if (p.swing) fpSwing++; }
    });
    let after = 0, saw = false;
    ps.forEach(p => { if (saw) after++; if (/-2$/.test(p.countBefore || "")) saw = true; });
    if (saw && after >= 3) twoK++;
  });
  const obpDen = ab + bb + hbp + sf;
  return {
    pa, ab, h, k, bb, hbp, hr, tb,
    avg: ab ? h / ab : null, obp: obpDen ? (h + bb + hbp) / obpDen : null, slg: ab ? tb / ab : null,
    kPct: pa ? k / pa * 100 : null, bbPct: pa ? (bb + hbp) / pa * 100 : null,
    xbhPct: pa ? ev.filter(e => e.isXbh).length / pa * 100 : null,
    babip: (ab - k - hr + sf) > 0 ? (h - hr) / (ab - k - hr + sf) : null,
    ldPct: bip ? ld / bip * 100 : null,
    contact: swings ? (swings - whiffs) / swings * 100 : null, whiff: swings ? whiffs / swings * 100 : null,
    ppa: pa ? pitches / pa : null, strikePct: pitches ? strikes / pitches * 100 : null,
    fpsPct: fp ? fpStrike / fp * 100 : null, fpSwing: fp ? fpSwing / fp * 100 : null,
    battle: pa ? twoK / pa * 100 : null, sac, pitches,
  };
}

// Every stat we can work out from the imports, for one team. Hitting = their at-bats; pitching =
// at-bats against their pitchers; defense = errors made in the field; scoring = runs both ways.
function sitH2HStats(key) {
  const cut = key.indexOf("::");
  const opp = cut > 0 && state.opponents[key.slice(0, cut)];
  const team = key.slice(cut + 2);
  if (!opp) return null;
  const logs = (opp.gameLogs || []).filter(g => (g.events || []).some(e => e.team === team));
  const bat = logs.flatMap(g => g.events.filter(e => e.team === team));
  const pit = logs.flatMap(g => g.events.filter(e => e.pitcherTeam === team));
  const steals = logs.flatMap(g => (g.steals || []).filter(s => s.team === team));
  const errs = logs.flatMap(g => (g.fieldingErrors || []).filter(f => f.team === team));
  const outs = logs.flatMap(g => (g.outsLog || []).filter(o => o.team === team)).reduce((a, o) => a + (o.outs || 0), 0);
  const G = logs.length;

  const B = sitBatLine(bat), P = sitBatLine(pit);
  if (B.obp != null && B.slg != null) B.ops = B.obp + B.slg;
  if (P.obp != null && P.slg != null) P.ops = P.obp + P.slg;

  // Runs for and against, game by game, for runs a game and the win-loss record.
  let rf = 0, ra = 0, w = 0, l = 0, scoredGames = 0;
  logs.forEach(g => {
    const sc = g.scores || [];
    if (!sc.length && !g.events.length) return;
    const f = sc.filter(x => x.team === team).length, a = sc.filter(x => x.team && x.team !== team && x.team !== "Unknown").length;
    rf += f; ra += a; scoredGames++;
    if (f > a) w++; else if (a > f) l++;
  });
  const ip = outs / 3;
  return {
    team, games: G, bat: B, pit: P,
    rpg: scoredGames ? rf / scoredGames : null, rapg: scoredGames ? ra / scoredGames : null,
    diff: scoredGames ? (rf - ra) / scoredGames : null, winPct: (w + l) ? w / (w + l) * 100 : null, w, l,
    sbg: G ? steals.length / G : null,
    sbPct: steals.length ? steals.filter(x => x.type === "SB").length / steals.length * 100 : null,
    sacg: G ? B.sac / G : null,
    era7: ip >= 3 ? ra / ip * 7 : null,
    whip: ip >= 3 ? (P.h + P.bb + P.hbp) / ip : null,
    k7: ip >= 3 ? P.k / ip * 7 : null, bb7: ip >= 3 ? (P.bb + P.hbp) / ip * 7 : null,
    errg: G ? errs.length / G : null,
  };
}

const sitF3 = v => v.toFixed(3).replace(/^0/, "").replace(/^-0/, "-");
const sitFp0 = v => Math.round(v) + "%";
const sitF1 = v => v.toFixed(1);
const sitF2 = v => v.toFixed(2);
// [label, how to read it, value getter, format, higher is better?]
const SIT_H2H = [
  ["Scoring", [
    ["Win %", "games won (of games with a result)", s => s.winPct, (v, s) => `${sitFp0(v)} <span class="sit-h2h-sub">${s.w}-${s.l}</span>`, true],
    ["Runs per game", "", s => s.rpg, sitF2, true],
    ["Runs allowed per game", "", s => s.rapg, sitF2, false],
    ["Run differential", "per game", s => s.diff, v => (v > 0 ? "+" : "") + sitF2(v), true],
  ]],
  ["Hitting", [
    ["AVG", "batting average", s => s.bat.avg, sitF3, true],
    ["OBP", "on-base percentage", s => s.bat.obp, sitF3, true],
    ["SLG", "slugging", s => s.bat.slg, sitF3, true],
    ["OPS", "OBP + SLG", s => s.bat.ops, sitF3, true],
    ["Extra-base hits", "% of plate appearances", s => s.bat.xbhPct, v => sitF1(v) + "%", true],
    ["Line drives", "% of balls in play", s => s.bat.ldPct, sitFp0, true],
    ["BABIP", "average on balls in play", s => s.bat.babip, sitF3, true],
  ]],
  ["Plate discipline", [
    ["Strikeout %", "", s => s.bat.kPct, sitFp0, false],
    ["Walk + HBP %", "", s => s.bat.bbPct, sitFp0, true],
    ["Contact %", "swings that touch the ball", s => s.bat.contact, sitFp0, true],
    ["Pitches per PA", "", s => s.bat.ppa, sitF2, true],
    ["2-strike battles", "% of PAs with 3+ pitches at 2 strikes", s => s.bat.battle, sitFp0, true],
  ]],
  ["Baserunning", [
    ["Steal tries per game", "", s => s.sbg, sitF1, true],
    ["Steal success", "", s => s.sbPct, sitFp0, true],
    ["Sac bunts per game", "a style, not scored", s => s.sacg, sitF2, null],
  ]],
  ["Pitching", [
    ["Runs allowed per 7 inn", "all runs, earned or not", s => s.era7, sitF2, false],
    ["WHIP", "walks + hits per inning", s => s.whip, sitF2, false],
    ["Strikeouts per 7 inn", "", s => s.k7, sitF1, true],
    ["Walks per 7 inn", "BB + HBP", s => s.bb7, sitF1, false],
    ["Opponent AVG", "", s => s.pit.avg, sitF3, false],
    ["Opponent OPS", "", s => s.pit.ops, sitF3, false],
    ["Strike %", "of all pitches", s => s.pit.strikePct, sitFp0, true],
    ["First-pitch strikes", "", s => s.pit.fpsPct, sitFp0, true],
    ["Opponent whiff %", "swings and misses", s => s.pit.whiff, sitFp0, true],
  ]],
  ["Defense", [
    ["Errors per game", "", s => s.errg, sitF2, false],
  ]],
];

function sitH2HHtml(A, B) {
  const tally = {};
  let aw = 0, bw = 0;
  const sections = SIT_H2H.map(([sec, rows]) => {
    let sa = 0, sb = 0;
    const body = rows.map(([label, note, get, fmt, higher]) => {
      const va = get(A), vb = get(B);
      if (va == null && vb == null) return "";
      let win = "";
      if (va != null && vb != null && higher !== null) {
        const gap = Math.abs(va - vb), base = Math.max(Math.abs(va), Math.abs(vb), 1e-9);
        if (gap / base >= 0.03) win = (higher ? va > vb : va < vb) ? "a" : "b";
      }
      if (win === "a") sa++; if (win === "b") sb++;
      // The bar: each team's share of the edge. For "lower is better" the other team's number counts for them.
      let share = 50;
      if (va != null && vb != null && higher !== null) {
        const lo = Math.min(va, vb, 0);
        const x = va - lo, y = vb - lo;
        const pa = x + y > 0 ? x / (x + y) : 0.5;
        share = Math.round((higher ? pa : 1 - pa) * 100);
        share = Math.max(8, Math.min(92, share));
      }
      return `<div class="sit-h2h-row${win ? " w-" + win : ""}">
        <div class="sit-h2h-v a">${va == null ? "—" : fmt(va, A)}</div>
        <div class="sit-h2h-mid">
          <div class="sit-h2h-l">${label}${note ? ` <span class="sit-h2h-sub">${note}</span>` : ""}</div>
          <div class="sit-h2h-bar${higher === null ? " neutral" : ""}"><span class="ba" style="width:${share}%"></span><span class="bb" style="width:${100 - share}%"></span></div>
        </div>
        <div class="sit-h2h-v b">${vb == null ? "—" : fmt(vb, B)}</div>
      </div>`;
    }).join("");
    aw += sa; bw += sb;
    tally[sec] = [sa, sb];
    if (!body) return "";
    const lead = sa > sb ? A.team : sb > sa ? B.team : "Even";
    return `<div class="sit-h2h-sec"><div class="sit-h2h-h"><span>${sec.toUpperCase()}</span>
      <span class="sit-h2h-score"><b class="ca">${sa}</b> – <b class="cb">${sb}</b> · ${sitEsc(lead)}</span></div>${body}</div>`;
  }).join("");
  const verdict = aw > bw ? `${sitEsc(A.team)} has the edge in ${aw} of ${aw + bw} stats with a clear gap`
    : bw > aw ? `${sitEsc(B.team)} has the edge in ${bw} of ${aw + bw} stats with a clear gap` : `Dead even — ${aw} stats each`;
  const secLine = Object.entries(tally).filter(([, [x, y]]) => x + y).map(([k, [x, y]]) => `${k} ${x}–${y}`).join(" · ");
  return `
    <div class="sit-sec sit-h2h">
      <div class="sit-h">HEAD-TO-HEAD · EVERY STAT</div>
      <div class="sit-h2h-top">
        <div class="sit-h2h-team ca">${sitEsc(A.team)}<span>${A.games} games</span></div>
        <div class="sit-h2h-verdict"><div class="big"><b class="ca">${aw}</b> – <b class="cb">${bw}</b></div><div>${verdict}</div><div class="sit-h2h-sub">${secLine}</div></div>
        <div class="sit-h2h-team cb">${sitEsc(B.team)}<span>${B.games} games</span></div>
      </div>
      ${sections}
      <p class="sit-cov">The longer bar has the edge; for stats where lower is better (strikeouts, runs allowed, WHIP, errors) the bar already
        accounts for it. A stat only counts as a win when the gap is at least 3%. Each team's numbers come from the games imported for it,
        so a team that played a tougher schedule can look worse than it is.</p>
    </div>`;
}

let sitCmp = { a: "", b: "" };

function sitRenderCompare() {
  const holder = document.getElementById("gcCompareHolder");
  const pa = document.getElementById("sitCmpA"), pb = document.getElementById("sitCmpB");
  if (!holder || !pa || !pb) return;
  const teams = sitAllTeams();
  if (!teams.length) { holder.innerHTML = `<p class="hint">Import some games first.</p>`; pa.innerHTML = pb.innerHTML = ""; return; }
  const keys = teams.map(t => t.key);
  if (!keys.includes(sitCmp.a)) {
    // Default: the team picked in the Team filter, in this record; else ours.
    const cur = typeof currentOpponent === "function" && currentOpponent();
    const tf = document.getElementById("gcTeamFilter");
    const pick = cur && tf && tf.value ? `${cur.id}::${tf.value}` : "";
    sitCmp.a = keys.includes(pick) ? pick : ((teams.find(t => /duncan/i.test(t.team)) || teams[0]).key);
  }
  if (sitCmp.b !== "none" && (!keys.includes(sitCmp.b) || sitCmp.b === sitCmp.a)) {
    // Default: us against them — Duncan when the first team isn't us, otherwise their most-played opponent.
    const aIsUs = /duncan/i.test((teams.find(t => t.key === sitCmp.a) || {}).team || "");
    const pool = teams.filter(t => t.key !== sitCmp.a && (aIsUs ? !/duncan/i.test(t.team) : /duncan/i.test(t.team)));
    const other = pool.sort((x, y) => y.games - x.games)[0] || teams.find(t => t.key !== sitCmp.a);
    sitCmp.b = other ? other.key : "";
  }
  const opts = sel => teams.map(t => `<option value="${sitEsc(t.key)}"${t.key === sel ? " selected" : ""}>${sitEsc(t.label)}</option>`).join("");
  pa.innerHTML = opts(sitCmp.a);
  pb.innerHTML = `<option value="none">— just one team —</option>` + opts(sitCmp.b);
  const A = sitProfile(sitCmp.a), B = sitCmp.b && sitCmp.b !== "none" ? sitProfile(sitCmp.b) : null;
  const HA = sitH2HStats(sitCmp.a), HB = B ? sitH2HStats(sitCmp.b) : null;
  holder.innerHTML = A ? `<style>${SIT_CSS}</style>${sitCompareHtml(A, B)}${HA && HB ? `<div class="sit-wrap" style="margin-top:18px;">${sitH2HHtml(HA, HB)}</div>` : ""}` : "";
}

(function sitWire() {
  const pa = document.getElementById("sitCmpA"), pb = document.getElementById("sitCmpB");
  if (pa) pa.addEventListener("change", () => { sitCmp.a = pa.value; sitRenderCompare(); });
  if (pb) pb.addEventListener("change", () => { sitCmp.b = pb.value; sitRenderCompare(); });
})();
