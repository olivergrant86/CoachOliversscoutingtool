/* auth.js — email/password authentication via Supabase.
 *
 * Shows #authGate until someone is signed in. Once signed in, checks their
 * `profiles.approved` flag: if not approved yet, shows #pendingApproval
 * instead of the app. An admin (profiles.is_admin) approves accounts from the
 * Admin tab, or by flipping `approved` in Supabase's Table Editor. This is enforced server-side too (see the RLS policies in
 * SUPABASE_SETUP.md), not just here in the UI — an unapproved user's
 * requests to read/write scouting_data are rejected by Postgres itself,
 * regardless of what this client-side code does.
 */

function showScreen(id) {
  ["authGate", "resetPasswordGate", "pendingApproval", "appRoot"].forEach(s => {
    document.getElementById(s).style.display = s === id ? "" : "none";
  });
}

function authMsg(text, isError = false) {
  const el = document.getElementById("authMsg");
  el.textContent = text;
  el.style.color = isError ? "#b3352c" : "#2e8b57";
}

function resetMsg(text, isError = false) {
  const el = document.getElementById("resetMsg");
  el.textContent = text;
  el.style.color = isError ? "#b3352c" : "#2e8b57";
}

// No signal: open the app as the last person who signed in on this device, from its saved copy.
async function openOffline(cached) {
  scoutSetUser({ id: cached.id, email: cached.email, isAdmin: !!cached.isAdmin }); // storage.js
  if (typeof adminSetVisible === "function") adminSetVisible(false);
  scoutGoOffline();
  const cache = await scoutCacheRead();
  if (!cache) {
    scoutSetUser(null);
    showScreen("authGate");
    authMsg("No signal, and this iPad doesn't have a saved copy of your teams yet. Open the app once with a connection and it will keep a copy for next time.", true);
    return;
  }
  showScreen("appRoot");
  const label = document.getElementById("currentUserLabel");
  if (label) label.textContent = cached.email;
  await initAppState(); // defined in app.js
}

async function handleAuthenticated() {
  let user = null, userErr = null;
  try {
    const r = await scoutWithTimeout(supabaseClient.auth.getUser(), 9000);
    user = r.data && r.data.user; userErr = r.error;
  } catch (e) { userErr = e; }
  const cached = scoutLastUser();
  if (!user && userErr && scoutIsNetErr(userErr) && cached) { await openOffline(cached); return; }
  if (!user) { showScreen("authGate"); return; }

  let profile = null, error = null;
  try {
    const r = await scoutWithTimeout(supabaseClient.from("profiles").select("approved, is_admin").eq("id", user.id).maybeSingle(), 9000);
    profile = r.data; error = r.error;
  } catch (e) { error = e; }

  if (error && scoutIsNetErr(error) && cached && cached.id === user.id) { await openOffline(cached); return; }

  if (error) {
    console.warn("Couldn't check approval status.", error);
    // Fail closed: if we can't confirm approval, don't show the app.
    document.getElementById("pendingEmailLabel").textContent = user.email;
    showScreen("pendingApproval");
    return;
  }

  if (!profile || !profile.approved) {
    document.getElementById("pendingEmailLabel").textContent = user.email;
    showScreen("pendingApproval");
    return;
  }

  scoutSetUser({ id: user.id, email: user.email, isAdmin: !!profile.is_admin }); // storage.js
  scoutRememberUser({ id: user.id, email: user.email, isAdmin: !!profile.is_admin });
  if (typeof adminSetVisible === "function") adminSetVisible(!!profile.is_admin);
  showScreen("appRoot");
  const label = document.getElementById("currentUserLabel");
  if (label) label.textContent = user.email;
  await initAppState(); // defined in app.js
}

async function initAuth() {
  let session = null, sessErr = null;
  try {
    const r = await scoutWithTimeout(supabaseClient.auth.getSession(), 9000);
    session = r.data && r.data.session; sessErr = r.error;
  } catch (e) { sessErr = e; }
  const cached = scoutLastUser();
  if (session) {
    await handleAuthenticated();
  } else if (cached && (sessErr || (typeof navigator !== "undefined" && navigator.onLine === false))) {
    // Couldn't check the sign-in because there's no signal — not because they signed out.
    await openOffline(cached);
  } else {
    showScreen("authGate");
  }

  supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      showScreen("resetPasswordGate");
    } else if (event === "SIGNED_IN" && session) {
      // Supabase re-announces SIGNED_IN whenever the tab regains focus (e.g. coming back from
      // GameChanger). Reloading everything then would replace what's on screen mid-import, so
      // only do the full load for a real sign-in, not for a user who's already loaded.
      if (scoutUser && scoutUser.id === session.user.id) return;
      await handleAuthenticated();
    } else if (event === "SIGNED_OUT") {
      await scoutForgetDevice();
      scoutSetUser(null);
      showScreen("authGate");
    }
  });
}

document.getElementById("btnAuthSignUp").addEventListener("click", async () => {
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  if (!email || !password) { authMsg("Enter an email and password.", true); return; }
  if (password.length < 6) { authMsg("Password needs to be at least 6 characters.", true); return; }

  authMsg("Creating your account…");
  const { error } = await supabaseClient.auth.signUp({ email, password });
  if (error) { authMsg(error.message, true); return; }
  authMsg("Account created! Check your email to confirm it (if required), then log in below. A coach will need to approve your account before you can use the app.");
});

document.getElementById("btnAuthSignIn").addEventListener("click", async () => {
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  if (!email || !password) { authMsg("Enter an email and password.", true); return; }

  authMsg("Signing in…");
  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) { authMsg(error.message, true); return; }
  // onAuthStateChange picks up from here.
});

document.getElementById("btnAuthSignOut").addEventListener("click", async () => {
  if (scoutOffline && !confirm("You're offline. Logging out removes this iPad's saved copy of your teams, and any changes that haven't synced yet will be lost. Log out anyway?")) return;
  await scoutForgetDevice();
  if (scoutOffline) { scoutSetUser(null); showScreen("authGate"); }
  await supabaseClient.auth.signOut().catch(() => {});
});

document.getElementById("btnPendingSignOut").addEventListener("click", async () => {
  await supabaseClient.auth.signOut();
});

document.getElementById("linkForgotPassword").addEventListener("click", async (e) => {
  e.preventDefault();
  const email = document.getElementById("authEmail").value.trim();
  if (!email) { authMsg("Type your email in the box above first, then click \"Forgot password?\" again.", true); return; }

  authMsg("Sending a reset link…");
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin,
  });
  if (error) { authMsg(error.message, true); return; }
  authMsg("Check your email for a password reset link. Clicking it will bring you back here to set a new password.");
});

document.getElementById("btnSetNewPassword").addEventListener("click", async () => {
  const newPassword = document.getElementById("newPassword").value;
  if (!newPassword || newPassword.length < 6) { resetMsg("Password needs to be at least 6 characters.", true); return; }

  resetMsg("Updating your password…");
  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) { resetMsg(error.message, true); return; }

  resetMsg("Password updated! Signing you in…");
  document.getElementById("newPassword").value = "";
  await handleAuthenticated(); // the recovery flow already leaves them signed in
});

initAuth();
