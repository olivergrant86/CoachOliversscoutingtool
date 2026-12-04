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
}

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
