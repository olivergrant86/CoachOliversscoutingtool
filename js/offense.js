/* offense.js — Offensive Scout Report: one team's whole lineup on one board.
 *
 * Everything is computed from the imported GameChanger play-by-play for the selected team:
 * production, plate discipline, how they hit by count, batted-ball mix and spray direction,
 * situational hitting, baserunning, lineup leaders, and a short "how to pitch them" list.
 * Thresholds for the plain-English calls are the OFF_* constants below.
 *
 * Uses helpers from gamelog-parser.js (glogBattedBallType) and reports.js (fmtPct,
 * computeBattingMetrics). Every global here starts with off/OFF_.
 */

const OFF_MIN_PA_LEADER = 10;   // plate appearances before a hitter shows up in the leader lists
const OFF_LEFT = new Set([5, 6, 7]), OFF_CENTER = new Set([1, 2, 8]), OFF_RIGHT = new Set([3, 4, 9]);
const OFF_COUNT_GROUPS = [
  { key: "first", label: "First pitch (0-0)", counts: ["0-0"] },
  { key: "ahead", label: "Hitter ahead (1-0, 2-0, 3-0, 2-1, 3-1)", counts: ["1-0", "2-0", "3-0", "2-1", "3-1"] },
  { key: "even", label: "Even (1-1, 2-2)", counts: ["1-1", "2-2"] },
  { key: "behind", label: "Pitcher ahead (0-1, 0-2, 1-2)", counts: ["0-1", "0-2", "1-2"] },
  { key: "full", label: "Full count (3-2)", counts: ["3-2"] },
];
const OFF_TWO_STRIKES = new Set(["0-2", "1-2", "2-2", "3-2"]);

function offPct(a, b) { return b ? (a / b) * 100 : null; }
function offRate3(v) { return v == null || !isFinite(v) ? "-" : v.toFixed(3).replace(/^0(?=\.)/, ""); }
function offPer(a, b, d = 1) { return b ? (a / b).toFixed(d) : "-"; }

// events/steals/scores: already filtered to this team's hitters. games: games this team played.
function computeTeamOffense(events, steals, scores, games, totalsArray) {
  const z = () => ({ pitches: 0, swings: 0, whiffs: 0, takenStrikes: 0, taken: 0, pa: 0, ab: 0, h: 0, xbh: 0, k: 0, bb: 0 });
  const d = {
    games, PA: 0, AB: 0, H: 0, "1B": 0, "2B": 0, "3B": 0, HR: 0, BB: 0, HBP: 0, K: 0, KL: 0, SF: 0, SAC: 0, ROE: 0, FC: 0,
    GIDP: 0, RBI: 0, R: scores.length, BIP: 0, BUNT: 0, buntHits: 0,
    pitches: 0, swings: 0, whiffs: 0, fouls: 0, takenStrikes: 0, taken: 0,
    fpTotal: 0, fpSwings: 0, sixPlus: 0, battled: 0, twoStrikePA: 0, twoStrikeH: 0, twoStrikeAB: 0, qab: 0,
    gb: 0, ld: 0, fb: 0, left: 0, center: 0, right: 0, located: 0, hitLeft: 0, hitCenter: 0, hitRight: 0, xbhLeft: 0, xbhCenter: 0, xbhRight: 0,
    twoOutPA: 0, twoOutAB: 0, twoOutH: 0, twoOutRBI: 0, leadoffPA: 0, leadoffOnBase: 0,
    SB: 0, CS: 0, sb3: 0, sbHome: 0,
    byCount: Object.fromEntries(OFF_COUNT_GROUPS.map(g => [g.key, z()])), twoStrike: z(),
  };
  const groupOf = c => (OFF_COUNT_GROUPS.find(g => g.counts.includes(c)) || {}).key;

  events.forEach(e => {
    d.PA++;
    const pl = e.pitches || [];
    const isAB = !["BB", "HBP"].includes(e.code) && e.code !== "SAC" && e.code !== "SF";
    const onBase = e.isHit || ["BB", "HBP"].includes(e.code);
    if (e.code === "BB") d.BB++; else if (e.code === "HBP") d.HBP++;
    else if (e.code === "SAC") d.SAC++; else if (e.code === "SF") d.SF++;
    if (isAB) d.AB++;
    if (e.isHit) { d.H++; d[e.code]++; }
    if (e.code === "K") { d.K++; const last = pl[pl.length - 1]; if (last && last.type === "strike_looking") d.KL++; }
    if (e.code === "E") d.ROE++;
    if (e.code === "FC") d.FC++;
    if (e.isGIDP) d.GIDP++;
    d.RBI += e.rbi || 0;
    if (e.isBip) {
      d.BIP++;
      if (e.isBunt) { d.BUNT++; if (e.isHit) d.buntHits++; }
      const bb = glogBattedBallType(e);
      if (bb === "GB") d.gb++; else if (bb === "LD") d.ld++; else if (bb === "FB") d.fb++;
      const loc = e.location;
      const side = OFF_LEFT.has(loc) ? "Left" : OFF_CENTER.has(loc) ? "Center" : OFF_RIGHT.has(loc) ? "Right" : null;
      if (side && !e.isBunt) {
        d.located++; d[side.toLowerCase()]++;
        if (e.isHit) d["hit" + side]++;
        if (e.isXbh) d["xbh" + side]++;
      }
    }
    if (e.outsBeforePlay === 2) { d.twoOutPA++; if (isAB) d.twoOutAB++; if (e.isHit) d.twoOutH++; d.twoOutRBI += e.rbi || 0; }
    if (e.outsBeforePlay === 0) { d.leadoffPA++; if (onBase) d.leadoffOnBase++; }

    // pitch-by-pitch
    let sawTwo = false, afterTwo = 0;
    pl.forEach((p, idx) => {
      d.pitches++;
      const g = d.byCount[groupOf(p.countBefore)];
      const two = OFF_TWO_STRIKES.has(p.countBefore);
      const buckets = [g, two ? d.twoStrike : null].filter(Boolean);
      buckets.forEach(b => b.pitches++);
      if (idx === 0) { d.fpTotal++; if (p.swing) d.fpSwings++; }
      if (p.swing) {
        d.swings++; buckets.forEach(b => b.swings++);
        if (p.type === "strike_swinging") { d.whiffs++; buckets.forEach(b => b.whiffs++); }
        if (p.type === "foul") d.fouls++;
      } else {
        d.taken++; buckets.forEach(b => b.taken++);
        if (p.type === "strike_looking") { d.takenStrikes++; buckets.forEach(b => b.takenStrikes++); }
      }
      if (sawTwo) afterTwo++;
      if (two) sawTwo = true;
    });
    if (pl.length >= 6) d.sixPlus++;
    if (sawTwo) {
      d.twoStrikePA++; if (isAB) d.twoStrikeAB++; if (e.isHit) d.twoStrikeH++;
      if (afterTwo >= 3) d.battled++;
    }
    // how the PA ended, by the count the last pitch came in
    const last = pl[pl.length - 1];
    if (last) {
      const ends = [d.byCount[groupOf(last.countBefore)], OFF_TWO_STRIKES.has(last.countBefore) ? d.twoStrike : null].filter(Boolean);
      ends.forEach(b => {
        b.pa++; if (isAB) b.ab++; if (e.isHit) b.h++; if (e.isXbh) b.xbh++;
        if (e.code === "K") b.k++; if (e.code === "BB") b.bb++;
      });
    }
  });

  steals.forEach(s => {
    if (s.type === "SB") { d.SB++; if (s.base === "3rd") d.sb3++; if (s.base === "home") d.sbHome++; }
    else d.CS++;
  });
  d.qab = (totalsArray || []).reduce((a, t) => a + (t.qab || 0), 0);

  d.TB = d["1B"] + 2 * d["2B"] + 3 * d["3B"] + 4 * d.HR;
  d.avg = d.AB ? d.H / d.AB : null;
  d.obp = (d.AB + d.BB + d.HBP + d.SF) ? (d.H + d.BB + d.HBP) / (d.AB + d.BB + d.HBP + d.SF) : null;
  d.slg = d.AB ? d.TB / d.AB : null;
  d.ops = d.obp != null && d.slg != null ? d.obp + d.slg : null;
  d.iso = d.slg != null && d.avg != null ? d.slg - d.avg : null;
  const babipDen = d.AB - d.K - d.HR + d.SF;
  d.babip = babipDen > 0 ? (d.H - d.HR) / babipDen : null;
  d.kPct = offPct(d.K, d.PA); d.bbPct = offPct(d.BB, d.PA);
  d.bip = d.gb + d.ld + d.fb;

  // leaders
  const qualified = (totalsArray || []).filter(t => t.PA >= OFF_MIN_PA_LEADER).map(t => {
    const m = computeBattingMetrics(t);
    return { t, m, kPct: offPct(t.K, t.PA), bbPct: offPct(t.BB, t.PA) };
  });
  d.leaders = {
    ops: qualified.slice().sort((a, b) => b.m.ops - a.m.ops).slice(0, 6),
    power: qualified.filter(x => x.t.XBH > 0).sort((a, b) => b.t.XBH - a.t.XBH || b.m.slg - a.m.slg).slice(0, 4),
    speed: (totalsArray || []).filter(t => t.SB + t.CS > 0).sort((a, b) => b.SB - a.SB || a.CS - b.CS).slice(0, 4),
    tough: qualified.slice().sort((a, b) => a.kPct - b.kPct).slice(0, 4),
    kProne: qualified.filter(x => x.t.K > 0).sort((a, b) => b.kPct - a.kPct).slice(0, 4),
    patient: qualified.filter(x => x.t.BB > 0).sort((a, b) => b.bbPct - a.bbPct).slice(0, 4),
  };
  d.qualifiedCount = qualified.length;
  d.plan = offPitchingPlan(d);
  return d;
}

// Plain-English calls for our pitchers and defense, strongest signals first.
function offPitchingPlan(d) {
  const out = [];
  const fpSwing = offPct(d.fpSwings, d.fpTotal);
  const whiff = offPct(d.whiffs, d.swings);
  const gbPct = offPct(d.gb, d.bip), fbPct = offPct(d.fb, d.bip);
  const leftPct = offPct(d.left, d.located), rightPct = offPct(d.right, d.located);
  const sbPerG = d.games ? (d.SB + d.CS) / d.games : 0;
  const ahead = d.byCount.ahead, behind = d.byCount.behind;
  const aheadAvg = ahead.ab >= 8 ? ahead.h / ahead.ab : null, behindAvg = behind.ab >= 8 ? behind.h / behind.ab : null;
  const enough = d.PA >= 40;
  if (!enough) return [`Small sample — ${d.PA} plate appearances so far. Treat these numbers as a first read.`];

  if (fpSwing != null && fpSwing >= 35) out.push(`Aggressive early — they swing at ${Math.round(fpSwing)}% of first pitches. Start hitters with something off the plate or off-speed instead of a get-me-over strike.`);
  else if (fpSwing != null && fpSwing <= 20) out.push(`They take the first pitch (${Math.round(fpSwing)}% swing). Steal strike one in the zone.`);
  if (d.kPct >= 22) out.push(`Strikeout-prone lineup (${Math.round(d.kPct)}% K). Expand with two strikes — they'll chase.`);
  else if (d.kPct <= 12) out.push(`Hard to strike out (${Math.round(d.kPct)}% K). Pitch to contact and trust the defense rather than chasing strikeouts.`);
  if (whiff != null && whiff >= 25) out.push(`They miss a lot when they swing (${Math.round(whiff)}% whiffs) — your best swing-and-miss pitch plays.`);
  if (d.bbPct >= 12) out.push(`Patient lineup (${Math.round(d.bbPct)}% walks). Get ahead and avoid deep counts.`);
  if (aheadAvg != null && behindAvg != null && aheadAvg - behindAvg >= 0.150) out.push(`Big gap by count: ${offRate3(aheadAvg)} when they're ahead vs. ${offRate3(behindAvg)} when you're ahead. Strike one matters.`);
  if (gbPct != null && gbPct >= 50) out.push(`Ground-ball team (${Math.round(gbPct)}% GB). Keep the ball down and expect the infield to stay busy.`);
  else if (fbPct != null && fbPct >= 45) out.push(`Fly-ball team (${Math.round(fbPct)}% FB). Outfield can play a step deeper; avoid elevating mistakes.`);
  if (leftPct != null && leftPct >= 45) out.push(`Pull-side heavy to the left side (${Math.round(leftPct)}% of located balls in play). Shade the defense toward third/left.`);
  else if (rightPct != null && rightPct >= 40) out.push(`A lot goes to the right side (${Math.round(rightPct)}% of located balls in play). Shade toward first/right.`);
  if (sbPerG >= 2) out.push(`They run — ${(sbPerG).toFixed(1)} steal attempts per game. Be quick to the plate and vary your looks.`);
  if (d.BUNT >= Math.max(3, d.games)) out.push(`They bunt (${d.BUNT} in ${d.games} G). Corners stay alert.`);
  if (!out.length) out.push("No big tendencies stand out — pitch your normal plan and adjust hitter by hitter.");
  return out.slice(0, 6);
}

/* ===================== rendering ===================== */

function offSection(title, sub, body) {
  return `
    <div style="border:1px solid var(--border);border-radius:8px;overflow:hidden;margin-bottom:14px;background:#fff;">
      <div style="background:var(--navy);color:#fff;padding:7px 14px;font-weight:700;font-size:.78rem;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <span>${title}</span>${sub ? `<span style="font-size:.62rem;color:#e3e7ea;font-weight:600;">${sub}</span>` : ""}
      </div>
      ${body}
    </div>`;
}

function offTable(headers, rows, minWidth) {
  return `<div style="overflow-x:auto;"><table class="data-table" style="margin-top:0;${minWidth ? `min-width:${minWidth}px;` : ""}">
    <thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table></div>`;
}

function offTiles(items) {
  return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;padding:12px;">
    ${items.map(([label, value, note]) => `
      <div style="border:1px solid var(--border);border-radius:8px;padding:8px 6px;text-align:center;background:#fafbfc;">
        <div style="font-size:.62rem;letter-spacing:.04em;color:var(--muted);">${label}</div>
        <div style="font-size:1.3rem;font-weight:800;">${value}</div>
        ${note ? `<div style="font-size:.68rem;color:var(--muted);">${note}</div>` : ""}
      </div>`).join("")}
  </div>`;
}

function offLeaderList(title, rows, valueFn) {
  const body = rows.length
    ? rows.map((x, i) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-top:${i ? "1px solid #eef1f3" : "none"};">
        <span>${i + 1}. ${x.t ? x.t.name : x.name}</span><span style="font-weight:700;white-space:nowrap;">${valueFn(x)}</span></div>`).join("")
    : `<div style="color:var(--muted);font-size:.85rem;">Nobody qualifies yet.</div>`;
  return `<div style="border:1px solid var(--border);border-radius:8px;padding:8px 12px;background:#fff;">
    <div style="font-size:.68rem;letter-spacing:.06em;font-weight:800;color:var(--danger);margin-bottom:4px;">${title}</div>${body}</div>`;
}

function renderOffenseScoutReport(teamLabel, d) {
  const box = (label, value) => `
    <div style="flex:1 0 68px;text-align:center;padding:10px 4px;border-right:1px solid rgba(255,255,255,.12);">
      <div style="font-size:.62rem;color:#cfd9e2;letter-spacing:.03em;">${label}</div>
      <div style="font-size:1.15rem;font-weight:800;">${value}</div>
    </div>`;

  const header = `
    <div style="background:var(--navy);border-radius:8px 8px 0 0;padding:14px 20px;color:#fff;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="font-size:.62rem;letter-spacing:.08em;color:#9fd6a8;">OPPONENT IQ SCOUTING</div>
          <div style="font-size:1.3rem;font-weight:800;">${teamLabel}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:1.1rem;font-weight:800;">OFFENSIVE SCOUT REPORT</div>
          <div style="font-size:.62rem;color:#cfd9e2;">Whole lineup · play-by-play source · ${d.games} game${d.games === 1 ? "" : "s"} · ${d.PA} PA</div>
        </div>
      </div>
    </div>
    <div style="background:var(--navy);color:#fff;display:flex;flex-wrap:wrap;border-top:1px solid rgba(255,255,255,.15);">
      ${box("R/G", offPer(d.R, d.games))}
      ${box("AVG", offRate3(d.avg))}
      ${box("OBP", offRate3(d.obp))}
      ${box("SLG", offRate3(d.slg))}
      ${box("OPS", offRate3(d.ops))}
      ${box("K%", fmtPct(d.kPct))}
      ${box("BB%", fmtPct(d.bbPct))}
      ${box("SB/G", offPer(d.SB, d.games))}
    </div>`;

  const plan = offSection("HOW TO PITCH THEM", "AUTO-GENERATED FROM THE NUMBERS BELOW",
    `<ul style="margin:0;padding:10px 14px 10px 32px;line-height:1.45;font-size:.95rem;">${d.plan.map(p => `<li style="margin:3px 0;">${p}</li>`).join("")}</ul>`);

  const production = offSection("PRODUCTION", "TEAM TOTALS",
    offTable(["PA", "AB", "R", "H", "1B", "2B", "3B", "HR", "RBI", "BB", "HBP", "K", "TB", "ISO", "BABIP"],
      [`<tr><td>${d.PA}</td><td>${d.AB}</td><td>${d.R}</td><td>${d.H}</td><td>${d["1B"]}</td><td>${d["2B"]}</td><td>${d["3B"]}</td><td>${d.HR}</td>
        <td>${d.RBI}</td><td>${d.BB}</td><td>${d.HBP}</td><td>${d.K}</td><td>${d.TB}</td><td>${offRate3(d.iso)}</td><td>${offRate3(d.babip)}</td></tr>`], 720)
    + offTiles([
      ["RUNS / GAME", offPer(d.R, d.games), `${d.R} in ${d.games} G`],
      ["HITS / GAME", offPer(d.H, d.games)],
      ["XBH / HIT", fmtPct(offPct(d["2B"] + d["3B"] + d.HR, d.H)), `${d["2B"] + d["3B"] + d.HR} extra-base hits`],
      ["HR / GAME", offPer(d.HR, d.games, 2)],
      ["REACHED ON ERROR", d.ROE],
      ["GIDP", d.GIDP],
    ]));

  const discipline = offSection("PLATE DISCIPLINE", "HOW THEY APPROACH AT-BATS",
    offTiles([
      ["PITCHES / PA", offPer(d.pitches, d.PA, 2)],
      ["SWING %", fmtPct(offPct(d.swings, d.pitches)), "of all pitches"],
      ["1ST-PITCH SWING %", fmtPct(offPct(d.fpSwings, d.fpTotal))],
      ["WHIFF %", fmtPct(offPct(d.whiffs, d.swings)), "misses per swing"],
      ["CONTACT %", fmtPct(offPct(d.swings - d.whiffs, d.swings)), "fouls + in play"],
      ["CALLED STRIKE %", fmtPct(offPct(d.takenStrikes, d.taken)), "of pitches taken"],
      ["K LOOKING", fmtPct(offPct(d.KL, d.K)), `${d.KL} of ${d.K} K`],
      ["BB / K", d.K ? (d.BB / d.K).toFixed(2) : (d.BB ? d.BB : "-")],
      ["QAB %", fmtPct(offPct(d.qab, d.PA)), "quality at-bats"],
      ["6+ PITCH PA %", fmtPct(offPct(d.sixPlus, d.PA))],
      ["2-STRIKE AVG", offRate3(d.twoStrikeAB ? d.twoStrikeH / d.twoStrikeAB : null), `${d.twoStrikePA} PA reached 2 strikes`],
      ["2-STRIKE BATTLES", fmtPct(offPct(d.battled, d.twoStrikePA)), "3+ pitches after 2 strikes"],
    ]));

  const countRows = OFF_COUNT_GROUPS.concat([{ key: "two", label: "Any two-strike count" }]).map(g => {
    const b = g.key === "two" ? d.twoStrike : d.byCount[g.key];
    return `<tr><td style="text-align:left;">${g.label}</td><td>${b.pitches}</td><td>${fmtPct(offPct(b.swings, b.pitches))}</td>
      <td>${fmtPct(offPct(b.whiffs, b.swings))}</td><td>${b.pa}</td><td>${offRate3(b.ab ? b.h / b.ab : null)}</td><td>${b.xbh}</td><td>${b.k}</td><td>${b.bb}</td></tr>`;
  });
  const byCount = offSection("BY COUNT", "SWING HABITS · RESULTS OF AT-BATS ENDING IN THAT COUNT",
    offTable(["Count", "Pitches", "Swing%", "Whiff%", "PA ended", "AVG", "XBH", "K", "BB"], countRows, 640));

  const sprayCell = (n, hits, xbh) => `${fmtPct(offPct(n, d.located))}<div style="font-size:.7rem;color:var(--muted);">${n} BIP · ${hits} H · ${xbh} XBH</div>`;
  const battedBall = offSection("BATTED BALLS & SPRAY", "WHERE AND HOW THEY HIT IT",
    offTiles([
      ["BALLS IN PLAY", d.BIP],
      ["GROUND BALL %", fmtPct(offPct(d.gb, d.bip))],
      ["LINE DRIVE %", fmtPct(offPct(d.ld, d.bip))],
      ["FLY BALL %", fmtPct(offPct(d.fb, d.bip))],
      ["BUNTS", d.BUNT, `${d.buntHits} bunt hit${d.buntHits === 1 ? "" : "s"}`],
      ["SAC BUNT / FLY", `${d.SAC} / ${d.SF}`],
    ])
    + offTable(["Left side (3B · SS · LF)", "Middle (P · C · CF)", "Right side (1B · 2B · RF)"],
      [`<tr><td>${sprayCell(d.left, d.hitLeft, d.xbhLeft)}</td><td>${sprayCell(d.center, d.hitCenter, d.xbhCenter)}</td><td>${sprayCell(d.right, d.hitRight, d.xbhRight)}</td></tr>`]));

  const situational = offSection("SITUATIONAL & BASERUNNING", "",
    offTiles([
      ["2-OUT AVG", offRate3(d.twoOutAB ? d.twoOutH / d.twoOutAB : null), `${d.twoOutPA} PA`],
      ["2-OUT RBI", d.twoOutRBI],
      ["0-OUT ON-BASE %", fmtPct(offPct(d.leadoffOnBase, d.leadoffPA)), `${d.leadoffPA} PA with nobody out`],
      ["STOLEN BASES", d.SB, `${d.CS} caught`],
      ["SB SUCCESS", fmtPct(offPct(d.SB, d.SB + d.CS))],
      ["ATTEMPTS / GAME", offPer(d.SB + d.CS, d.games)],
      ["STEALS OF 3RD", d.sb3],
      ["STEALS OF HOME", d.sbHome],
    ]));

  const L = d.leaders;
  const opsRows = L.ops.map((x, i) => `<tr><td>${i + 1}</td><td style="text-align:left;font-weight:700;">${x.t.name}</td><td>${x.t.PA}</td>
    <td>${offRate3(x.m.avg)}</td><td>${offRate3(x.m.obp)}</td><td>${offRate3(x.m.slg)}</td><td><b>${offRate3(x.m.ops)}</b></td>
    <td>${x.t.HR}</td><td>${x.t.XBH}</td><td>${fmtPct(x.kPct)}</td><td>${fmtPct(x.bbPct)}</td><td>${x.t.SB}</td></tr>`);
  const leaders = offSection("LINEUP LEADERS", `MIN ${OFF_MIN_PA_LEADER} PA · ${d.qualifiedCount} QUALIFIED`,
    (opsRows.length ? offTable(["#", "Hitter", "PA", "AVG", "OBP", "SLG", "OPS", "HR", "XBH", "K%", "BB%", "SB"], opsRows, 680)
      : `<p class="hint" style="padding:8px 14px;margin:0;">No hitters have ${OFF_MIN_PA_LEADER}+ plate appearances yet.</p>`)
    + `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;padding:12px;">
        ${offLeaderList("EXTRA-BASE POWER", L.power, x => `${x.t.XBH} XBH · ${offRate3(x.m.slg)} SLG`)}
        ${offLeaderList("BASE STEALERS", L.speed, t => `${t.SB}-${t.CS} SB-CS`)}
        ${offLeaderList("TOUGHEST TO STRIKE OUT", L.tough, x => `${fmtPct(x.kPct)} K`)}
        ${offLeaderList("STRIKEOUT CANDIDATES", L.kProne, x => `${fmtPct(x.kPct)} K`)}
        ${offLeaderList("MOST PATIENT", L.patient, x => `${fmtPct(x.bbPct)} BB`)}
      </div>`);

  return `
    ${header}
    <div style="border:1px solid var(--border);border-top:none;padding:16px 12px;background:#fafbfc;border-radius:0 0 8px 8px;">
      ${plan}${production}${discipline}${byCount}${battedBall}${situational}${leaders}
    </div>
    <p class="hint" style="margin-top:6px;">
      OBP = (H + BB + HBP) ÷ (AB + BB + HBP + SF). ISO = SLG − AVG (raw power). BABIP = average on balls in play, (H − HR) ÷ (AB − K − HR + SF).
      Swing% and Whiff% count every pitch in the play-by-play; Contact% = swings that weren't misses. Called Strike% = taken pitches that were called strikes.
      "By count" groups each pitch by the count it was thrown in; AVG/XBH/K/BB there are for at-bats whose last pitch came in that count.
      GB/LD/FB% come from the play wording (pop-ups count as fly balls; bunts left out). Spray splits use the fielder who made the play, so they're by field side, not pull/opposite (the log doesn't say which side each hitter bats from).
      Runs come from "scores" lines in the log. RISP and pitch-type splits aren't available because the play-by-play doesn't record base runners per pitch or pitch types.
    </p>`;
}
