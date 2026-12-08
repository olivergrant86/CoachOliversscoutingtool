/* qab.js — the QAB tab: chart OUR hitters' quality at-bats live, then print a postgame report.
 *
 * During the game: one tap per pitch (Ball, Called Strike, Swing & Miss, Foul, In Play, HBP).
 * The count runs itself. When an at-bat ends, a short review asks only what the pitches can't
 * tell us (hard hit or weak contact, the result, whether it helped the team), shows whether it
 * was a quality at-bat and why, and "Save at-bat" moves to the next hitter.
 *
 * A quality at-bat is any one of:
 *   HH   hard-hit ball                          BB / HBP  walk or hit by pitch
 *   RBI  drove a run in                         SAC       sacrifice bunt or fly
 *   MR   moved a runner                         2K        3+ pitches seen with 2 strikes  (auto)
 *   6P   saw 6+ pitches                (auto)
 * The coach can overrule the call either way on the review screen.
 *
 * Saving: everything is kept on THIS device as you tap (works with no signal), and each saved
 * at-bat is also uploaded to the qab_games table for your account so the season numbers and
 * reports follow you to any device. If the upload fails it simply tries again on the next tap.
 *
 * Every global here starts with qab/QAB_ so it can't collide with the other script files.
 */

const QAB_MAX_HISTORY = 120;
const QAB_DEFAULT_GOAL = 50;
const QAB_LEADER_MIN = 10;       // at-bats before a hitter shows on the season leaders list
const QAB_TREND_GAMES = 8;

const QAB_PITCHES = [
  { code: "B",   label: "Ball",          cls: "ball" },
  { code: "CS",  label: "Called Strike", cls: "strike" },
  { code: "SS",  label: "Swing & Miss",  cls: "strike" },
  { code: "F",   label: "Foul",          cls: "neutral" },
  { code: "IP",  label: "In Play",       cls: "inplay" },
  { code: "HBP", label: "HBP",           cls: "neutral" },
];
const QAB_SWINGS = new Set(["SS", "F", "IP"]);
const QAB_PITCH_LABEL = { B: "Ball", CS: "Called strike", SS: "Swing and miss", F: "Foul", IP: "In play", HBP: "Hit by pitch" };
const QAB_END_LABEL = { BB: "Walk", HBP: "Hit by pitch", K: "Strikeout swinging", KL: "Strikeout looking", IP: "Ball in play" };

// Most important first: an at-bat's circle on the report shows the first one that applies.
const QAB_REASONS = [
  { code: "HH",  label: "Hard hit" },
  { code: "BB",  label: "Walk" },
  { code: "HBP", label: "Hit by pitch" },
  { code: "RBI", label: "RBI" },
  { code: "SAC", label: "Sacrifice" },
  { code: "MR",  label: "Moved runner" },
  { code: "2K",  label: "Battled with 2 strikes" },
  { code: "6P",  label: "6+ pitches" },
];
const QAB_REASON_LABEL = Object.fromEntries(QAB_REASONS.map(r => [r.code, r.label]));

function qabEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function qabPct(a, b) { return b ? Math.round((a / b) * 100) : null; }
function qabOrdinal(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
function qabToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function qabFmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return iso || "";
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
function qabNewId() { return "qab_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function qabNameKey(n) { return String(n || "").trim().toLowerCase(); }

/* ===================== the rules ===================== */

// Pitches seen once he already had 2 strikes (fouls with 2 strikes are how hitters battle).
function qabTwoStrikePitches(ab) {
  return (ab.pitches || []).filter(p => p.s === 2).length;
}

// Every reason this at-bat counts as quality, most important first.
function qabReasons(ab) {
  const out = [];
  const help = ab.help || {};
  if (ab.end === "IP" && ab.contact === "HH") out.push("HH");
  if (ab.end === "BB") out.push("BB");
  if (ab.end === "HBP") out.push("HBP");
  if (help.rbi) out.push("RBI");
  if (help.sac) out.push("SAC");
  if (help.mr) out.push("MR");
  if (qabTwoStrikePitches(ab) >= 3) out.push("2K");
  if ((ab.pitches || []).length >= 6) out.push("6P");
  return out;
}

function qabIsQuality(ab) {
  if (ab.override === "yes") return true;
  if (ab.override === "no") return false;
  return qabReasons(ab).length > 0;
}

// The short code shown in the at-bat's circle.
function qabMainCode(ab) {
  if (!qabIsQuality(ab)) return "";
  const r = qabReasons(ab);
  return r.length ? r[0] : "✓";
}

/* ===================== live state ===================== */

function qabNewState() {
  return { v: 1, game: null, spot: 1, inning: 1, balls: 0, strikes: 0, pitches: [], pending: null, last: "", history: [], dirty: false };
}

function qabSanitizeGame(g) {
  if (!g || typeof g !== "object") return null;
  const lineup = Array.isArray(g.lineup) ? g.lineup.map(n => String(n || "").trim().slice(0, 40)) : [];
  while (lineup.length < 1) lineup.push("");
  const goal = Number.isFinite(g.goal) && g.goal >= 1 && g.goal <= 100 ? Math.round(g.goal) : QAB_DEFAULT_GOAL;
  const abs = (Array.isArray(g.abs) ? g.abs : []).filter(a => a && QAB_END_LABEL[a.end]).map(a => ({
    id: String(a.id || qabNewId()),
    spot: Number.isInteger(a.spot) ? a.spot : 1,
    name: String(a.name || "").trim().slice(0, 40),
    inning: Number.isInteger(a.inning) ? a.inning : 1,
    pitches: Array.isArray(a.pitches) ? a.pitches.filter(p => p && QAB_PITCH_LABEL[p.c]).map(qabCleanPitch) : [],
    end: a.end,
    contact: a.contact === "HH" || a.contact === "WK" ? a.contact : null,
    result: ["H", "O", "E"].includes(a.result) ? a.result : null,
    help: { mr: !!(a.help && a.help.mr), rbi: !!(a.help && a.help.rbi), sac: !!(a.help && a.help.sac) },
    override: a.override === "yes" || a.override === "no" ? a.override : null,
    at: typeof a.at === "string" ? a.at : "",
  }));
  return {
    id: typeof g.id === "string" && g.id ? g.id : qabNewId(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(g.date || "") ? g.date : qabToday(),
    opponent: String(g.opponent || "").trim().slice(0, 80),
    goal, lineup: lineup.slice(0, 15), abs,
    teamKey: typeof g.teamKey === "string" ? g.teamKey.slice(0, 200) : "",
    chaseOn: !!g.chaseOn,   // games charted since "out of the zone" could be marked count toward chase %
  };
}

// z = 1 marks a swing at a pitch out of the zone (a chase), tapped on the at-bat review.
function qabCleanPitch(p) {
  const o = { c: p.c, b: p.b | 0, s: p.s | 0 };
  if (p.z && QAB_SWINGS.has(p.c)) o.z = 1;
  return o;
}

function qabSanitizeState(raw) {
  const s = qabNewState();
  if (!raw || typeof raw !== "object") return s;
  s.game = qabSanitizeGame(raw.game);
  if (!s.game) return s;
  const n = s.game.lineup.length;
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  s.spot = int(raw.spot, 1, n, 1);
  s.inning = int(raw.inning, 1, 30, 1);
  s.balls = int(raw.balls, 0, 3, 0);
  s.strikes = int(raw.strikes, 0, 2, 0);
  s.pitches = Array.isArray(raw.pitches) ? raw.pitches.filter(p => p && QAB_PITCH_LABEL[p.c]).map(qabCleanPitch) : [];
  if (raw.pending && QAB_END_LABEL[raw.pending.end]) {
    const p = raw.pending;
    s.pending = {
      end: p.end,
      contact: p.contact === "HH" || p.contact === "WK" ? p.contact : null,
      result: ["H", "O", "E"].includes(p.result) ? p.result : null,
      help: { mr: !!(p.help && p.help.mr), rbi: !!(p.help && p.help.rbi), sac: !!(p.help && p.help.sac) },
      override: p.override === "yes" || p.override === "no" ? p.override : null,
    };
  }
  s.last = typeof raw.last === "string" ? raw.last : "";
  s.history = Array.isArray(raw.history) ? raw.history.filter(h => typeof h === "string").slice(-QAB_MAX_HISTORY) : [];
  s.dirty = !!raw.dirty;
  return s;
}

function qabRemember(st) {
  const copy = Object.assign({}, st);
  delete copy.history;
  st.history.push(JSON.stringify(copy));
  if (st.history.length > QAB_MAX_HISTORY) st.history.splice(0, st.history.length - QAB_MAX_HISTORY);
}

function qabUndo(st) {
  if (!st.history.length) return false;
  const prev = JSON.parse(st.history.pop());
  const keep = st.history;
  const next = qabSanitizeState(prev);
  Object.keys(st).forEach(k => { delete st[k]; });
  Object.assign(st, next);
  st.history = keep;
  st.dirty = true; // an undone at-bat must disappear from the cloud copy too
  return true;
}

function qabSpotName(st, spot) {
  const n = st.game.lineup[spot - 1];
  return n && n.trim() ? n.trim() : `Spot ${spot}`;
}

function qabStartGame(st, opts) {
  const lineup = (opts.lineup || []).map(n => String(n || "").trim());
  st.game = qabSanitizeGame({ id: qabNewId(), date: opts.date, opponent: opts.opponent, goal: opts.goal, lineup, abs: [], teamKey: opts.teamKey || "", chaseOn: true });
  st.spot = 1; st.inning = 1; st.balls = 0; st.strikes = 0; st.pitches = []; st.pending = null;
  st.history = []; st.last = "Game started — first hitter up"; st.dirty = true;
}

function qabLogPitch(st, code) {
  if (!st.game || st.pending || !QAB_PITCH_LABEL[code]) return false;
  qabRemember(st);
  st.pitches.push({ c: code, b: st.balls, s: st.strikes });
  let end = null;
  if (code === "B") { st.balls++; if (st.balls >= 4) end = "BB"; }
  else if (code === "CS" || code === "SS") { st.strikes++; if (st.strikes >= 3) end = code === "CS" ? "KL" : "K"; }
  else if (code === "F") { if (st.strikes < 2) st.strikes++; }
  else if (code === "IP") end = "IP";
  else if (code === "HBP") end = "HBP";
  st.last = QAB_PITCH_LABEL[code];
  if (end) {
    st.pending = { end, contact: null, result: null, help: { mr: false, rbi: false, sac: false }, override: null };
    st.last = QAB_END_LABEL[end];
  }
  return true;
}

// The at-bat as it stands (used for the live verdict and when saving).
function qabDraftAb(st) {
  const p = st.pending || {};
  return {
    spot: st.spot, name: qabSpotName(st, st.spot), inning: st.inning,
    pitches: st.pitches.slice(), end: p.end, contact: p.contact, result: p.result,
    help: Object.assign({ mr: false, rbi: false, sac: false }, p.help), override: p.override,
  };
}

function qabSaveAb(st) {
  if (!st.pending) return { ok: false, msg: "The at-bat isn't over yet." };
  if (st.pending.end === "IP" && !st.pending.contact) return { ok: false, msg: "Pick Hard hit or Weak contact first." };
  qabRemember(st);
  const ab = qabDraftAb(st);
  ab.id = qabNewId();
  ab.at = new Date().toISOString();
  st.game.abs.push(ab);
  const verdict = qabIsQuality(ab) ? "quality at-bat ✓" : "not a QAB";
  st.last = `${ab.name}: ${QAB_END_LABEL[ab.end].toLowerCase()} — ${verdict}`;
  st.pending = null; st.pitches = []; st.balls = 0; st.strikes = 0;
  st.spot = (st.spot % st.game.lineup.length) + 1;
  st.dirty = true;
  return { ok: true };
}

/* ===================== numbers ===================== */

function qabTally(abs) {
  const total = abs.length;
  const quality = abs.filter(qabIsQuality).length;
  return { total, quality, pct: qabPct(quality, total) };
}

// Hitters in the order they first batted, with their at-bats. Subs get their own row.
function qabHitterRows(game) {
  const rows = [];
  const byKey = {};
  game.lineup.forEach((n, i) => {
    const name = n && n.trim() ? n.trim() : "";
    if (!name) return;
    const k = qabNameKey(name);
    if (!byKey[k]) { byKey[k] = { name, spot: i + 1, abs: [] }; rows.push(byKey[k]); }
  });
  game.abs.forEach(ab => {
    const name = ab.name || `Spot ${ab.spot}`;
    const k = qabNameKey(name);
    if (!byKey[k]) { byKey[k] = { name, spot: ab.spot, abs: [] }; rows.push(byKey[k]); }
    byKey[k].abs.push(ab);
  });
  rows.sort((a, b) => a.spot - b.spot);
  return rows;
}

// Season numbers from every charted game. `games` = [{ id, date, opponent, abs }].
function qabSeason(games) {
  const hitters = {};
  games.forEach(g => (g.abs || []).forEach(ab => {
    const k = qabNameKey(ab.name);
    if (!k) return;
    if (!hitters[k]) hitters[k] = { name: ab.name, total: 0, quality: 0 };
    hitters[k].total++;
    if (qabIsQuality(ab)) hitters[k].quality++;
  }));
  Object.values(hitters).forEach(h => { h.pct = qabPct(h.quality, h.total); });
  const trend = games.filter(g => (g.abs || []).length)
    .slice().sort((a, b) => (a.date || "").localeCompare(b.date || "") || String(a.id).localeCompare(String(b.id)))
    .slice(-QAB_TREND_GAMES)
    .map(g => Object.assign({ id: g.id, date: g.date, opponent: g.opponent }, qabTally(g.abs)));
  const all = games.flatMap(g => g.abs || []);
  return { hitters, trend, team: qabTally(all) };
}

function qabReasonCounts(abs) {
  const c = { HH: 0, WALK: 0, HELP: 0, "2K": 0, "6P": 0 };
  abs.filter(qabIsQuality).forEach(ab => {
    const r = qabReasons(ab);
    if (r.includes("HH")) c.HH++;
    if (r.includes("BB") || r.includes("HBP")) c.WALK++;
    if (r.includes("RBI") || r.includes("SAC") || r.includes("MR")) c.HELP++;
    if (r.includes("2K")) c["2K"]++;
    if (r.includes("6P")) c["6P"]++;
  });
  return c;
}

/* ===================== names from imported games ===================== */

// Every team that appears in the games imported under any of your teams (or ones shared
// with you). key = "<team record id>::<team name as GameChanger wrote it>".
function qabTeamOptions() {
  if (typeof state === "undefined" || !state || !state.opponents) return [];
  const out = [];
  Object.values(state.opponents).forEach(opp => {
    const counts = {};
    (opp.gameLogs || []).forEach(g => {
      new Set((g.events || []).map(e => e.team).filter(t => t && t !== "Unknown")).forEach(t => { counts[t] = (counts[t] || 0) + 1; });
    });
    Object.keys(counts).forEach(team => out.push({
      key: `${opp.id}::${team}`, team, games: counts[team],
      label: `${team}${opp.name && opp.name.trim().toLowerCase() !== team.trim().toLowerCase() ? ` — in ${opp.name}` : ""} (${counts[team]} game${counts[team] === 1 ? "" : "s"})`,
    }));
  });
  return out.sort((a, b) => a.team.localeCompare(b.team) || a.label.localeCompare(b.label));
}

// That team's hitters: `order` = batting order from their most recent imported game (read
// until the lineup turns over), `roster` = everyone who batted for them, most PAs first.
function qabTeamRoster(key) {
  const empty = { order: [], roster: [] };
  if (!key || typeof state === "undefined" || !state || !state.opponents) return empty;
  const cut = key.indexOf("::");
  if (cut < 0) return empty;
  const opp = state.opponents[key.slice(0, cut)];
  const team = key.slice(cut + 2);
  if (!opp) return empty;
  const games = (opp.gameLogs || []).filter(g => (g.events || []).some(e => e.team === team));
  if (!games.length) return empty;
  const pa = {};
  games.forEach(g => g.events.forEach(e => { if (e.team === team && e.batter) pa[e.batter] = (pa[e.batter] || 0) + 1; }));
  const newest = games.slice().sort((a, b) =>
    (b.gameDate || "").localeCompare(a.gameDate || "") || String(b.processedAt || "").localeCompare(String(a.processedAt || "")))[0];
  const order = [];
  for (const e of newest.events) {
    if (e.team !== team || !e.batter) continue;
    if (order.includes(e.batter)) break; // back to the top of the order
    order.push(e.batter);
    if (order.length >= 15) break;
  }
  const roster = Object.keys(pa).map(name => ({ name, pa: pa[name] })).sort((a, b) => b.pa - a.pa || a.name.localeCompare(b.name));
  return { order, roster, gameDate: newest.gameDate || "" };
}

// A typed name that matches an imported hitter (ignoring case and extra spaces) takes the
// imported spelling, so season numbers and the report line up with the scouting data.
function qabCanonicalName(roster, typed) {
  const clean = String(typed || "").trim().replace(/\s+/g, " ");
  const hit = (roster || []).find(r => r.name.trim().toLowerCase() === clean.toLowerCase());
  return hit ? hit.name : clean;
}

function qabLineupRowsHtml(names, n) {
  return Array.from({ length: n }, (_, i) => `
    <div class="gd-slot">
      <span class="gd-slotnum">${i + 1}</span>
      <input type="text" list="qabPlayerList" data-qab-lineup="${i}" maxlength="40" placeholder="Hitter batting ${qabOrdinal(i + 1)}" value="${qabEsc(names[i] || "")}" autocomplete="off" autocapitalize="words" spellcheck="false" />
    </div>`).join("");
}

function qabChipsHtml(roster, lineup) {
  if (!roster.length) return "";
  const used = new Set(lineup.map(n => n.trim().toLowerCase()).filter(Boolean));
  const left = roster.filter(r => !used.has(r.name.trim().toLowerCase()));
  return left.length
    ? left.map(r => `<button class="gd-chip" data-qab="place" data-name="${qabEsc(r.name)}">${qabEsc(r.name)}<small>${r.pa} PA</small></button>`).join("")
    : `<span class="hint">Everyone from this team is already in the lineup.</span>`;
}

/* ===================== live screen ===================== */

function qabRenderActions(st, ui) {
  if (!st.game) return "";
  return `
    <button class="gd-btn small" data-qab="undo"${st.history.length ? "" : " disabled"}>↶ Undo</button>
    <button class="gd-btn small" data-qab="report">Report</button>`;
}

function qabRenderSetup(st, ui, ctx) {
  const teams = qabTeamOptions();
  const teamKey = teams.some(t => t.key === ctx.teamKey) ? ctx.teamKey : "";
  const tr = qabTeamRoster(teamKey);
  let last = ctx.lastLineup && ctx.lastLineup.some(Boolean) ? ctx.lastLineup : [];
  let lineupNote = last.length ? " (from your last game — change anything)" : "";
  if (!last.length && tr.order.length) { last = tr.order; lineupNote = " (their latest batting order — change anything)"; }
  const n = Math.max(9, last.length);
  const rows = qabLineupRowsHtml(last, n);
  const teamPicker = teams.length ? `
      <div class="qab-setup-row">
        <label class="qab-teampick">Pull names from a team
          <select id="qabTeam">
            <option value="">— type names yourself —</option>
            ${teams.map(t => `<option value="${qabEsc(t.key)}"${t.key === teamKey ? " selected" : ""}>${qabEsc(t.label)}</option>`).join("")}
          </select>
        </label>
      </div>` : `<p class="hint" style="margin:6px 0 0;">Import games on the Import Game Log tab and your hitters' names will show up here to pick from.</p>`;

  const past = (ctx.games || []).filter(g => (g.abs || []).length)
    .slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const pastHtml = past.length
    ? `<div class="scroll-table"><table class="data-table qab-past">
        <thead><tr><th>Date</th><th>Opponent</th><th>QABs</th><th></th></tr></thead>
        <tbody>${past.map(g => {
          const t = qabTally(g.abs);
          return `<tr><td>${qabEsc(qabFmtDate(g.date))}</td><td>${qabEsc(g.opponent || "—")}</td>
            <td>${t.quality} of ${t.total} · ${t.pct}%</td>
            <td class="qab-past-btns"><button class="btn small" data-qab="past-report" data-id="${qabEsc(g.id)}">Report</button>
            <button class="btn small danger" data-qab="past-delete" data-id="${qabEsc(g.id)}">Delete</button></td></tr>`;
        }).join("")}</tbody></table></div>`
    : `<p class="hint">No charted games yet. Your season numbers build up as you chart games here.</p>`;

  return `
    <div class="qab-setup">
      ${ui.msg ? `<div class="gd-msg">${qabEsc(ui.msg)}</div>` : ""}
      <h2 style="margin:4px 0 2px;">Quality At-Bats — new game</h2>
      <p class="hint" style="margin:0 0 10px;">Put in today's lineup, then tap every pitch to our hitters. A quality at-bat is a
        <strong>hard-hit ball</strong>, a <strong>walk or HBP</strong>, an <strong>RBI, sacrifice or moved runner</strong>,
        <strong>3+ pitches seen with 2 strikes</strong>, or <strong>6+ pitches</strong>. The last two count themselves.</p>
      <div class="qab-setup-row">
        <label>Opponent<input type="text" id="qabOpp" maxlength="80" value="${qabEsc(ctx.defaultOpponent || "")}" placeholder="Who we're playing" /></label>
        <label>Date<input type="date" id="qabDate" value="${qabToday()}" /></label>
        <label>Team goal %<input type="number" id="qabGoal" min="1" max="100" value="${ctx.goal || QAB_DEFAULT_GOAL}" /></label>
      </div>
      ${teamPicker}
      <div class="gd-chips-label" id="qabLineupLabel">OUR LINEUP${lineupNote}</div>
      <div class="gd-slots" id="qabLineup">${rows}</div>
      <datalist id="qabPlayerList">${tr.roster.map(r => `<option value="${qabEsc(r.name)}"></option>`).join("")}</datalist>
      <div class="gd-chips-label" id="qabChipsLabel"${tr.roster.length ? "" : ' style="display:none"'}>TAP A HITTER TO ADD THEM</div>
      <div class="gd-chips" id="qabChips">${qabChipsHtml(tr.roster, last)}</div>
      <div class="gd-row">
        <button class="gd-btn small" data-qab="add-spot">+ Add a spot</button>
        <button class="gd-btn small" data-qab="clear-lineup">Clear names</button>
        <button class="gd-btn primary big" data-qab="start">Start charting</button>
      </div>
      <div class="qab-cards-cta">
        <div><strong>Hitter report cards</strong><div class="hint" style="margin:0;">A one-page season trend for each hitter — QAB %, contact and chase. Print one and hand it to the player.</div></div>
        <button class="gd-btn small" data-qab="hc-cards">Open</button>
      </div>
      <h3 style="margin:18px 0 6px;">Games charted this season</h3>
      ${ctx.loading ? `<p class="hint">Loading your games…</p>` : pastHtml}
      ${ctx.loadError ? `<p class="hint">${qabEsc(ctx.loadError)}</p>` : ""}
    </div>`;
}

function qabCircle(ab, small) {
  const q = qabIsQuality(ab);
  const code = qabMainCode(ab);
  return `<span class="qab-dot${q ? " on" : ""}${small ? " sm" : ""}" title="${qabEsc(QAB_END_LABEL[ab.end])}${q ? " — quality" : ""}">${q ? qabEsc(code) : ""}</span>`;
}

function qabRenderStrip(st) {
  const g = st.game;
  return `<div class="qab-strip">${g.lineup.map((n, i) => {
    const spot = i + 1;
    const mine = g.abs.filter(a => a.spot === spot);
    const t = qabTally(mine);
    const cur = spot === st.spot;
    return `<button class="qab-chip${cur ? " current" : ""}" data-qab="goto" data-spot="${spot}" aria-label="Batting ${qabOrdinal(spot)}: ${qabEsc(qabSpotName(st, spot))}">
      <span class="n">${spot}</span><span class="nm">${qabEsc(qabSpotName(st, spot))}</span>
      <span class="res">${mine.length ? `${t.quality}/${t.total}` : "&nbsp;"}</span></button>`;
  }).join("")}</div>`;
}

function qabToggle(action, on, label, extra) {
  return `<button class="qab-opt${on ? " on" : ""}" data-qab="${action}"${extra || ""} aria-pressed="${on ? "true" : "false"}">${qabEsc(label)}</button>`;
}

function qabRenderReview(st, ui) {
  const p = st.pending;
  const ab = qabDraftAb(st);
  const reasons = qabReasons(ab);
  const q = qabIsQuality(ab);
  const autoQ = reasons.length > 0;
  const isIP = p.end === "IP";
  const isK = p.end === "K" || p.end === "KL";

  const contact = isIP ? `
    <div class="qab-q">
      <div class="qab-q-l">IN PLAY — HOW WAS THE CONTACT?</div>
      <div class="qab-opts two">
        ${qabToggle("contact", p.contact === "HH", "Hard hit", ' data-v="HH"')}
        ${qabToggle("contact", p.contact === "WK", "Weak contact", ' data-v="WK"')}
      </div>
    </div>
    <div class="qab-q">
      <div class="qab-q-l">RESULT</div>
      <div class="qab-opts three">
        ${qabToggle("result", p.result === "H", "Hit", ' data-v="H"')}
        ${qabToggle("result", p.result === "O", "Out", ' data-v="O"')}
        ${qabToggle("result", p.result === "E", "Error / FC", ' data-v="E"')}
      </div>
    </div>` : "";

  const help = isK ? "" : `
    <div class="qab-q">
      <div class="qab-q-l">DID IT HELP THE TEAM? (optional)</div>
      <div class="qab-opts three">
        ${qabToggle("help", p.help.mr, "Moved runner", ' data-v="mr"')}
        ${qabToggle("help", p.help.rbi, "RBI", ' data-v="rbi"')}
        ${isIP ? qabToggle("help", p.help.sac, "Sac bunt / fly", ' data-v="sac"') : ""}
      </div>
    </div>`;

  const swings = st.pitches.map((pt, i) => ({ pt, i })).filter(x => QAB_SWINGS.has(x.pt.c));
  const chase = swings.length && st.game.chaseOn ? `
    <div class="qab-q">
      <div class="qab-q-l">ANY SWINGS OUT OF THE ZONE? (optional · tap the chases)</div>
      <div class="qab-opts qab-chase">
        ${swings.map(x => qabToggle("chase", !!x.pt.z, `#${x.i + 1} ${QAB_PITCH_LABEL[x.pt.c]} (${x.pt.b}-${x.pt.s})`, ` data-i="${x.i}"`)).join("")}
      </div>
    </div>` : "";

  const chips = reasons.length
    ? reasons.map(r => `<span class="qab-why${r === "2K" || r === "6P" ? " auto" : ""}">${qabEsc(QAB_REASON_LABEL[r])}${r === "2K" || r === "6P" ? " · auto" : ""}</span>`).join("")
    : `<span class="qab-why none">No quality box checked</span>`;
  const callNote = p.override ? `<div class="qab-verdict-note">Coach's call — the rules alone say ${autoQ ? "it IS a QAB" : "it's NOT a QAB"}.</div>` : "";

  return `
    <div class="qab-review">
      <div class="qab-review-head">
        <div><div class="qab-q-l">AT-BAT OVER</div><div class="qab-review-end">${qabEsc(QAB_END_LABEL[p.end])}</div></div>
        <div class="qab-review-pc">${st.pitches.length} pitch${st.pitches.length === 1 ? "" : "es"}</div>
      </div>
      ${contact}${chase}${help}
      <div class="qab-verdict${q ? " yes" : " no"}">
        <div class="qab-verdict-top"><span>${q ? "QUALITY AT-BAT ✓" : "NOT A QUALITY AT-BAT"}</span>
          <span class="qab-verdict-n">${reasons.length ? `${reasons.length} way${reasons.length === 1 ? "" : "s"}` : ""}</span></div>
        <div class="qab-whys">${chips}</div>
        ${callNote}
        <div class="qab-opts three qab-call">
          ${qabToggle("override", !p.override, "Use the rules", ' data-v=""')}
          ${qabToggle("override", p.override === "yes", "Count it", ' data-v="yes"')}
          ${qabToggle("override", p.override === "no", "Don't count", ' data-v="no"')}
        </div>
      </div>
      <button class="qab-save" data-qab="save">Save at-bat → next hitter</button>
      <p class="hint" style="margin:6px 2px 0;">Wrong pitch? Undo (top) takes the last tap back.</p>
    </div>`;
}

function qabRenderPad(st) {
  return `
    <div class="qab-pad">
      ${QAB_PITCHES.map(p => `<button class="gd-res pm-res ${p.cls} qab-pitch" data-qab="pitch" data-code="${p.code}">${qabEsc(p.label)}</button>`).join("")}
    </div>
    <div class="qab-padrow">
      <button class="gd-btn small" data-qab="spot-prev">◀ Prev hitter</button>
      <button class="gd-btn small" data-qab="rename">Sub / rename</button>
      <button class="gd-btn small" data-qab="spot-next">Skip ▶</button>
    </div>`;
}

function qabRenderLive(st, ui) {
  const g = st.game;
  const today = qabTally(g.abs);
  const inning = qabTally(g.abs.filter(a => a.inning === st.inning));
  const pitchesThisAb = st.pitches.length;
  const twoK = st.pitches.filter(p => p.s === 2).length;
  const progress = [];
  if (pitchesThisAb) progress.push(`${pitchesThisAb} pitch${pitchesThisAb === 1 ? "" : "es"}`);
  if (twoK) progress.push(`${twoK} with 2 strikes`);
  const pct = today.pct == null ? 0 : today.pct;

  return `
    <div class="qab-root">
      ${ui.msg ? `<div class="gd-msg">${qabEsc(ui.msg)}</div>` : ""}
      <div class="qab-head">
        <div class="qab-head-l">
          <div class="qab-k">QUALITY AT-BATS · INNING ${st.inning}</div>
          <div class="qab-title">vs. ${qabEsc(g.opponent || "Opponent")}</div>
        </div>
        <button class="gd-btn small light" data-qab="next-inning">Next inning ▶</button>
      </div>
      ${qabRenderStrip(st)}
      <div class="qab-hitter">
        <div>
          <div class="qab-k">UP NOW · BATTING ${qabOrdinal(st.spot).toUpperCase()}</div>
          <div class="qab-name">${qabEsc(qabSpotName(st, st.spot))}</div>
        </div>
        <div class="qab-count">
          <div class="qab-k">COUNT</div>
          <div class="qab-count-v">${st.balls}-${st.strikes}</div>
          <div class="qab-count-s">${progress.join(" · ") || "first pitch"}</div>
        </div>
      </div>
      ${st.pending ? qabRenderReview(st, ui) : qabRenderPad(st)}
      ${st.last ? `<div class="qab-last">Last: ${qabEsc(st.last)}</div>` : ""}
      <div class="qab-bar">
        <div class="qab-bar-top"><span class="qab-k">OUR QABs TODAY</span>
          <span class="qab-bar-v">${today.quality} of ${today.total}${today.total ? ` · ${today.pct}%` : ""}</span></div>
        <div class="qab-meter" role="img" aria-label="${today.pct == null ? "No at-bats yet" : today.pct + "% quality at-bats"}, goal ${g.goal}%">
          <div class="qab-meter-fill${today.pct != null && today.pct >= g.goal ? " met" : ""}" style="width:${Math.min(100, pct)}%"></div>
          <div class="qab-meter-goal" style="left:${g.goal}%"></div>
        </div>
        <div class="qab-bar-foot"><span>Goal ${g.goal}% (the black line)</span><span>This inning: ${inning.quality} of ${inning.total}</span></div>
        <div class="qab-sync">${qabEsc(ui.sync || "")}</div>
      </div>
      <div class="gd-row qab-endrow">
        <button class="gd-btn small" data-qab="edit-lineup">Edit lineup</button>
        <button class="gd-btn small" data-qab="hc-cards">Hitter cards</button>
        <button class="gd-btn small danger" data-qab="finish">Finish game</button>
      </div>
    </div>`;
}

/* ===================== the report (screen + print) ===================== */

function qabReportHtml(game, season) {
  const rows = qabHitterRows(game).filter(r => r.abs.length || r.name);
  const today = qabTally(game.abs);
  const met = today.pct != null && today.pct >= game.goal;
  const maxAbs = Math.max(4, ...rows.map(r => r.abs.length));
  const dot = maxAbs > 6 ? " sm" : "";

  const rowHtml = rows.map((r, i) => {
    const t = qabTally(r.abs);
    const s = season.hitters[qabNameKey(r.name)];
    return `<div class="qr-row">
      <span class="qr-n">${r.spot}</span><span class="qr-name">${qabEsc(r.name)}</span>
      <span class="qr-dots">${r.abs.map(ab => qabCircle(ab, !!dot)).join("") || `<span class="qr-none">no at-bats</span>`}</span>
      <span class="qr-c qr-today">${r.abs.length ? `${t.quality}/${t.total}` : "—"}</span>
      <span class="qr-c">${s && s.pct != null ? s.pct + "%" : "—"}</span></div>`;
  }).join("");

  const counts = qabReasonCounts(game.abs);
  const bars = [["Hard hit", counts.HH], ["Walk / HBP", counts.WALK], ["Moved runner / RBI / Sac", counts.HELP], ["Battled, 2 strikes", counts["2K"]], ["6+ pitches", counts["6P"]]];
  const maxBar = Math.max(1, ...bars.map(b => b[1]));
  const barsHtml = bars.map(([l, v]) => `<span>${l}</span><span class="qr-track"><span class="qr-fill" style="width:${Math.round((v / maxBar) * 100)}%"></span></span><b>${v}</b>`).join("");

  const trend = season.trend;
  const trendHtml = trend.length ? `
    <div class="qr-trend">
      <div class="qr-goal" style="bottom:${game.goal}%"></div>
      ${trend.map(t => `<div class="qr-col" title="${qabEsc(qabFmtDate(t.date))} vs ${qabEsc(t.opponent)}">
        <span class="qr-col-bar${t.pct >= game.goal ? " met" : ""}${t.id === game.id ? " me" : ""}" style="height:${t.pct}%"></span>
        <span class="qr-col-v${t.id === game.id ? " me" : ""}" style="bottom:calc(${t.pct}% + 2px)">${t.pct}</span></div>`).join("")}
    </div>
    <div class="qr-small">Dashed line = goal ${game.goal}% · red = met it · outlined = this game</div>` : `<div class="qr-small">Chart more games to see a trend.</div>`;

  const leaders = Object.values(season.hitters).filter(h => h.total >= QAB_LEADER_MIN)
    .sort((a, b) => b.pct - a.pct || b.total - a.total).slice(0, 5);
  const leadersHtml = leaders.length
    ? leaders.map((h, i) => `<div class="qr-lead"><span><b>${i + 1}.</b> ${qabEsc(h.name)}</span><span><b>${h.pct}%</b> <span class="qr-small">(${h.quality}/${h.total})</span></span></div>`).join("")
    : `<div class="qr-small">Hitters show here after ${QAB_LEADER_MIN} charted at-bats.</div>`;

  return `
  <div class="qr">
    <div class="qr-head">
      <div>
        <div class="qr-kicker">DUNCAN DEMONS · QUALITY AT-BATS</div>
        <div class="qr-title">vs. ${qabEsc(game.opponent || "Opponent")} · ${qabEsc(qabFmtDate(game.date))}</div>
      </div>
      <div class="qr-head-r">
        <div class="qr-head-sub"><div>${today.quality} of ${today.total} at-bats</div><div>Team goal: ${game.goal}%</div></div>
        <div class="qr-badge${met ? "" : " below"}"><div class="qr-badge-v">${today.pct == null ? "—" : today.pct + "%"}</div><div class="qr-badge-l">${today.total ? (met ? "GOAL MET" : "BELOW GOAL") : "NO AT-BATS"}</div></div>
      </div>
    </div>
    <div class="qr-body">
      <div class="qr-table">
        <div class="qr-row qr-th"><span class="qr-n">#</span><span class="qr-name">HITTER</span><span class="qr-dots">EACH AT-BAT (filled = quality)</span><span class="qr-c">TODAY</span><span class="qr-c">SEASON</span></div>
        ${rowHtml}
      </div>
      <div class="qr-side">
        <div class="qr-sec"><div class="qr-sec-h">HOW WE EARNED THEM</div><div class="qr-bars">${barsHtml}</div></div>
        <div class="qr-sec"><div class="qr-sec-h">TEAM QAB% · LAST ${Math.min(QAB_TREND_GAMES, Math.max(trend.length, 1))} GAME${trend.length === 1 ? "" : "S"}</div>${trendHtml}</div>
        <div class="qr-sec"><div class="qr-sec-h">SEASON QAB LEADERS</div>${leadersHtml}</div>
      </div>
    </div>
    <div class="qr-legend">
      <span><b>HH</b> hard hit</span><span><b>BB / HBP</b> walk, hit by pitch</span>
      <span><b>RBI / SAC / MR</b> drove one in, sacrifice, moved a runner</span>
      <span><b>2K</b> 3+ pitches with 2 strikes</span><span><b>6P</b> 6+ pitch at-bat</span>
      <span>Each circle shows its main reason — an at-bat can count more than one way.</span>
    </div>
  </div>`;
}

// Styles for the report; used on screen (scoped under .qr) and in the print window.
const QAB_REPORT_CSS = `
.qr{color:#1c2733;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;gap:12px;}
.qr-head{background:#000;color:#fff;border-radius:10px;padding:10px 16px;display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;}
.qr-kicker{font-size:11px;letter-spacing:.12em;color:#d5dce2;}
.qr-title{font-size:22px;font-weight:900;}
.qr-head-r{display:flex;align-items:center;gap:12px;}
.qr-head-sub{font-size:12px;color:#d5dce2;text-align:right;}
.qr-badge{background:#b3352c;border-radius:10px;padding:5px 12px;text-align:center;}
.qr-badge.below{background:#4a5560;}
.qr-badge-v{font-size:30px;font-weight:900;line-height:1;}
.qr-badge-l{font-size:10px;letter-spacing:.08em;font-weight:700;}
.qr-body{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;}
.qr-table{flex:1 1 520px;min-width:0;border:1.5px solid #1c2733;border-radius:10px;overflow:hidden;}
.qr-row{display:grid;grid-template-columns:26px minmax(90px,130px) 1fr 56px 60px;gap:8px;padding:5px 10px;align-items:center;border-bottom:1px solid #d8dee3;min-height:46px;box-sizing:border-box;}
.qr-row:last-child{border-bottom:0;}
.qr-th{background:#1c2733;color:#fff;font-size:11px;font-weight:800;letter-spacing:.06em;min-height:0;padding:7px 10px;}
.qr-n{font-size:18px;font-weight:900;text-align:center;}
.qr-th .qr-n{font-size:11px;}
.qr-name{font-size:15px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.qr-th .qr-name{font-size:11px;}
.qr-dots{display:flex;gap:6px;flex-wrap:wrap;}
.qr-c{text-align:center;font-size:14px;}
.qr-today{font-weight:800;font-size:15px;}
.qr-none{font-size:12px;color:#5c6b78;}
.qab-dot{width:36px;height:36px;border-radius:50%;border:2px solid #9aa5ae;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;flex:0 0 auto;}
.qab-dot.on{background:#b3352c;border-color:#b3352c;color:#fff;}
.qab-dot.sm{width:28px;height:28px;font-size:9px;}
.qr-side{flex:0 1 300px;min-width:240px;display:flex;flex-direction:column;gap:12px;}
.qr-sec{display:flex;flex-direction:column;gap:6px;}
.qr-sec + .qr-sec{border-top:1.5px solid #1c2733;padding-top:10px;}
.qr-sec-h{font-size:12px;font-weight:900;letter-spacing:.08em;}
.qr-bars{display:grid;grid-template-columns:auto 1fr 22px;gap:6px 8px;align-items:center;font-size:12.5px;}
.qr-track{height:13px;background:#eef0f2;border-radius:3px;overflow:hidden;}
.qr-fill{display:block;height:13px;background:#b3352c;}
.qr-trend{position:relative;height:110px;display:flex;align-items:flex-end;justify-content:center;gap:6px;margin-top:18px;border-bottom:1px solid #9aa5ae;}
.qr-goal{position:absolute;left:0;right:0;border-top:2px dashed #1c2733;}
.qr-goal span{position:absolute;right:0;top:-16px;font-size:10px;font-weight:700;background:#fff;padding:0 3px;}
.qr-col{position:relative;flex:1 1 0;max-width:34px;height:100%;display:flex;align-items:flex-end;}
.qr-col-v{position:absolute;left:0;right:0;text-align:center;font-size:10px;}
.qr-col-v.me{font-weight:800;}
.qr-col-bar{width:100%;background:#9aa5ae;border-radius:3px 3px 0 0;min-height:2px;box-sizing:border-box;}
.qr-col-bar.met{background:#b3352c;}
.qr-col-bar.me{border:2px solid #1c2733;}
.qr-small{font-size:11px;color:#5c6b78;}
.qr-lead{display:flex;justify-content:space-between;font-size:13.5px;}
.qr-legend{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:11px;color:#5c6b78;}
.qr-legend b{color:#1c2733;}
`;

function qabPrintDocument(game, season) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />
<title>QAB Report — ${qabEsc(game.opponent || "Opponent")} ${qabEsc(game.date)}</title>
<style>
@page{size:letter landscape;margin:.4in;}
body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
${QAB_REPORT_CSS}
.qr-body{flex-wrap:nowrap;}
.qr-side{flex:0 0 290px;}
</style></head><body>${qabReportHtml(game, season)}</body></html>`;
}

/* ===================== wiring ===================== */

let qabState = null;
let qabUi = { msg: "", sync: "", view: "live", reportId: "" }; // view: "live" | "setup-edit" | "report"
let qabCloud = { loaded: false, loading: false, error: "", games: [] }; // this account's charted games
let qabSyncing = false;
let qabStateFor = "";   // which account's device copy qabState is

function qabStorageKey() { return "diamond-qab:" + (typeof scoutUser !== "undefined" && scoutUser ? scoutUser.id : "local"); }
function qabPrefsKey() { return "diamond-qab-prefs:" + (typeof scoutUser !== "undefined" && scoutUser ? scoutUser.id : "local"); }

function qabLoadLocal() {
  try { return qabSanitizeState(JSON.parse(localStorage.getItem(qabStorageKey()))); }
  catch (e) { return qabNewState(); }
}
function qabSaveLocal() {
  try { localStorage.setItem(qabStorageKey(), JSON.stringify(qabState)); }
  catch (e) { qabUi.msg = "Couldn't save on this device (private browsing?). Charting still works, but a reload would lose it."; }
}
function qabPrefs() {
  try { return JSON.parse(localStorage.getItem(qabPrefsKey())) || {}; } catch (e) { return {}; }
}
function qabSetPrefs(p) {
  try { localStorage.setItem(qabPrefsKey(), JSON.stringify(Object.assign(qabPrefs(), p))); } catch (e) { /* convenience */ }
}

// Every game for season numbers: the cloud copies, with this device's live game in place of its cloud copy.
function qabAllGames() {
  const games = qabCloud.games.filter(g => !(qabState && qabState.game && g.id === qabState.game.id));
  if (qabState && qabState.game) games.push(qabState.game);
  return games;
}

async function qabLoadCloud() {
  if (qabCloud.loading || typeof scoutQabList !== "function") return;
  qabCloud.loading = true; qabCloud.error = "";
  try {
    qabCloud.games = (await scoutQabList()).map(qabSanitizeGame).filter(Boolean);
    qabCloud.loaded = true;
  } catch (err) {
    qabCloud.error = "Couldn't load your past games — check your connection. Charting still works.";
  }
  qabCloud.loading = false;
  renderQab();
}

async function qabSync() {
  if (qabSyncing || !qabState || !qabState.game || !qabState.dirty || typeof scoutQabSave !== "function") return;
  qabSyncing = true;
  const game = JSON.parse(JSON.stringify(qabState.game));
  try {
    await scoutQabSave(game);
    // Only clear the flag if nothing changed while the upload was in flight.
    if (qabState.game && JSON.stringify(qabState.game) === JSON.stringify(game)) qabState.dirty = false;
    const i = qabCloud.games.findIndex(g => g.id === game.id);
    if (i === -1) qabCloud.games.push(game); else qabCloud.games[i] = game;
    qabUi.sync = "Saved to your account ✓";
    qabSaveLocal();
  } catch (err) {
    qabUi.sync = "Saved on this device — it will upload when you have signal.";
  }
  qabSyncing = false;
  renderQab();
  if (qabState && qabState.dirty && qabUi.sync.startsWith("Saved to")) qabSync(); // changed mid-upload
}

function renderQab() {
  const holder = document.getElementById("qabHolder");
  if (!holder) return;
  if (!qabState) qabState = qabLoadLocal();
  const actions = document.getElementById("qabActions");
  const st = qabState;

  if (qabUi.view === "cards" && typeof hcRender === "function") {
    hcRender(holder, actions, qabAllGames());
    return;
  }

  if (qabUi.view === "report") {
    const game = qabUi.reportId ? qabAllGames().find(g => g.id === qabUi.reportId) : st.game;
    actions.innerHTML = `<button class="gd-btn small" data-qab="close-report">◀ Back</button><button class="gd-btn small primary" data-qab="print">Print</button>`;
    holder.innerHTML = game
      ? `<style>${QAB_REPORT_CSS}</style><div class="qab-report-wrap">${qabReportHtml(game, qabSeason(qabAllGames()))}</div>`
      : `<p class="hint">That game isn't available.</p>`;
    return;
  }

  if (!st.game || qabUi.view === "setup-edit") {
    actions.innerHTML = qabUi.view === "setup-edit" ? `<button class="gd-btn small" data-qab="cancel-edit">◀ Back</button>` : "";
    const prefs = qabPrefs();
    const ctx = {
      lastLineup: qabUi.view === "setup-edit" && st.game ? st.game.lineup : (prefs.lineup || []),
      goal: qabUi.view === "setup-edit" && st.game ? st.game.goal : prefs.goal,
      defaultOpponent: qabUi.view === "setup-edit" && st.game ? st.game.opponent : (typeof currentOpponent === "function" && currentOpponent() ? currentOpponent().name : ""),
      games: qabCloud.games, loading: qabCloud.loading && !qabCloud.loaded, loadError: qabCloud.error,
      teamKey: qabUi.view === "setup-edit" && st.game ? (st.game.teamKey || prefs.teamKey || "") : (prefs.teamKey || ""),
    };
    holder.innerHTML = qabRenderSetup(st, qabUi, ctx);
    if (qabUi.view === "setup-edit") {
      const startBtn = holder.querySelector('[data-qab="start"]');
      if (startBtn) { startBtn.dataset.qab = "save-lineup"; startBtn.textContent = "Save lineup"; }
      const h2 = holder.querySelector("h2");
      if (h2) h2.textContent = "Quality At-Bats — edit lineup";
      const d = holder.querySelector("#qabDate");
      if (d) d.value = st.game.date;
    }
    return;
  }

  actions.innerHTML = qabRenderActions(st, qabUi);
  holder.innerHTML = qabRenderLive(st, qabUi);
}

function qabSelectedTeam() {
  const sel = document.getElementById("qabTeam");
  return sel ? sel.value : "";
}

function qabReadLineup() {
  const roster = qabTeamRoster(qabSelectedTeam()).roster;
  return Array.from(document.querySelectorAll("[data-qab-lineup]")).map(i => qabCanonicalName(roster, i.value));
}

// Redraws the tap-to-add buttons after the lineup or the team changes (keeps what's typed).
function qabRefreshChips() {
  const roster = qabTeamRoster(qabSelectedTeam()).roster;
  const lineup = Array.from(document.querySelectorAll("[data-qab-lineup]")).map(i => i.value);
  const chips = document.getElementById("qabChips");
  if (chips) chips.innerHTML = qabChipsHtml(roster, lineup);
  const label = document.getElementById("qabChipsLabel");
  if (label) label.style.display = roster.length ? "" : "none";
  const list = document.getElementById("qabPlayerList");
  if (list) list.innerHTML = roster.map(r => `<option value="${qabEsc(r.name)}"></option>`).join("");
}

let qabLastSlot = -1; // the lineup box last tapped, so a hitter button fills that spot

function qabPickTeam() {
  const key = qabSelectedTeam();
  qabSetPrefs({ teamKey: key });
  const tr = qabTeamRoster(key);
  if (tr.order.length) {
    const current = Array.from(document.querySelectorAll("[data-qab-lineup]")).map(i => i.value.trim());
    if (!current.some(Boolean) || confirm(`Replace the lineup with ${key.slice(key.indexOf("::") + 2)}'s batting order from their latest game${tr.gameDate ? ` (${qabFmtDate(tr.gameDate)})` : ""}?\n\nCancel keeps your lineup — you can still tap hitters below to add them.`)) {
      document.getElementById("qabLineup").innerHTML = qabLineupRowsHtml(tr.order, Math.max(9, tr.order.length));
      const label = document.getElementById("qabLineupLabel");
      if (label) label.textContent = "OUR LINEUP (their latest batting order — change anything)";
    }
  }
  qabRefreshChips();
}

function qabPlaceName(name) {
  const inputs = Array.from(document.querySelectorAll("[data-qab-lineup]"));
  let target = inputs[qabLastSlot] && !inputs[qabLastSlot].value.trim() ? inputs[qabLastSlot] : inputs.find(i => !i.value.trim());
  if (!target) {
    if (inputs.length >= 15) { qabUi.msg = "15 spots is the most."; return; }
    qabAction("add-spot", { focus: "no" });
    target = document.querySelector(`[data-qab-lineup="${inputs.length}"]`);
  }
  target.value = name;
  qabLastSlot = -1;
  qabRefreshChips();
}

function qabAction(action, ds) {
  const st = qabState, ui = qabUi;
  ui.msg = "";
  if (action.startsWith("hc-") && typeof hcAction === "function") {
    if (hcAction(action, ds, qabAllGames())) renderQab();
    return;
  }
  let changed = false;
  switch (action) {
    case "start": {
      const lineup = qabReadLineup();
      while (lineup.length > 1 && !lineup[lineup.length - 1]) lineup.pop();
      if (!lineup.some(Boolean)) { ui.msg = "Put at least one hitter in the lineup."; break; }
      const goal = parseInt(document.getElementById("qabGoal").value, 10);
      const opts = { lineup, opponent: document.getElementById("qabOpp").value, date: document.getElementById("qabDate").value, goal, teamKey: qabSelectedTeam() };
      qabStartGame(st, opts);
      qabSetPrefs({ lineup, goal: st.game.goal, teamKey: opts.teamKey });
      changed = true;
      break;
    }
    case "save-lineup": {
      const lineup = qabReadLineup();
      while (lineup.length > 1 && !lineup[lineup.length - 1]) lineup.pop();
      if (!lineup.some(Boolean)) { ui.msg = "Put at least one hitter in the lineup."; break; }
      qabRemember(st);
      st.game.lineup = lineup;
      st.game.opponent = document.getElementById("qabOpp").value.trim();
      const d = document.getElementById("qabDate").value;
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) st.game.date = d;
      const goal = parseInt(document.getElementById("qabGoal").value, 10);
      if (goal >= 1 && goal <= 100) st.game.goal = goal;
      st.game.teamKey = qabSelectedTeam();
      if (st.spot > lineup.length) st.spot = 1;
      qabSetPrefs({ lineup, goal: st.game.goal });
      st.dirty = true; ui.view = "live"; changed = true;
      break;
    }
    case "cancel-edit": ui.view = "live"; break;
    case "add-spot": {
      const box = document.getElementById("qabLineup");
      const n = box.querySelectorAll("[data-qab-lineup]").length;
      if (n >= 15) { ui.msg = "15 spots is the most."; break; }
      const tmp = document.createElement("div");
      tmp.innerHTML = qabLineupRowsHtml([], n + 1);
      box.appendChild(tmp.lastElementChild);
      if (ds && ds.focus !== "no") box.querySelector(`[data-qab-lineup="${n}"]`).focus();
      return;
    }
    case "clear-lineup":
      document.querySelectorAll("[data-qab-lineup]").forEach(i => { i.value = ""; });
      qabRefreshChips();
      return;
    case "place": qabPlaceName(ds.name); if (ui.msg) renderQab(); return;
    case "pitch":
      if (!qabLogPitch(st, ds.code)) ui.msg = "Finish the review below first (or Undo).";
      changed = true;
      break;
    case "contact": qabRemember(st); st.pending.contact = st.pending.contact === ds.v ? null : ds.v; changed = true; break;
    case "result": qabRemember(st); st.pending.result = st.pending.result === ds.v ? null : ds.v; changed = true; break;
    case "help": qabRemember(st); st.pending.help[ds.v] = !st.pending.help[ds.v]; changed = true; break;
    case "chase": {
      const pt = st.pitches[parseInt(ds.i, 10)];
      if (!pt || !QAB_SWINGS.has(pt.c)) break;
      qabRemember(st);
      if (pt.z) delete pt.z; else pt.z = 1;
      changed = true;
      break;
    }
    case "override": qabRemember(st); st.pending.override = ds.v || null; changed = true; break;
    case "save": {
      const r = qabSaveAb(st);
      if (!r.ok) ui.msg = r.msg;
      changed = true;
      break;
    }
    case "undo": if (!qabUndo(st)) ui.msg = "Nothing to undo yet."; changed = true; break;
    case "goto": {
      const s = parseInt(ds.spot, 10);
      if (st.pending) { ui.msg = "Save or undo this at-bat before switching hitters."; break; }
      if (s !== st.spot) {
        if (st.pitches.length && !confirm(`Move to ${qabSpotName(st, s)}? The ${st.pitches.length} pitch(es) tapped for ${qabSpotName(st, st.spot)} will be dropped.`)) return;
        qabRemember(st); st.spot = s; st.pitches = []; st.balls = 0; st.strikes = 0; st.last = `Moved to ${qabSpotName(st, s)}`; changed = true;
      }
      break;
    }
    case "spot-prev":
    case "spot-next": {
      if (st.pending) { ui.msg = "Save or undo this at-bat first."; break; }
      if (st.pitches.length && !confirm(`Drop the ${st.pitches.length} pitch(es) tapped for ${qabSpotName(st, st.spot)}?`)) return;
      qabRemember(st);
      const n = st.game.lineup.length;
      st.spot = action === "spot-next" ? (st.spot % n) + 1 : ((st.spot - 2 + n) % n) + 1;
      st.pitches = []; st.balls = 0; st.strikes = 0;
      st.last = `Now up: ${qabSpotName(st, st.spot)}`;
      changed = true;
      break;
    }
    case "rename": {
      const name = prompt(`Who's batting ${qabOrdinal(st.spot)} now? (A sub keeps the earlier at-bats under the old name.)`, qabSpotName(st, st.spot).startsWith("Spot ") ? "" : qabSpotName(st, st.spot));
      if (name === null) return;
      if (!name.trim()) { ui.msg = "Name can't be blank."; break; }
      qabRemember(st); st.game.lineup[st.spot - 1] = name.trim().slice(0, 40); st.dirty = true; st.last = `${name.trim()} now batting ${qabOrdinal(st.spot)}`;
      changed = true;
      break;
    }
    case "next-inning":
      qabRemember(st); st.inning++; st.last = `Inning ${st.inning}`; changed = true;
      break;
    case "edit-lineup": ui.view = "setup-edit"; break;
    case "report": ui.view = "report"; ui.reportId = ""; window.scrollTo(0, 0); break;
    case "past-report": ui.view = "report"; ui.reportId = ds.id; window.scrollTo(0, 0); break;
    case "close-report": ui.view = "live"; break;
    case "print": {
      const game = ui.reportId ? qabAllGames().find(g => g.id === ui.reportId) : st.game;
      if (!game) return;
      const win = window.open("", "_blank");
      if (!win) { alert("Your browser blocked the print window popup. Please allow popups for this site and try again."); return; }
      win.document.write(qabPrintDocument(game, qabSeason(qabAllGames())));
      win.document.close();
      win.onload = () => { win.focus(); win.print(); };
      return;
    }
    case "finish": {
      if (st.pending) { ui.msg = "Save or undo the last at-bat first."; break; }
      if (!confirm("Finish this game? It stays saved under 'Games charted this season' and you'll start a fresh lineup next time.")) return;
      const finished = st.game;
      // In the season list right away, and queued on the device until the upload lands.
      const i = qabCloud.games.findIndex(g => g.id === finished.id);
      if (i === -1) qabCloud.games.push(finished); else qabCloud.games[i] = finished;
      if (st.dirty) qabQueueUpload(finished);
      Object.assign(st, qabNewState());
      ui.view = "report"; ui.reportId = finished.id;
      qabSaveLocal();
      qabFlushPending();
      renderQab();
      return;
    }
    case "past-delete": {
      const g = qabCloud.games.find(x => x.id === ds.id);
      if (!g || !confirm(`Delete the QAB chart for ${g.opponent || "this game"} (${qabFmtDate(g.date)})? This can't be undone.`)) return;
      scoutQabDelete(g.id).then(() => {
        qabCloud.games = qabCloud.games.filter(x => x.id !== g.id);
        renderQab();
      }).catch(() => { qabUi.msg = "Couldn't delete — check your connection."; renderQab(); });
      return;
    }
    default: return;
  }
  if (changed) qabSaveLocal();
  renderQab();
  if (changed) qabSync();
}

// Finished games whose last upload hadn't landed yet, kept on the device until it does.
function qabPendingKey() { return "diamond-qab-pending:" + (typeof scoutUser !== "undefined" && scoutUser ? scoutUser.id : "local"); }
function qabReadPending() {
  try { return (JSON.parse(localStorage.getItem(qabPendingKey())) || []).map(qabSanitizeGame).filter(Boolean); } catch (e) { return []; }
}
function qabWritePending(list) {
  try { if (list.length) localStorage.setItem(qabPendingKey(), JSON.stringify(list)); else localStorage.removeItem(qabPendingKey()); }
  catch (e) { /* the upload is still attempted */ }
}
function qabQueueUpload(game) {
  const list = qabReadPending().filter(g => g.id !== game.id);
  list.push(JSON.parse(JSON.stringify(game)));
  qabWritePending(list);
}
let qabFlushing = false;
async function qabFlushPending() {
  if (qabFlushing || typeof scoutQabSave !== "function") return;
  const list = qabReadPending();
  if (!list.length) return;
  qabFlushing = true;
  const done = [];
  for (const g of list) {
    try { await scoutQabSave(g); done.push(g.id); } catch (e) { /* stays queued */ }
  }
  qabWritePending(qabReadPending().filter(g => !done.includes(g.id)));
  qabFlushing = false;
  qabUi.sync = qabReadPending().length ? "A finished game is saved on this device — it will upload when you have signal." : "";
  renderQab();
}

// Called when the QAB tab opens (and after sign-in): fresh state for this account.
function qabOpen() {
  if (!qabState || qabStateFor !== qabStorageKey()) {
    qabState = qabLoadLocal();
    qabStateFor = qabStorageKey();
    qabCloud = { loaded: false, loading: false, error: "", games: [] };
    qabUi = { msg: "", sync: "", view: "live", reportId: "" };
  }
  if (qabUi.view === "report" && !qabUi.reportId && !qabState.game) qabUi.view = "live";
  renderQab();
  if (!qabCloud.loaded) qabLoadCloud();
  qabFlushPending();
  qabSync();
}

(function qabWire() {
  const holder = document.getElementById("qabHolder");
  if (!holder) return;
  const onClick = e => {
    const btn = e.target.closest("[data-qab]");
    if (!btn || btn.disabled) return;
    qabAction(btn.dataset.qab, btn.dataset);
  };
  holder.addEventListener("click", onClick);
  holder.addEventListener("change", e => {
    if (e.target.id === "qabTeam") qabPickTeam();
    if (e.target.id === "hcYear") qabAction("hc-year", { year: e.target.value });
    if (e.target.id === "hcSource") qabAction("hc-source", { v: e.target.value });
    if (e.target.id === "hcTeam") qabAction("hc-team", { v: e.target.value });
  });
  holder.addEventListener("input", e => { if (e.target.dataset && e.target.dataset.qabLineup !== undefined) qabRefreshChips(); });
  holder.addEventListener("focusin", e => { if (e.target.dataset && e.target.dataset.qabLineup !== undefined) qabLastSlot = parseInt(e.target.dataset.qabLineup, 10); });
  // A hitter button takes focus away from the box first, so remember the box on pointerdown too.
  holder.addEventListener("pointerdown", e => { if (e.target.closest && e.target.closest('[data-qab="place"]')) e.preventDefault(); });
  document.getElementById("qabActions").addEventListener("click", onClick);
  document.getElementById("btnQabMenu").addEventListener("click", () => {
    document.body.classList.toggle("gd-menu-open");
    if (typeof gcGdSyncMenuButton === "function") gcGdSyncMenuButton();
    window.scrollTo(0, 0);
  });
  window.addEventListener("online", () => { if (qabState) { qabFlushPending(); qabSync(); } });
})();
