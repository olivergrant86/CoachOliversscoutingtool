/* storage.js — Supabase-backed data layer, one row per opponent team.
 *
 * Tables (see SUPABASE_SETUP.md):
 *   opponents        one row per team: owner, name, and the season data (games, logs…)
 *   opponent_access  which other accounts a team is shared with, and View or Edit
 *   player_notes     one row per player note, shared by everyone who can see the team
 *   profiles         approved / is_admin per account
 * Row Level Security in Postgres decides who can read and write what. The checks in this
 * file and app.js only hide buttons that wouldn't work anyway.
 *
 * The rest of the app still works with one in-memory `state` object:
 *   { opponents: { id: { id, name, gameLogs, …, playerNotes, _meta } }, currentOpponentId }
 * saveState() compares each team with what was last loaded/saved and writes only the teams
 * that changed. Every team row carries a version number; a save only goes through if nobody
 * else saved that team in between, so two coaches can't silently overwrite each other.
 */

const SCOUT_OPP_TABLE = "opponents";
const SCOUT_ACCESS_TABLE = "opponent_access";
const SCOUT_NOTES_TABLE = "player_notes";

// Who is signed in: { id, email, isAdmin }. Set by auth.js.
let scoutUser = null;
// What the server has for each loaded team: { id: { data: "<json>", name, version } }
let scoutSaved = {};
// True when the last load failed — saving is refused so an empty screen can't be written back.
let scoutLoadFailed = false;
// Saves run one at a time so version numbers stay in step.
let scoutSaveChain = Promise.resolve();

function scoutSetUser(u) { scoutUser = u; scoutSaved = {}; }

// The parts of a team that live in opponents.data (everything except name/notes/permissions).
function scoutOppData(opp) {
  const out = {};
  Object.keys(opp).forEach(k => {
    if (k === "id" || k === "name" || k === "playerNotes" || k === "_meta") return;
    out[k] = opp[k];
  });
  return out;
}

function scoutCurrentKey() { return "scout-current-opp:" + (scoutUser ? scoutUser.id : ""); }
function scoutShowAllKey() { return "scout-admin-show-all:" + (scoutUser ? scoutUser.id : ""); }

function scoutAdminShowAll() {
  try { return !!(scoutUser && scoutUser.isAdmin && localStorage.getItem(scoutShowAllKey()) === "1"); }
  catch (e) { return false; }
}
function scoutSetAdminShowAll(on) {
  try { if (on) localStorage.setItem(scoutShowAllKey(), "1"); else localStorage.removeItem(scoutShowAllKey()); }
  catch (e) { /* only a convenience */ }
}

// Database note rows -> the { "Team|Player": [entries] } shape notes.js works with.
function scoutNotesFromRows(rows) {
  const map = {};
  (rows || []).forEach(r => {
    if (!map[r.note_key]) map[r.note_key] = [];
    map[r.note_key].push({
      id: r.id, text: r.text, at: r.at, source: r.source || "notes",
      editedAt: r.edited_at || undefined,
      authorId: r.author_id, author: r.author_email || "",
    });
  });
  return map;
}

function scoutMetaFor(row, accessById) {
  const me = scoutUser ? scoutUser.id : null;
  const isOwner = row.owner_id === me;
  const admin = !!(scoutUser && scoutUser.isAdmin);
  const acc = accessById[row.id];
  return {
    ownerId: row.owner_id,
    ownerEmail: row.owner_email || "",
    isOwner,
    canManage: isOwner || admin,                       // rename / delete
    canEdit: isOwner || admin || !!(acc && acc.can_edit), // import, undo, re-run, game edits
    shared: !isOwner,                                   // someone else's team
    version: row.version,
  };
}

async function loadState() {
  scoutLoadFailed = false;
  scoutSaved = {};
  const empty = { opponents: {}, currentOpponentId: null };
  if (!scoutUser) return empty;

  try {
    const { data: access, error: accErr } = await supabaseClient
      .from(SCOUT_ACCESS_TABLE).select("opponent_id, can_edit").eq("user_id", scoutUser.id);
    if (accErr) throw accErr;
    const accessById = {};
    (access || []).forEach(a => { accessById[a.opponent_id] = a; });

    let q = supabaseClient.from(SCOUT_OPP_TABLE)
      .select("id, owner_id, owner_email, name, data, version, updated_at")
      .order("created_at", { ascending: true });
    if (!scoutAdminShowAll()) {
      const ids = Object.keys(accessById).map(id => `"${id.replace(/"/g, "")}"`);
      q = ids.length ? q.or(`owner_id.eq.${scoutUser.id},id.in.(${ids.join(",")})`) : q.eq("owner_id", scoutUser.id);
    }
    const { data: rows, error: oppErr } = await q;
    if (oppErr) throw oppErr;

    const oppIds = (rows || []).map(r => r.id);
    let noteRows = [];
    if (oppIds.length) {
      const { data: nr, error: noteErr } = await supabaseClient
        .from(SCOUT_NOTES_TABLE).select("*").in("opponent_id", oppIds);
      if (noteErr) throw noteErr;
      noteRows = nr || [];
    }
    const notesByOpp = {};
    noteRows.forEach(r => { (notesByOpp[r.opponent_id] = notesByOpp[r.opponent_id] || []).push(r); });

    const state = { opponents: {}, currentOpponentId: null };
    (rows || []).forEach(row => {
      const data = row.data && typeof row.data === "object" ? row.data : {};
      const opp = Object.assign({ roster: [], games: [], gameLogs: [] }, data, {
        id: row.id,
        name: row.name,
        playerNotes: scoutNotesFromRows(notesByOpp[row.id]),
        _meta: scoutMetaFor(row, accessById),
      });
      state.opponents[row.id] = opp;
      scoutSaved[row.id] = { data: JSON.stringify(scoutOppData(opp)), name: opp.name, version: row.version };
    });

    let cur = null;
    try { cur = localStorage.getItem(scoutCurrentKey()); } catch (e) { cur = null; }
    state.currentOpponentId = cur && state.opponents[cur] ? cur : null;
    return state;
  } catch (err) {
    console.warn("Couldn't load your data from the server.", err);
    scoutLoadFailed = true;
    return empty;
  }
}

function scoutConflictError(name) {
  const e = new Error(`Someone else saved changes to "${name}" after you opened it. Reload the page to get the latest version — your last change to that team was not saved.`);
  e.conflict = true;
  return e;
}

async function scoutSaveNow(state) {
  if (!scoutUser) throw new Error("Not signed in.");
  try { localStorage.setItem(scoutCurrentKey(), state.currentOpponentId || ""); } catch (e) { /* convenience */ }
  if (scoutLoadFailed) throw new Error("Your teams didn't load, so nothing was saved. Reload the page.");

  const errors = [];

  for (const opp of Object.values(state.opponents)) {
    let saved = scoutSaved[opp.id];
    const dataJson = JSON.stringify(scoutOppData(opp));

    if (!saved) {
      // A brand-new team made on this device.
      const { data: row, error } = await supabaseClient.from(SCOUT_OPP_TABLE)
        .insert({ id: opp.id, owner_id: scoutUser.id, name: opp.name, data: JSON.parse(dataJson) })
        .select("id, owner_id, owner_email, version").single();
      if (error && error.code === "23505") {
        // The server already has a team with this id (an earlier save went through but this
        // device never heard back). Adopt the server's copy as the baseline and fall through
        // to the normal update below, instead of failing every save from now on.
        const { data: ex, error: exErr } = await supabaseClient.from(SCOUT_OPP_TABLE)
          .select("id, owner_id, owner_email, name, version").eq("id", opp.id).maybeSingle();
        if (exErr || !ex) { errors.push(error); continue; }
        opp._meta = scoutMetaFor(ex, {});
        scoutSaved[opp.id] = { data: "", name: ex.name, version: ex.version };
        saved = scoutSaved[opp.id];
      } else if (error) { errors.push(error); continue; }
      else {
        opp._meta = scoutMetaFor(row, {});
        scoutSaved[opp.id] = { data: dataJson, name: opp.name, version: row.version };
        continue;
      }
    }

    const meta = opp._meta || {};
    const dataChanged = dataJson !== saved.data;
    const nameChanged = opp.name !== saved.name && meta.canManage;
    if (!dataChanged && !nameChanged) continue;
    if (!meta.canEdit) continue; // view-only: the server would refuse it anyway

    const patch = {};
    if (dataChanged) patch.data = JSON.parse(dataJson);
    if (nameChanged) patch.name = opp.name;
    const { data: rows, error } = await supabaseClient.from(SCOUT_OPP_TABLE)
      .update(patch).eq("id", opp.id).eq("version", saved.version).select("version");
    if (error) { errors.push(error); continue; }
    if (!rows || !rows.length) { errors.push(scoutConflictError(opp.name)); continue; }
    scoutSaved[opp.id] = { data: dataJson, name: nameChanged ? opp.name : saved.name, version: rows[0].version };
    meta.version = rows[0].version;
  }

  // Teams that were removed from the list on this device.
  for (const id of Object.keys(scoutSaved)) {
    if (state.opponents[id]) continue;
    const { error } = await supabaseClient.from(SCOUT_OPP_TABLE).delete().eq("id", id);
    if (error) { errors.push(error); continue; }
    delete scoutSaved[id];
  }

  if (errors.length) throw errors.find(e => e.conflict) || errors[0];
}

// A save uploads the whole current state, so if one is already waiting its turn it will carry
// this change too — calls made in quick succession (importing several games) share one save
// instead of each re-uploading the full season.
let scoutSaveQueued = null;
function saveState(state) {
  if (scoutSaveQueued) return scoutSaveQueued;
  const run = scoutSaveChain.then(() => { scoutSaveQueued = null; return scoutSaveNow(state); });
  scoutSaveQueued = run;
  scoutSaveChain = run.catch(() => {});
  return run;
}

/* ---------- player notes ---------- */

// Reads one team's notes fresh from the server.
async function scoutLoadNotes(oppId) {
  const { data, error } = await supabaseClient.from(SCOUT_NOTES_TABLE).select("*").eq("opponent_id", oppId);
  if (error) throw error;
  return scoutNotesFromRows(data);
}

// Applies a change made by notes.js (pnAdd / pnUpdate / pnDelete) to the server: runs `mutate`
// on a copy of the notes, sends only the notes that were added, edited or removed, then
// returns the team's notes as the server now has them (including other coaches' notes).
async function scoutCommitNotes(oppId, currentNotes, mutate) {
  const before = JSON.parse(JSON.stringify(currentNotes || {}));
  const after = JSON.parse(JSON.stringify(currentNotes || {}));
  mutate(after);

  const flat = m => {
    const out = {};
    Object.keys(m).forEach(key => (m[key] || []).forEach(e => { out[e.id] = { key, e }; }));
    return out;
  };
  const b = flat(before), a = flat(after);

  const inserts = Object.keys(a).filter(id => !b[id]).map(id => ({
    id, opponent_id: oppId, note_key: a[id].key, text: a[id].e.text, source: a[id].e.source || "notes", at: a[id].e.at,
  }));
  if (inserts.length) {
    const { error } = await supabaseClient.from(SCOUT_NOTES_TABLE).insert(inserts);
    if (error) throw error;
  }
  for (const id of Object.keys(a)) {
    if (!b[id] || a[id].e.text === b[id].e.text) continue;
    const { data, error } = await supabaseClient.from(SCOUT_NOTES_TABLE).update({ text: a[id].e.text }).eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("NOT_YOURS");
  }
  for (const id of Object.keys(b)) {
    if (a[id]) continue;
    const { data, error } = await supabaseClient.from(SCOUT_NOTES_TABLE).delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("NOT_YOURS");
  }
  return scoutLoadNotes(oppId);
}

/* ---------- admin ---------- */

// Everything the Admin tab shows. Team data itself isn't downloaded, just names and owners.
async function scoutAdminLoad() {
  const [p, o, a] = await Promise.all([
    supabaseClient.from("profiles").select("id, email, approved, is_admin, created_at").order("created_at", { ascending: true }),
    supabaseClient.from(SCOUT_OPP_TABLE).select("id, name, owner_id, owner_email, updated_at").order("name", { ascending: true }),
    supabaseClient.from(SCOUT_ACCESS_TABLE).select("opponent_id, user_id, can_edit"),
  ]);
  if (p.error) throw p.error;
  if (o.error) throw o.error;
  if (a.error) throw a.error;
  return { profiles: p.data || [], teams: o.data || [], access: a.data || [] };
}

// level: "none" | "view" | "edit"
async function scoutAdminSetAccess(oppId, userId, level) {
  if (level === "none") {
    const { error } = await supabaseClient.from(SCOUT_ACCESS_TABLE).delete().eq("opponent_id", oppId).eq("user_id", userId);
    if (error) throw error;
    return;
  }
  const { error } = await supabaseClient.from(SCOUT_ACCESS_TABLE)
    .upsert({ opponent_id: oppId, user_id: userId, can_edit: level === "edit" }, { onConflict: "opponent_id,user_id" });
  if (error) throw error;
}

async function scoutAdminSetApproved(userId, approved) {
  const { data, error } = await supabaseClient.from("profiles").update({ approved }).eq("id", userId).select("id");
  if (error) throw error;
  if (!data || !data.length) throw new Error("The server didn't accept that change.");
}

/* ---------- quality at-bat charts (qab.js) ---------- */

async function scoutQabList() {
  if (!scoutUser) throw new Error("Not signed in.");
  const { data, error } = await supabaseClient.from("qab_games")
    .select("id, game_date, opponent, data").eq("owner_id", scoutUser.id).order("game_date", { ascending: true });
  if (error) throw error;
  return (data || []).map(r => Object.assign({}, r.data || {}, { id: r.id, date: r.game_date, opponent: r.opponent }));
}

async function scoutQabSave(game) {
  if (!scoutUser) throw new Error("Not signed in.");
  const row = {
    id: game.id, owner_id: scoutUser.id, game_date: game.date, opponent: game.opponent || "",
    data: { goal: game.goal, lineup: game.lineup, abs: game.abs, teamKey: game.teamKey || "" },
  };
  const { error } = await supabaseClient.from("qab_games").upsert(row, { onConflict: "id" });
  if (error) throw error;
}

async function scoutQabDelete(id) {
  const { error } = await supabaseClient.from("qab_games").delete().eq("id", id);
  if (error) throw error;
}

/* ---------- admin: teams that might be the same ---------- */

// Every opponent record with its games' home/visitor names and the hitters under each name.
async function scoutAdminTeamNames() {
  const { data, error } = await supabaseClient.rpc("scout_admin_team_names");
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

// Reads one opponent record fresh, lets `change(data)` edit its season data, and writes it back
// only if nobody saved that record in between.
async function scoutAdminEditOpponentData(oppId, change) {
  const { data: row, error } = await supabaseClient.from(SCOUT_OPP_TABLE)
    .select("id, name, data, version").eq("id", oppId).maybeSingle();
  if (error) throw error;
  if (!row) throw new Error("That team record no longer exists.");
  const data = row.data && typeof row.data === "object" ? row.data : {};
  change(data);
  const { data: rows, error: upErr } = await supabaseClient.from(SCOUT_OPP_TABLE)
    .update({ data }).eq("id", oppId).eq("version", row.version).select("version");
  if (upErr) throw upErr;
  if (!rows || !rows.length) throw scoutConflictError(row.name);
  return rows[0].version;
}

// Combines several spellings of one team into `toName` inside one opponent record: every game's
// home/visitor name and every play's team, then the player notes. `keepPairs` = [[a, b], ...]
// pairs to never suggest again.
async function scoutAdminMergeTeams(oppId, fromNames, toName, keepPairs) {
  const from = new Set(fromNames.filter(n => n !== toName));
  await scoutAdminEditOpponentData(oppId, data => {
    (data.gameLogs || []).forEach(g => {
      if (from.has(g.homeTeamName)) g.homeTeamName = toName;
      if (from.has(g.visitorTeamName)) g.visitorTeamName = toName;
      Object.keys(g).forEach(k => {
        if (!Array.isArray(g[k])) return;
        g[k].forEach(o => {
          if (!o || typeof o !== "object") return;
          if (from.has(o.team)) o.team = toName;
          if (from.has(o.pitcherTeam)) o.pitcherTeam = toName;
        });
      });
    });
    // The same hitter may now appear as "B Holland" and "Boston Holland" under one name.
    if (typeof glogMergeSimilarNames === "function") glogMergeSimilarNames(data.gameLogs || [], data.keepSeparateNames || []);
    const keep = (Array.isArray(data.keepSeparateTeams) ? data.keepSeparateTeams : [])
      .filter(p => Array.isArray(p) && !from.has(p[0]) && !from.has(p[1]));
    (keepPairs || []).forEach(p => keep.push(p.slice().sort()));
    data.keepSeparateTeams = keep;
  });
  for (const name of from) {
    const { error } = await supabaseClient.rpc("scout_admin_rename_team_notes", { opp: oppId, from_team: name, to_team: toName });
    if (error) throw error;
  }
}

// Remembers that these names are different teams, so they aren't suggested again.
async function scoutAdminKeepTeamsSeparate(oppId, pairs) {
  await scoutAdminEditOpponentData(oppId, data => {
    const keep = Array.isArray(data.keepSeparateTeams) ? data.keepSeparateTeams : [];
    const have = new Set(keep.map(p => JSON.stringify(p)));
    pairs.forEach(p => { const k = p.slice().sort(); if (!have.has(JSON.stringify(k))) keep.push(k); });
    data.keepSeparateTeams = keep;
  });
}

function newOpponent(name) {
  return {
    id: "opp_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    roster: [],       // { number, name, bats } — legacy field, unused by current UI
    games: [],        // legacy field, unused by current UI
    gameLogs: [],      // { id, processedAt, events, steals, scores, outsLog, wildPitches, homeTeamName, visitorTeamName }
  };
}
