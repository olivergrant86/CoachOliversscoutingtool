/* admin.js — the Admin tab (admin accounts only).
 *
 * Approve accounts and set, per team and per account, None / View / Edit access.
 * Nothing here is a security boundary: Postgres Row Level Security only lets an admin
 * account read every profile or change opponent_access (see SUPABASE_SETUP.md).
 * Every global starts with admin so it can't collide with the other script files.
 */

let adminData = null;   // { profiles, teams, access } from scoutAdminLoad()
let adminTeamId = "";
let adminBusy = false;

function adminEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function adminSetVisible(on) {
  document.getElementById("adminTabBtn").style.display = on ? "" : "none";
  if (!on) {
    adminData = null;
    const panel = document.getElementById("tab-admin");
    if (panel.classList.contains("active")) document.querySelector('.tab-btn[data-tab="gclog"]').click();
  }
}

function adminMsg(text) { document.getElementById("adminMsg").textContent = text || ""; }

async function renderAdmin() {
  if (!scoutUser || !scoutUser.isAdmin) return;
  if (!document.getElementById("tab-admin").classList.contains("active")) return;
  document.getElementById("adminShowAll").checked = scoutAdminShowAll();
  adminMsg("Loading…");
  try {
    adminData = await scoutAdminLoad();
    adminMsg("");
  } catch (err) {
    adminMsg("Couldn't load accounts — check your connection. (" + (err.message || err) + ")");
    return;
  }
  adminDraw();
  adminLoadMerges();
}

/* ---------- teams that might be the same ---------- */

let adminMergeData = null;     // from scoutAdminTeamNames()
let adminMergeBusy = false;
let adminMergeMsg = "";

// "Altus (OK)" -> "altus", "Duncan Demons Varsity" -> "duncan demons", "Fort Cobb-Broxton" -> "fort cobb broxton".
function adminTeamNorm(name) {
  let n = typeof glogSchoolName === "function" ? glogSchoolName(name) : String(name || "");
  n = n.replace(/\([^)]*\)/g, " ").toLowerCase().replace(/[-–\/]/g, " ").replace(/[^a-z0-9 ]/g, "");
  n = n.replace(/\b(high school|hs|softball|baseball)\b/g, " ");
  return n.replace(/\s+/g, " ").trim();
}

function adminLev(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Probably the same school: same name once cleaned up, a typo or two apart, one name is the
// start of the other ("CCS" / "CCS Royals", "Bishop Mcg" / "Bishop McGuinness Irish"), or a
// place name in front ("Eisenhower" / "Lawton Eisenhower").
function adminTeamsSimilar(a, b) {
  const x = adminTeamNorm(a), y = adminTeamNorm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const sx = x.replace(/ /g, ""), sy = y.replace(/ /g, "");
  if (sx === sy) return true;
  const min = Math.min(sx.length, sy.length);
  const allowed = min >= 8 ? 2 : min >= 5 ? 1 : 0;
  if (allowed && Math.abs(sx.length - sy.length) <= allowed && adminLev(sx, sy) <= allowed) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const st = short.split(" "), lt = long.split(" ");
  if (short.length >= 3 && st.length <= lt.length && st.every((t, i) => t === lt[i] || (i === st.length - 1 && t.length >= 3 && lt[i].startsWith(t)))) return true;
  if (short.length >= 4 && long.endsWith(" " + short)) return true;
  return false;
}

// Groups of names inside one opponent record that look like one team.
function adminMergeGroups(rec) {
  const games = rec.games || [];
  const count = {}, together = new Set();
  games.forEach(g => {
    [g.h, g.v].forEach(n => { if (n) count[n] = (count[n] || 0) + 1; });
    if (g.h && g.v) { together.add(g.h + "\u0000" + g.v); together.add(g.v + "\u0000" + g.h); }
  });
  const keep = new Set((rec.keep || []).filter(Array.isArray).map(p => p.slice().sort().join("\u0000")));
  const names = Object.keys(count).sort();
  const parent = {};
  const find = n => (parent[n] === n ? n : (parent[n] = find(parent[n])));
  names.forEach(n => { parent[n] = n; });
  const pairs = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const a = names[i], b = names[j];
    if (together.has(a + "\u0000" + b) || keep.has([a, b].sort().join("\u0000"))) continue;
    if (!adminTeamsSimilar(a, b)) continue;
    pairs.push([a, b]);
    parent[find(a)] = find(b);
  }
  const groups = {};
  pairs.forEach(([a]) => { (groups[find(a)] = groups[find(a)] || new Set()); });
  pairs.forEach(([a, b]) => { groups[find(a)].add(a); groups[find(a)].add(b); });
  const batters = rec.batters || {};
  return Object.values(groups).map(set => {
    const members = Array.from(set).map(name => ({ name, games: count[name] || 0, hitters: (batters[name] || []).length }))
      .sort((a, b) => b.games - a.games || b.hitters - a.hitters || a.name.localeCompare(b.name));
    const seen = {};
    members.forEach(m => (batters[m.name] || []).forEach(h => { seen[h] = (seen[h] || 0) + 1; }));
    const shared = Object.keys(seen).filter(h => seen[h] > 1);
    return { recId: rec.id, recName: rec.name, owner: rec.owner_email, members, shared, together };
  });
}

function adminMergeAllGroups() {
  return (adminMergeData || []).flatMap(adminMergeGroups);
}

async function adminLoadMerges() {
  const box = document.getElementById("adminTeamMerges");
  if (!box) return;
  box.innerHTML = `<p class="hint">Looking for similar team names…</p>`;
  try {
    adminMergeData = await scoutAdminTeamNames();
  } catch (err) {
    box.innerHTML = `<p class="hint">Couldn't load team names — ${adminEsc(err.message || err)}</p>`;
    return;
  }
  adminDrawMerges();
}

function adminDrawMerges() {
  const box = document.getElementById("adminTeamMerges");
  if (!box || !adminMergeData) return;
  const groups = adminMergeAllGroups();
  const dis = adminMergeBusy ? " disabled" : "";
  const msg = adminMergeMsg ? `<div class="pn-msg">${adminEsc(adminMergeMsg)}</div>` : "";
  if (!groups.length) { box.innerHTML = msg + `<p class="hint">No similar team names right now. ✓</p>`; return; }
  box.innerHTML = msg + `<p class="hint" style="margin:0 0 6px;">${groups.length} possible match${groups.length === 1 ? "" : "es"}.</p>` + groups.map((g, gi) => {
    const options = Array.from(new Set([...g.members.map(m => m.name), ...g.members.map(m => typeof glogSchoolName === "function" ? glogSchoolName(m.name).replace(/\s*\([^)]*\)\s*/g, " ").trim() : m.name)].filter(Boolean)));
    const evidence = g.shared.length
      ? `<strong>${g.shared.length} hitter${g.shared.length === 1 ? " shows" : "s show"}</strong> up under more than one of these names (${adminEsc(g.shared.slice(0, 4).join(", "))}${g.shared.length > 4 ? "…" : ""}) — a good sign they're one team.`
      : (g.members.some(m => m.hitters) ? "No hitters in common — could be different teams." : "No hitters tracked for these names (only their pitching shows in your games).");
    return `
      <div class="adm-merge" data-group="${gi}">
        <div class="adm-merge-head">In <strong>${adminEsc(g.recName)}</strong> <span class="hint">· ${adminEsc(g.owner || "")}</span></div>
        <div class="adm-merge-names">
          ${g.members.map(m => `<label class="adm-merge-name"><input type="checkbox" data-merge-name="${adminEsc(m.name)}" checked${dis} />
            <span><strong>${adminEsc(m.name)}</strong> <span class="hint">${m.games} game${m.games === 1 ? "" : "s"} · ${m.hitters} hitter${m.hitters === 1 ? "" : "s"}</span></span></label>`).join("")}
        </div>
        <div class="adm-merge-ev">${evidence}</div>
        <div class="adm-merge-row">
          <label>Keep the name
            <select data-merge-to${dis}>${options.map((o, i) => `<option value="${adminEsc(o)}"${i === 0 ? " selected" : ""}>${adminEsc(o)}</option>`).join("")}</select>
          </label>
          <button class="btn small primary" data-merge="combine" data-group="${gi}"${dis}>Combine</button>
          <button class="btn small" data-merge="deny" data-group="${gi}"${dis}>Not the same team</button>
        </div>
      </div>`;
  }).join("");
}

document.getElementById("adminTeamMerges").addEventListener("click", async e => {
  const btn = e.target.closest("[data-merge]");
  if (!btn || adminMergeBusy) return;
  const group = adminMergeAllGroups()[parseInt(btn.dataset.group, 10)];
  const card = btn.closest(".adm-merge");
  if (!group || !card) return;
  const all = group.members.map(m => m.name);
  const checked = Array.from(card.querySelectorAll("[data-merge-name]")).filter(c => c.checked).map(c => c.dataset.mergeName);
  const toName = card.querySelector("[data-merge-to]").value;
  const pairsOf = list => list.flatMap((a, i) => list.slice(i + 1).map(b => [a, b]));

  if (btn.dataset.merge === "combine") {
    if (checked.length < 2 && !(checked.length === 1 && checked[0] !== toName)) { adminMergeMsg = "Check at least two names to combine (or one name and a different name to keep)."; adminDrawMerges(); return; }
    const clash = pairsOf(checked).find(([a, b]) => group.together.has(a + "\u0000" + b));
    if (clash) { adminMergeMsg = `"${clash[0]}" and "${clash[1]}" played each other in one of these games, so they can't be the same team. Uncheck one.`; adminDrawMerges(); return; }
    if (!confirm(`Combine ${checked.map(n => `"${n}"`).join(", ")} into "${toName}" in ${group.recName}?\n\nEvery game, stat and player note under those names moves to "${toName}". This can't be undone from the app.`)) return;
    const unchecked = all.filter(n => !checked.includes(n));
    adminMergeBusy = true; adminMergeMsg = "Combining…"; adminDrawMerges();
    try {
      await scoutAdminMergeTeams(group.recId, checked, toName, unchecked.map(n => [n, toName]));
      adminMergeMsg = `Combined into "${toName}" ✓`;
    } catch (err) {
      adminMergeMsg = err && err.conflict ? err.message : "That didn't save — " + ((err && err.message) || err);
    }
  } else {
    if (!confirm(`Mark ${all.map(n => `"${n}"`).join(", ")} as different teams? They won't be suggested together again.`)) return;
    adminMergeBusy = true; adminMergeMsg = "Saving…"; adminDrawMerges();
    try {
      await scoutAdminKeepTeamsSeparate(group.recId, pairsOf(all));
      adminMergeMsg = "Got it — kept separate ✓";
    } catch (err) {
      adminMergeMsg = err && err.conflict ? err.message : "That didn't save — " + ((err && err.message) || err);
    }
  }
  adminMergeBusy = false;
  const msgKeep = adminMergeMsg;
  await adminLoadMerges();
  adminMergeMsg = msgKeep; adminDrawMerges();
  // If that record is open in this browser, reload it so the reports use the new names.
  if (typeof state !== "undefined" && state && state.opponents && state.opponents[group.recId] && typeof initAppState === "function") {
    await initAppState();
  }
});

function adminLevel(oppId, userId) {
  const a = adminData.access.find(x => x.opponent_id === oppId && x.user_id === userId);
  return !a ? "none" : a.can_edit ? "edit" : "view";
}

function adminDraw() {
  if (!adminData) return;
  const { profiles, teams, access } = adminData;

  // Accounts
  const body = document.querySelector("#adminAccounts tbody");
  body.innerHTML = profiles.map(p => {
    const owned = teams.filter(t => t.owner_id === p.id).length;
    const shared = access.filter(a => a.user_id === p.id).length;
    const me = scoutUser && p.id === scoutUser.id;
    const status = (p.approved ? `<span class="adm-pill ok">Approved</span>` : `<span class="adm-pill wait">Waiting</span>`) +
      (p.is_admin ? `<span class="adm-pill admin">Admin</span>` : "");
    const btn = me ? "" : p.approved
      ? `<button class="btn small" data-adm-approve="${adminEsc(p.id)}" data-val="0"${adminBusy ? " disabled" : ""}>Remove access</button>`
      : `<button class="btn small primary" data-adm-approve="${adminEsc(p.id)}" data-val="1"${adminBusy ? " disabled" : ""}>Approve</button>`;
    return `<tr><td>${adminEsc(p.email)}${me ? " (you)" : ""}</td><td>${status}</td><td>${owned}</td><td>${shared}</td><td>${btn}</td></tr>`;
  }).join("");

  // Team picker
  const picker = document.getElementById("adminTeamPicker");
  if (adminTeamId && !teams.some(t => t.id === adminTeamId)) adminTeamId = "";
  picker.innerHTML = `<option value="">— choose a team —</option>` + teams.map(t =>
    `<option value="${adminEsc(t.id)}"${t.id === adminTeamId ? " selected" : ""}>${adminEsc(t.name)} — ${adminEsc(t.owner_email || "unknown owner")}</option>`).join("");

  // Access for the chosen team
  const holder = document.getElementById("adminTeamAccess");
  const team = teams.find(t => t.id === adminTeamId);
  if (!team) { holder.innerHTML = `<p class="hint">Choose a team to see and change who has it.</p>`; return; }
  const others = profiles.filter(p => p.id !== team.owner_id);
  const rows = others.map(p => {
    const lvl = adminLevel(team.id, p.id);
    const b = (v, label) => `<button data-adm-level="${v}" data-user="${adminEsc(p.id)}" class="${lvl === v ? "on" : ""}"${adminBusy ? " disabled" : ""}>${label}</button>`;
    const note = p.is_admin ? `<span class="hint"> admin — sees every team anyway</span>`
      : !p.approved ? `<span class="hint"> not approved yet — access starts once approved</span>` : "";
    return `<tr><td>${adminEsc(p.email)}${note}</td><td><span class="adm-level">${b("none", "None")}${b("view", "View")}${b("edit", "Edit")}</span></td></tr>`;
  }).join("");
  holder.innerHTML = `
    <p class="hint" style="margin:6px 0;">Owner: <strong>${adminEsc(team.owner_email || "unknown")}</strong> (always full access).</p>
    <div class="scroll-table"><table class="data-table"><thead><tr><th>Account</th><th>Access to ${adminEsc(team.name)}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="2">No other accounts yet.</td></tr>`}</tbody></table></div>`;
}

document.getElementById("adminTeamPicker").addEventListener("change", e => {
  adminTeamId = e.target.value;
  adminDraw();
});

document.getElementById("btnAdminRefresh").addEventListener("click", () => renderAdmin());

document.getElementById("adminShowAll").addEventListener("change", async e => {
  scoutSetAdminShowAll(e.target.checked);
  adminMsg("Reloading your team list…");
  await initAppState();
  adminMsg(e.target.checked ? "Your Opponent list now shows every account's teams." : "Your Opponent list shows your teams and ones shared with you.");
});

document.getElementById("tab-admin").addEventListener("click", async e => {
  const lvlBtn = e.target.closest("[data-adm-level]");
  const apprBtn = e.target.closest("[data-adm-approve]");
  if ((!lvlBtn && !apprBtn) || adminBusy || !adminData) return;
  adminBusy = true;
  adminDraw();
  try {
    if (lvlBtn) {
      const user = adminData.profiles.find(p => p.id === lvlBtn.dataset.user);
      const team = adminData.teams.find(t => t.id === adminTeamId);
      await scoutAdminSetAccess(adminTeamId, lvlBtn.dataset.user, lvlBtn.dataset.admLevel);
      adminMsg(`${user ? user.email : "Account"}: ${lvlBtn.dataset.admLevel === "none" ? "no access to" : lvlBtn.dataset.admLevel === "edit" ? "can edit" : "can view"} ${team ? team.name : "this team"} ✓`);
    } else {
      const user = adminData.profiles.find(p => p.id === apprBtn.dataset.admApprove);
      const approve = apprBtn.dataset.val === "1";
      if (!approve && !confirm(`Remove ${user ? user.email : "this account"}'s access to the app? Their teams stay saved.`)) { adminBusy = false; adminDraw(); return; }
      await scoutAdminSetApproved(apprBtn.dataset.admApprove, approve);
      adminMsg(`${user ? user.email : "Account"} ${approve ? "approved ✓" : "can no longer use the app."}`);
    }
    adminData = await scoutAdminLoad();
  } catch (err) {
    adminMsg("That didn't save — " + (err.message || err));
  }
  adminBusy = false;
  adminDraw();
});
