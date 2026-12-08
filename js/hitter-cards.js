/* hitter-cards.js — one-page season report cards for OUR hitters, built from either the games
 * imported from GameChanger (pick the team) or the QAB tab's charted games.
 *
 * Each card shows the hitter's season QAB%, contact % and chase %, next to the team's numbers, a
 * game-by-game trend for all three, how the quality at-bats came, a short "doing well / work on",
 * every game's at-bats, and blank lines for a coach's note. Made to print and hand to the player.
 *
 *   QAB %      quality at-bats / at-bats (same rules as the QAB tab)
 *   Contact %  swings that touched the ball (fouls + balls in play) / all swings
 *   Chase %    swings at pitches out of the zone / pitches out of the zone (balls taken + chases).
 *              Only games charted since chases could be marked on the at-bat review count.
 *              GameChanger logs don't say where a pitch was, so a GameChanger card takes chase %
 *              from the same hitter's QAB-charted games, or shows strikeout % when there are none.
 *
 * GameChanger plate appearances are turned into QAB-tab at-bats and scored with the QAB tab's
 * rules. "Hard hit" there = a line drive, line out, "hard" ground ball or an extra-base hit.
 *
 * Every global here starts with hc so it can't collide with the other script files.
 */

let hcUi = { year: "", name: "", source: "", teamKey: "" };   // season, open card ("" = the list), "gc" | "qab", GameChanger team

/* ---------- GameChanger imports -> QAB-tab at-bats ---------- */

const HC_GC_PITCH = { ball: "B", strike_looking: "CS", strike_swinging: "SS", foul: "F", in_play: "IP" };

function hcGcAb(e, i) {
  const pitches = (e.pitches || []).filter(p => HC_GC_PITCH[p.type]).map(p => {
    const m = /^(\d)-(\d)$/.exec(p.countBefore || "");
    return { c: HC_GC_PITCH[p.type], b: m ? +m[1] : 0, s: m ? +m[2] : 0 };
  });
  const raw = String(e.raw || "").toLowerCase();
  let end = "IP";
  if (e.code === "K") end = pitches.length && pitches[pitches.length - 1].c === "CS" ? "KL" : "K";
  else if (e.code === "BB") end = "BB";
  else if (e.code === "HBP") end = "HBP";
  const inPlay = end === "IP";
  const hard = inPlay && (e.isXbh || e.code === "LO" || /line drive|\bhard\b/.test(raw));
  // The play text lists what each runner did ("…, L Chambless scores."). Imported games don't
  // store RBIs, so a run counts as driven in when it scored on the play and not on an error.
  const clauses = raw.split(/,\s*/).slice(1);
  const drove = (e.rbi || 0) > 0 || (e.code !== "E" && !e.isGIDP &&
    clauses.some(c => /\bscores\b/.test(c) && !/error|wild pitch|passed ball/.test(c)));
  // "Moved a runner": a plain out that still sent someone ahead.
  const moved = ["FB", "GB", "PU", "LO", "SF", "SAC"].includes(e.code) && !e.isGIDP &&
    clauses.some(c => /advances to|\bscores\b/.test(c) && !/error/.test(c));
  return {
    id: "gc" + i, spot: 0, name: e.batter, inning: 1, pitches, end,
    contact: inPlay ? (hard ? "HH" : "WK") : null,
    result: inPlay ? (e.isHit ? "H" : e.code === "E" || e.code === "FC" ? "E" : "O") : null,
    help: { mr: moved, rbi: drove, sac: e.code === "SAC" || e.code === "SF" },
    override: null,
  };
}

// Every imported game the team batted in, as QAB-tab games: [{ id, date, opponent, abs, chaseOn: false }].
function hcGcGames(teamKey) {
  if (!teamKey || typeof state === "undefined" || !state || !state.opponents) return [];
  const cut = teamKey.indexOf("::");
  const opp = cut > 0 ? state.opponents[teamKey.slice(0, cut)] : null;
  const team = teamKey.slice(cut + 2);
  if (!opp) return [];
  return (opp.gameLogs || []).map(g => {
    const evs = (g.events || []).filter(e => e.team === team && e.batter);
    if (!evs.length) return null;
    const other = g.homeTeamName === team ? g.visitorTeamName : g.visitorTeamName === team ? g.homeTeamName
      : ((g.events || []).find(e => e.team && e.team !== team && e.team !== "Unknown") || {}).team;
    return {
      id: g.id, date: g.gameDate || (g.processedAt ? String(g.processedAt).slice(0, 10) : ""),
      opponent: typeof glogSchoolName === "function" && other ? glogSchoolName(other).replace(/\s*\([^)]*\)\s*$/, "") : (other || ""),
      chaseOn: false, abs: evs.map(hcGcAb),
    };
  }).filter(Boolean);
}

// Teams from the imports, most likely ours (a name with "Duncan") first, then most games.
function hcGcTeams() {
  if (typeof qabTeamOptions !== "function") return [];
  return qabTeamOptions().slice().sort((a, b) =>
    (/duncan/i.test(b.team) - /duncan/i.test(a.team)) || b.games - a.games || a.label.localeCompare(b.label));
}

function hcBlank() {
  return { abs: 0, quality: 0, swings: 0, contact: 0, whiffs: 0, bip: 0, hard: 0, k: 0, bb: 0, pitches: 0, chases: 0, ooz: 0, twoK: 0 };
}

function hcAdd(t, ab, chaseOn) {
  t.abs++;
  if (qabIsQuality(ab)) t.quality++;
  if (qabReasons(ab).includes("2K")) t.twoK++;
  if (ab.end === "K" || ab.end === "KL") t.k++;
  if (ab.end === "BB" || ab.end === "HBP") t.bb++;
  if (ab.end === "IP") { t.bip++; if (ab.contact === "HH") t.hard++; }
  (ab.pitches || []).forEach(p => {
    t.pitches++;
    if (QAB_SWINGS.has(p.c)) { t.swings++; if (p.c === "SS") t.whiffs++; else t.contact++; }
    if (chaseOn) {
      if (p.c === "B") t.ooz++;
      if (p.z && QAB_SWINGS.has(p.c)) { t.chases++; t.ooz++; }
    }
  });
  return t;
}

function hcRates(t) {
  return {
    qab: qabPct(t.quality, t.abs),
    contact: qabPct(t.contact, t.swings),
    chase: qabPct(t.chases, t.ooz),
    hard: qabPct(t.hard, t.bip),
    ppa: t.abs ? (t.pitches / t.abs).toFixed(1) : null,
  };
}

function hcYear(g) { return /^\d{4}/.test(g.date || "") ? g.date.slice(0, 4) : "—"; }

// Season numbers for every hitter: { team, hitters: { key: { name, total, games: [{ game, t }] } } }.
function hcSeason(games, year) {
  const list = games.filter(g => (g.abs || []).length && hcYear(g) === year)
    .slice().sort((a, b) => (a.date || "").localeCompare(b.date || "") || String(a.id).localeCompare(String(b.id)));
  const team = hcBlank();
  const hitters = {};
  list.forEach(g => {
    const per = {};
    g.abs.forEach(ab => {
      const k = qabNameKey(ab.name);
      if (!k || /^spot \d+$/.test(k)) return;
      if (!hitters[k]) hitters[k] = { key: k, name: ab.name.trim(), total: hcBlank(), games: [] };
      if (!per[k]) { per[k] = { game: g, t: hcBlank(), abs: [] }; hitters[k].games.push(per[k]); }
      hcAdd(per[k].t, ab, g.chaseOn);
      per[k].abs.push(ab);
      hcAdd(hitters[k].total, ab, g.chaseOn);
      hcAdd(team, ab, g.chaseOn);
    });
  });
  return { team, hitters, games: list };
}

function hcShortDate(iso) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${+m[1]}/${+m[2]}` : "";
}

/* ---------- the trend chart: a dot per game, a line for the season so far ---------- */

// pick(t) -> [made, out of]; higherIsBetter decides nothing visual, only the label.
function hcTrendSvg(games, pick, teamPct) {
  const pts = [];
  let made = 0, of = 0;
  games.forEach((g, i) => {
    const [a, b] = pick(g.t);
    made += a; of += b;
    pts.push({ i, game: b ? Math.round((a / b) * 100) : null, season: of ? Math.round((made / of) * 100) : null, date: hcShortDate(g.game.date) });
  });
  const W = 320, H = 116, L = 26, R = 14, T = 8, B = 20;
  const n = pts.length;
  const x = i => n <= 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1);
  const y = v => T + (H - T - B) * (1 - v / 100);
  const grid = [0, 50, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="hc-grid"/><text x="${L - 4}" y="${y(v) + 3}" class="hc-ax" text-anchor="end">${v}</text>`).join("");
  const team = teamPct == null ? "" : `<line x1="${L}" x2="${W - R}" y1="${y(teamPct)}" y2="${y(teamPct)}" class="hc-team"/>`;
  const line = pts.filter(p => p.season != null).map(p => `${x(p.i).toFixed(1)},${y(p.season).toFixed(1)}`).join(" ");
  const dots = pts.filter(p => p.game != null).map(p => `<circle cx="${x(p.i).toFixed(1)}" cy="${y(p.game).toFixed(1)}" r="3.2" class="hc-dot"><title>${p.date}: ${p.game}%</title></circle>`).join("");
  const step = Math.max(1, Math.ceil(n / 8));
  const labels = pts.filter(p => p.i % step === 0 || p.i === n - 1).map(p => `<text x="${x(p.i).toFixed(1)}" y="${H - 5}" class="hc-ax" text-anchor="middle">${p.date}</text>`).join("");
  const last = pts.filter(p => p.season != null).pop();
  const end = last ? `<circle cx="${x(last.i).toFixed(1)}" cy="${y(last.season).toFixed(1)}" r="4" class="hc-end"/>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" class="hc-svg" role="img" aria-label="Trend by game">${grid}${team}
    ${line ? `<polyline points="${line}" class="hc-line"/>` : ""}${dots}${end}${labels}</svg>`;
}

/* ---------- doing well / work on ---------- */

function hcNotes(h, team, chaseSeason) {
  const r = hcRates(h.total), tr = hcRates(team);
  if (chaseSeason) {
    const c = chaseSeason.hitters[h.key];
    r.chase = c ? hcRates(c.total).chase : null;
    h = Object.assign({}, h, { total: Object.assign({}, h.total, { ooz: c ? c.total.ooz : 0 }) });
  }
  const good = [], work = [];
  if (r.qab != null && h.total.abs >= 5) {
    if (r.qab >= 50 || (tr.qab != null && r.qab >= tr.qab + 10)) good.push(`Quality at-bats in ${r.qab}% of trips (team ${tr.qab}%).`);
    else if (r.qab < 35) work.push(`Quality at-bats in ${r.qab}% of trips — goal is half. Battle with 2 strikes and look for a pitch to drive.`);
  }
  if (r.contact != null && h.total.swings >= 8) {
    if (r.contact >= 85) good.push(`Hard to strike out — touches the ball on ${r.contact}% of swings.`);
    else if (r.contact < 70) work.push(`Misses on ${100 - r.contact}% of swings. Shorten up and see the ball deep.`);
  }
  if (r.chase != null && h.total.ooz >= 8) {
    if (r.chase <= 18) good.push(`Good eye — chases only ${r.chase}% of pitches out of the zone.`);
    else if (r.chase >= 30) work.push(`Chases ${r.chase}% of pitches out of the zone. Make the pitcher throw a strike.`);
  }
  if (r.hard != null && h.total.bip >= 5 && r.hard >= 40) good.push(`Squares it up — ${r.hard}% of balls in play were hard hit.`);
  if (h.total.twoK >= 3) good.push(`Battles with 2 strikes (${h.total.twoK} at-bats of 3+ two-strike pitches).`);
  if (h.total.abs >= 8 && h.total.k / h.total.abs >= 0.3) work.push(`Strikes out in ${qabPct(h.total.k, h.total.abs)}% of at-bats. Protect the plate with 2 strikes.`);
  if (!good.length) good.push(h.total.abs < 5 ? "Not many at-bats charted yet — more games will fill this in." : "Keep competing every at-bat.");
  if (!work.length) work.push("Keep doing what you're doing — stay on time and attack strikes.");
  return { good: good.slice(0, 3), work: work.slice(0, 2) };
}

/* ---------- the card ---------- */

function hcTile(label, v, teamV, sub, lowerIsBetter) {
  let tone = "";
  if (v != null && teamV != null) tone = (lowerIsBetter ? v <= teamV : v >= teamV) ? " up" : " down";
  return `<div class="hc-tile${tone}"><div class="hc-tile-l">${label}</div>
    <div class="hc-tile-v">${v == null ? "—" : v + "%"}</div>
    <div class="hc-tile-s">Team ${teamV == null ? "—" : teamV + "%"}${sub ? ` · ${sub}` : ""}</div></div>`;
}

// The third number: chase % when we have it (QAB charts), otherwise strikeout %.
function hcThird(h, season) {
  const src = season.chase ? season.chase.hitters[h.key] : h;
  if (src && src.total.ooz) {
    const team = season.chase ? season.chase.team : season.team;
    const games = src.games.filter(g => g.game.chaseOn);
    return {
      chase: true, label: "CHASE", v: qabPct(src.total.chases, src.total.ooz), team: qabPct(team.chases, team.ooz),
      sub: `${src.total.chases} of ${src.total.ooz} out of zone`, games, pick: t => [t.chases, t.ooz],
      head: `CHASE % BY GAME${season.chase ? " · QAB CHARTS" : ""}`,
      // On a GameChanger card the table's games have no chase data, so it lists strikeouts.
      col: season.chase ? "K" : "Chase",
      cell: g => (season.chase ? String(g.t.k) : g.game.chaseOn && g.t.ooz ? qabPct(g.t.chases, g.t.ooz) + "%" : "—"),
    };
  }
  if (!season.chase) {
    // QAB charts without chases marked yet: keep the chase tile and say how to fill it.
    return { chase: true, empty: true, label: "CHASE", v: null, team: null, sub: "not charted yet", games: [], col: "Chase", cell: () => "—", head: "CHASE % BY GAME" };
  }
  return {
    chase: false, label: "STRIKEOUTS", v: qabPct(h.total.k, h.total.abs), team: qabPct(season.team.k, season.team.abs),
    sub: `${h.total.k} in ${h.total.abs} at-bats`, games: h.games, pick: t => [t.k, t.abs],
    head: "STRIKEOUT % BY GAME", col: "K", cell: g => String(g.t.k),
  };
}

function hcCardHtml(h, season, year) {
  const r = hcRates(h.total), tr = hcRates(season.team);
  const notes = hcNotes(h, season.team, season.chase);
  const third = hcThird(h, season);
  const counts = qabReasonCounts(h.games.flatMap(g => g.abs));
  const bars = [["Hard hit", counts.HH], ["Walk / HBP", counts.WALK], ["Moved runner / RBI / Sac", counts.HELP], ["Battled, 2 strikes", counts["2K"]], ["6+ pitches", counts["6P"]]];
  const maxBar = Math.max(1, ...bars.map(b => b[1]));

  const rows = h.games.map(g => {
    const gr = hcRates(g.t);
    return `<tr><td>${qabEsc(hcShortDate(g.game.date))}</td><td class="hc-opp">${qabEsc(g.game.opponent || "—")}</td>
      <td class="hc-dots">${g.abs.map(ab => qabCircle(ab, true)).join("")}</td>
      <td>${g.t.quality}/${g.t.abs}</td><td>${gr.contact == null ? "—" : gr.contact + "%"}</td>
      <td>${third.cell(g)}</td></tr>`;
  }).join("");

  return `
  <div class="hc">
    <div class="hc-head">
      <div>
        <div class="hc-kicker">DUNCAN DEMONS · HITTER REPORT CARD · ${qabEsc(year)}${season.chase ? " · GAMECHANGER" : ""}</div>
        <div class="hc-name">${qabEsc(h.name)}</div>
      </div>
      <div class="hc-head-r">${h.games.length} game${h.games.length === 1 ? "" : "s"} · ${h.total.abs} at-bat${h.total.abs === 1 ? "" : "s"}<br>${h.total.pitches} pitches seen${r.ppa ? ` (${r.ppa} per at-bat)` : ""}</div>
    </div>
    <div class="hc-tiles">
      ${hcTile("QUALITY AT-BATS", r.qab, tr.qab, `${h.total.quality} of ${h.total.abs}`)}
      ${hcTile("CONTACT", r.contact, tr.contact, `${h.total.contact} of ${h.total.swings} swings`)}
      ${hcTile(third.label, third.v, third.team, third.sub, true)}
    </div>
    <div class="hc-trends">
      <div class="hc-trend"><div class="hc-sec-h">QAB % BY GAME</div>${hcTrendSvg(h.games, t => [t.quality, t.abs], tr.qab)}</div>
      <div class="hc-trend"><div class="hc-sec-h">CONTACT % BY GAME</div>${hcTrendSvg(h.games, t => [t.contact, t.swings], tr.contact)}</div>
      <div class="hc-trend"><div class="hc-sec-h">${third.head} <span class="hc-lower">lower is better</span></div>${third.games.length ? hcTrendSvg(third.games, third.pick, third.team) : `<div class="hc-empty">Mark swings out of the zone on the QAB tab's at-bat review and this fills in.</div>`}</div>
    </div>
    <div class="hc-key"><span><i class="hc-k-dot"></i> that game</span><span><i class="hc-k-line"></i> season so far</span><span><i class="hc-k-team"></i> team season</span></div>
    <div class="hc-mid">
      <div class="hc-box">
        <div class="hc-sec-h">DOING WELL</div>
        <ul>${notes.good.map(n => `<li>${qabEsc(n)}</li>`).join("")}</ul>
        <div class="hc-sec-h" style="margin-top:8px;">WORK ON</div>
        <ul>${notes.work.map(n => `<li>${qabEsc(n)}</li>`).join("")}</ul>
      </div>
      <div class="hc-box">
        <div class="hc-sec-h">HOW YOUR QABs CAME</div>
        <div class="qr-bars">${bars.map(([l, v]) => `<span>${l}</span><span class="qr-track"><span class="qr-fill" style="width:${Math.round((v / maxBar) * 100)}%"></span></span><b>${v}</b>`).join("")}</div>
        <div class="hc-small">Hard hit on ${r.hard == null ? "—" : r.hard + "%"} of balls in play · ${h.total.bb} walk/HBP · ${h.total.k} strikeout${h.total.k === 1 ? "" : "s"}</div>
      </div>
    </div>
    <table class="hc-table">
      <thead><tr><th>Date</th><th>Opponent</th><th>At-bats (filled = quality)</th><th>QAB</th><th>Contact</th><th>${third.col}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="hc-note"><div class="hc-sec-h">COACH'S NOTE</div><div class="hc-lines"><span></span><span></span><span></span></div></div>
  </div>`;
}

const HC_CSS = `
.hc{color:#1c2733;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;gap:10px;max-width:780px;margin:0 auto;}
.hc-head{background:#000;color:#fff;border-radius:10px;padding:10px 16px;display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap;}
.hc-kicker{font-size:11px;letter-spacing:.1em;color:#d5dce2;}
.hc-name{font-size:26px;font-weight:900;line-height:1.15;}
.hc-head-r{font-size:12px;color:#d5dce2;text-align:right;}
.hc-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
.hc-tile{border:1.5px solid #1c2733;border-radius:10px;padding:8px 10px;text-align:center;}
.hc-tile-l{font-size:11px;font-weight:900;letter-spacing:.08em;}
.hc-tile-v{font-size:34px;font-weight:900;line-height:1.1;}
.hc-tile.up .hc-tile-v{color:#b3352c;}
.hc-tile-s{font-size:11px;color:#5c6b78;}
.hc-trends{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
.hc-trend{border:1px solid #d8dee3;border-radius:8px;padding:6px 6px 2px;min-width:0;}
.hc-sec-h{font-size:11.5px;font-weight:900;letter-spacing:.07em;}
.hc-lower{font-weight:600;letter-spacing:0;color:#5c6b78;font-size:10px;}
.hc-svg{width:100%;height:auto;display:block;}
.hc-grid{stroke:#e3e7ea;stroke-width:1;}
.hc-team{stroke:#1c2733;stroke-width:1.2;stroke-dasharray:4 3;}
.hc-line{fill:none;stroke:#b3352c;stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round;}
.hc-dot{fill:#9aa5ae;}
.hc-end{fill:#b3352c;stroke:#fff;stroke-width:1.5;}
.hc-ax{font-size:9px;fill:#5c6b78;}
.hc-empty{font-size:11.5px;color:#5c6b78;padding:24px 6px;text-align:center;}
.hc-key{display:flex;gap:14px;flex-wrap:wrap;font-size:11px;color:#5c6b78;margin-top:-4px;}
.hc-key i{display:inline-block;vertical-align:middle;margin-right:4px;}
.hc-k-dot{width:7px;height:7px;border-radius:50%;background:#9aa5ae;}
.hc-k-line{width:16px;height:3px;background:#b3352c;border-radius:2px;}
.hc-k-team{width:16px;border-top:1.5px dashed #1c2733;}
.hc-mid{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
.hc-box{border:1.5px solid #1c2733;border-radius:10px;padding:8px 10px;}
.hc-box ul{margin:4px 0 0;padding-left:18px;font-size:13px;line-height:1.35;}
.hc-small{font-size:11px;color:#5c6b78;margin-top:6px;}
.hc .qr-bars{display:grid;grid-template-columns:auto 1fr 22px;gap:5px 8px;align-items:center;font-size:12px;margin-top:4px;}
.hc .qr-track{height:12px;background:#eef0f2;border-radius:3px;overflow:hidden;}
.hc .qr-fill{display:block;height:12px;background:#b3352c;}
.hc-table{width:100%;border-collapse:collapse;font-size:12.5px;}
.hc-table th{background:#1c2733;color:#fff;font-size:10.5px;letter-spacing:.05em;text-align:left;padding:5px 6px;}
.hc-table td{border-bottom:1px solid #d8dee3;padding:3px 6px;vertical-align:middle;}
.hc-opp{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.hc-dots{display:flex;gap:4px;flex-wrap:wrap;}
.hc .qab-dot{width:24px;height:24px;border-radius:50%;border:2px solid #9aa5ae;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;font-size:8.5px;font-weight:800;}
.hc .qab-dot.on{background:#b3352c;border-color:#b3352c;color:#fff;}
.hc-note{border:1.5px solid #1c2733;border-radius:10px;padding:8px 10px;}
.hc-lines span{display:block;border-bottom:1px solid #9aa5ae;height:24px;}
@media (max-width:620px){
  .hc-trends,.hc-mid{grid-template-columns:1fr;}
  .hc-tile-v{font-size:26px;}
  .hc-tile{padding:6px 4px;}
  .hc-name{font-size:22px;}
}
`;

function hcPrintDocument(cards) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />
<title>Hitter Report Cards</title>
<style>
@page{size:letter portrait;margin:.4in;}
body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
${HC_CSS}
.hc-page{break-after:page;page-break-after:always;}
.hc-page:last-child{break-after:auto;page-break-after:auto;}
.hc-trends{grid-template-columns:repeat(3,1fr)!important;}
.hc-mid{grid-template-columns:1fr 1fr!important;}
</style></head><body>${cards.map(c => `<div class="hc-page">${c}</div>`).join("")}</body></html>`;
}

/* ---------- screens inside the QAB tab ---------- */

// The games for the chosen source, plus (for GameChanger) the QAB charts used for chase %.
function hcSource(qabGames) {
  const teams = hcGcTeams();
  if (!hcUi.source) hcUi.source = (qabPrefs().hcSource) || (teams.length ? "gc" : "qab");
  if (hcUi.source === "gc") {
    if (!teams.some(t => t.key === hcUi.teamKey)) {
      const saved = qabPrefs().hcTeamKey;
      hcUi.teamKey = teams.some(t => t.key === saved) ? saved : (teams[0] ? teams[0].key : "");
    }
    return { teams, games: hcGcGames(hcUi.teamKey), chaseGames: qabGames };
  }
  return { teams, games: qabGames, chaseGames: null };
}

function hcBuild(qabGames) {
  const src = hcSource(qabGames);
  const years = hcYears(src.games);
  if (!years.includes(hcUi.year)) hcUi.year = years[0] || "";
  const season = hcSeason(src.games, hcUi.year);
  if (src.chaseGames) season.chase = hcSeason(src.chaseGames, hcUi.year);
  return { src, years, season };
}

function hcYears(games) {
  return Array.from(new Set(games.filter(g => (g.abs || []).length).map(hcYear))).sort().reverse();
}

function hcRender(holder, actions, games) {
  const { src, years, season } = hcBuild(games);
  const list = Object.values(season.hitters).sort((a, b) => b.total.abs - a.total.abs || a.name.localeCompare(b.name));
  const h = hcUi.name ? season.hitters[hcUi.name] : null;

  if (h) {
    actions.innerHTML = `<button class="gd-btn small" data-qab="hc-list">◀ All hitters</button><button class="gd-btn small primary" data-qab="hc-print" data-key="${qabEsc(h.key)}">Print</button>`;
    holder.innerHTML = `<style>${HC_CSS}</style><div class="hc-wrap">${hcCardHtml(h, season, hcUi.year)}</div>`;
    return;
  }

  actions.innerHTML = `<button class="gd-btn small" data-qab="hc-close">◀ Back</button>${list.length ? `<button class="gd-btn small primary" data-qab="hc-print-all">Print all</button>` : ""}`;
  const tr = hcRates(season.team);
  const gc = hcUi.source === "gc";
  const thirdCol = gc && !Object.values(season.chase.hitters).some(x => x.total.ooz) ? "K %" : "Chase";
  const thirdOf = t => {
    if (thirdCol === "K %") return qabPct(t.k, t.abs);
    return hcRates(t).chase;
  };
  const sourcePick = `
      <div class="hc-pickers">
        <label>Source
          <select id="hcSource">
            <option value="gc"${gc ? " selected" : ""}>GameChanger imports</option>
            <option value="qab"${gc ? "" : " selected"}>QAB tab charts</option>
          </select>
        </label>
        ${gc ? `<label>Team
          <select id="hcTeam">${src.teams.length ? src.teams.map(t => `<option value="${qabEsc(t.key)}"${t.key === hcUi.teamKey ? " selected" : ""}>${qabEsc(t.label)}</option>`).join("") : `<option value="">No imported games yet</option>`}</select>
        </label>` : ""}
      </div>`;
  const yearPick = years.length > 1 ? `<label class="hc-year">Season <select id="hcYear">${years.map(y => `<option${y === hcUi.year ? " selected" : ""}>${qabEsc(y)}</option>`).join("")}</select></label>` : "";
  const rows = list.map(x => {
    const r = hcRates(x.total);
    if (gc) r.chase = thirdOf(thirdCol === "K %" ? x.total : (season.chase.hitters[x.key] || { total: hcBlank() }).total);
    return `<tr data-qab="hc-open" data-key="${qabEsc(x.key)}" class="hc-row">
      <td><strong>${qabEsc(x.name)}</strong></td><td>${x.total.abs}</td>
      <td>${r.qab == null ? "—" : r.qab + "%"}</td><td>${r.contact == null ? "—" : r.contact + "%"}</td><td>${r.chase == null ? "—" : r.chase + "%"}</td>
      <td><button class="btn small" data-qab="hc-open" data-key="${qabEsc(x.key)}">Card</button></td></tr>`;
  }).join("");
  holder.innerHTML = `
    <div class="qab-setup">
      <h2 style="margin:4px 0 2px;">Hitter report cards</h2>
      <p class="hint" style="margin:0 0 8px;">A one-page season card for each hitter: QAB %, contact % (swings that touched the ball)
        and chase % (swings at pitches out of the zone), each by game. Open one to print it and hand it to the player.</p>
      ${sourcePick}
      ${yearPick}
      ${list.length ? `
      <div class="scroll-table"><table class="data-table hc-list">
        <thead><tr><th>Hitter</th><th>AB</th><th>QAB</th><th>Contact</th><th>${gc ? thirdCol : "Chase"}</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td><strong>Team</strong></td><td>${season.team.abs}</td><td>${tr.qab == null ? "—" : tr.qab + "%"}</td><td>${tr.contact == null ? "—" : tr.contact + "%"}</td><td>${(v => v == null ? "—" : v + "%")(gc ? thirdOf(thirdCol === "K %" ? season.team : season.chase.team) : tr.chase)}</td><td></td></tr></tfoot>
      </table></div>
      <p class="hint">${gc
        ? `Scored with the QAB tab's rules. Hard hit = line drives, "hard" grounders and extra-base hits. GameChanger doesn't record where a pitch was, so chase % comes from the games you chart on the QAB tab (marking swings out of the zone); until then cards show strikeout %.`
        : `Chase % needs the swings out of the zone marked on the at-bat review (the "Any swings out of the zone?" row).`}</p>`
      : `<p class="hint">${gc ? "No at-bats for this team in your imported games." : "No charted at-bats yet. Chart a game on this tab and every hitter gets a card."}</p>`}
    </div>`;
}

// Returns true when it handled the action.
function hcAction(action, ds, games) {
  switch (action) {
    case "hc-cards": qabUi.view = "cards"; hcUi.name = ""; window.scrollTo(0, 0); return true;
    case "hc-close": qabUi.view = "live"; hcUi.name = ""; return true;
    case "hc-list": hcUi.name = ""; window.scrollTo(0, 0); return true;
    case "hc-open": hcUi.name = ds.key || ""; window.scrollTo(0, 0); return true;
    case "hc-year": hcUi.year = ds.year || ""; hcUi.name = ""; return true;
    case "hc-source": hcUi.source = ds.v === "qab" ? "qab" : "gc"; hcUi.year = ""; hcUi.name = ""; qabSetPrefs({ hcSource: hcUi.source }); return true;
    case "hc-team": hcUi.teamKey = ds.v || ""; hcUi.year = ""; hcUi.name = ""; qabSetPrefs({ hcTeamKey: hcUi.teamKey }); return true;
    case "hc-print":
    case "hc-print-all": {
      const { season } = hcBuild(games);
      const list = action === "hc-print" ? [season.hitters[ds.key]].filter(Boolean)
        : Object.values(season.hitters).sort((a, b) => a.name.localeCompare(b.name));
      if (!list.length) return true;
      const win = window.open("", "_blank");
      if (!win) { alert("Your browser blocked the print window popup. Please allow popups for this site and try again."); return true; }
      win.document.write(hcPrintDocument(list.map(h => hcCardHtml(h, season, hcUi.year))));
      win.document.close();
      win.onload = () => { win.focus(); win.print(); };
      return true;
    }
    default: return false;
  }
}
