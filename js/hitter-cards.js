/* hitter-cards.js — one-page season report cards for OUR hitters, built from the QAB tab's charted games.
 *
 * Each card shows the hitter's season QAB%, contact % and chase %, next to the team's numbers, a
 * game-by-game trend for all three, how the quality at-bats came, a short "doing well / work on",
 * every game's at-bats, and blank lines for a coach's note. Made to print and hand to the player.
 *
 *   QAB %      quality at-bats / at-bats (same rules as the QAB tab)
 *   Contact %  swings that touched the ball (fouls + balls in play) / all swings
 *   Chase %    swings at pitches out of the zone / pitches out of the zone (balls taken + chases).
 *              Only games charted since chases could be marked on the at-bat review count.
 *
 * Every global here starts with hc so it can't collide with the other script files.
 */

let hcUi = { year: "", name: "" };   // the season shown and the open card ("" = the list)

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

function hcNotes(h, team) {
  const r = hcRates(h.total), tr = hcRates(team);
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

function hcCardHtml(h, season, year) {
  const r = hcRates(h.total), tr = hcRates(season.team);
  const notes = hcNotes(h, season.team);
  const chaseGames = h.games.filter(g => g.game.chaseOn);
  const counts = qabReasonCounts(h.games.flatMap(g => g.abs));
  const bars = [["Hard hit", counts.HH], ["Walk / HBP", counts.WALK], ["Moved runner / RBI / Sac", counts.HELP], ["Battled, 2 strikes", counts["2K"]], ["6+ pitches", counts["6P"]]];
  const maxBar = Math.max(1, ...bars.map(b => b[1]));

  const rows = h.games.map(g => {
    const gr = hcRates(g.t);
    return `<tr><td>${qabEsc(hcShortDate(g.game.date))}</td><td class="hc-opp">${qabEsc(g.game.opponent || "—")}</td>
      <td class="hc-dots">${g.abs.map(ab => qabCircle(ab, true)).join("")}</td>
      <td>${g.t.quality}/${g.t.abs}</td><td>${gr.contact == null ? "—" : gr.contact + "%"}</td>
      <td>${g.game.chaseOn && gr.chase != null ? gr.chase + "%" : "—"}</td></tr>`;
  }).join("");

  return `
  <div class="hc">
    <div class="hc-head">
      <div>
        <div class="hc-kicker">DUNCAN DEMONS · HITTER REPORT CARD · ${qabEsc(year)}</div>
        <div class="hc-name">${qabEsc(h.name)}</div>
      </div>
      <div class="hc-head-r">${h.games.length} game${h.games.length === 1 ? "" : "s"} · ${h.total.abs} at-bat${h.total.abs === 1 ? "" : "s"}<br>${h.total.pitches} pitches seen${r.ppa ? ` (${r.ppa} per at-bat)` : ""}</div>
    </div>
    <div class="hc-tiles">
      ${hcTile("QUALITY AT-BATS", r.qab, tr.qab, `${h.total.quality} of ${h.total.abs}`)}
      ${hcTile("CONTACT", r.contact, tr.contact, `${h.total.contact} of ${h.total.swings} swings`)}
      ${hcTile("CHASE", r.chase, tr.chase, h.total.ooz ? `${h.total.chases} of ${h.total.ooz} out of zone` : "not charted yet", true)}
    </div>
    <div class="hc-trends">
      <div class="hc-trend"><div class="hc-sec-h">QAB % BY GAME</div>${hcTrendSvg(h.games, t => [t.quality, t.abs], tr.qab)}</div>
      <div class="hc-trend"><div class="hc-sec-h">CONTACT % BY GAME</div>${hcTrendSvg(h.games, t => [t.contact, t.swings], tr.contact)}</div>
      <div class="hc-trend"><div class="hc-sec-h">CHASE % BY GAME <span class="hc-lower">lower is better</span></div>${chaseGames.length ? hcTrendSvg(chaseGames, t => [t.chases, t.ooz], tr.chase) : `<div class="hc-empty">Mark swings out of the zone on the at-bat review and this fills in.</div>`}</div>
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
      <thead><tr><th>Date</th><th>Opponent</th><th>At-bats (filled = quality)</th><th>QAB</th><th>Contact</th><th>Chase</th></tr></thead>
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

function hcYears(games) {
  return Array.from(new Set(games.filter(g => (g.abs || []).length).map(hcYear))).sort().reverse();
}

function hcRender(holder, actions, games) {
  const years = hcYears(games);
  if (!years.includes(hcUi.year)) hcUi.year = years[0] || "";
  const season = hcSeason(games, hcUi.year);
  const list = Object.values(season.hitters).sort((a, b) => b.total.abs - a.total.abs || a.name.localeCompare(b.name));
  const h = hcUi.name ? season.hitters[hcUi.name] : null;

  if (h) {
    actions.innerHTML = `<button class="gd-btn small" data-qab="hc-list">◀ All hitters</button><button class="gd-btn small primary" data-qab="hc-print" data-key="${qabEsc(h.key)}">Print</button>`;
    holder.innerHTML = `<style>${HC_CSS}</style><div class="hc-wrap">${hcCardHtml(h, season, hcUi.year)}</div>`;
    return;
  }

  actions.innerHTML = `<button class="gd-btn small" data-qab="hc-close">◀ Back</button>${list.length ? `<button class="gd-btn small primary" data-qab="hc-print-all">Print all</button>` : ""}`;
  const tr = hcRates(season.team);
  const yearPick = years.length > 1 ? `<label class="hc-year">Season <select id="hcYear">${years.map(y => `<option${y === hcUi.year ? " selected" : ""}>${qabEsc(y)}</option>`).join("")}</select></label>` : "";
  const rows = list.map(x => {
    const r = hcRates(x.total);
    return `<tr data-qab="hc-open" data-key="${qabEsc(x.key)}" class="hc-row">
      <td><strong>${qabEsc(x.name)}</strong></td><td>${x.total.abs}</td>
      <td>${r.qab == null ? "—" : r.qab + "%"}</td><td>${r.contact == null ? "—" : r.contact + "%"}</td><td>${r.chase == null ? "—" : r.chase + "%"}</td>
      <td><button class="btn small" data-qab="hc-open" data-key="${qabEsc(x.key)}">Card</button></td></tr>`;
  }).join("");
  holder.innerHTML = `
    <div class="qab-setup">
      <h2 style="margin:4px 0 2px;">Hitter report cards</h2>
      <p class="hint" style="margin:0 0 8px;">A one-page season card for each hitter, from the games you chart on this tab: QAB %, contact %
        (swings that touched the ball) and chase % (swings at pitches out of the zone), each by game. Open one to print it and hand it to the player.</p>
      ${yearPick}
      ${list.length ? `
      <div class="scroll-table"><table class="data-table hc-list">
        <thead><tr><th>Hitter</th><th>AB</th><th>QAB</th><th>Contact</th><th>Chase</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td><strong>Team</strong></td><td>${season.team.abs}</td><td>${tr.qab == null ? "—" : tr.qab + "%"}</td><td>${tr.contact == null ? "—" : tr.contact + "%"}</td><td>${tr.chase == null ? "—" : tr.chase + "%"}</td><td></td></tr></tfoot>
      </table></div>
      <p class="hint">Chase % needs the swings out of the zone marked on the at-bat review (the new "Any swings out of the zone?" row).</p>`
      : `<p class="hint">No charted at-bats yet. Chart a game on this tab and every hitter gets a card.</p>`}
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
    case "hc-print":
    case "hc-print-all": {
      const season = hcSeason(games, hcUi.year);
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
