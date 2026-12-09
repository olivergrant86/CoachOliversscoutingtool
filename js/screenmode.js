/* screenmode.js — screen modes for game day on the iPad:
 *   • Normal
 *   • Bright sun: extra contrast, darker text and borders, for glare in the dugout.
 *   • Night: a dark screen for night games.
 * The choice is remembered on this device. The mode is set on <html data-screen="…"> by a tiny
 * script in index.html's <head> (so the page never flashes the wrong colors), and the CSS for
 * each mode is at the end of css/style.css. Printouts always come out normal.
 */
const SCREEN_MODES = [
  { id: "normal", label: "Normal", icon: "◐", color: "#000000" },
  { id: "sun", label: "Bright sun", icon: "☀", color: "#000000" },
  { id: "night", label: "Night", icon: "☾", color: "#101010" },
];
const SCREEN_MODE_KEY = "dda-screen-mode";

function screenModeGet() {
  const m = document.documentElement.getAttribute("data-screen") || "normal";
  return SCREEN_MODES.find(x => x.id === m) || SCREEN_MODES[0];
}
function screenModeSet(id) {
  const m = SCREEN_MODES.find(x => x.id === id) || SCREEN_MODES[0];
  document.documentElement.setAttribute("data-screen", m.id);
  try { localStorage.setItem(SCREEN_MODE_KEY, m.id); } catch (e) { /* only a convenience */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", m.color);
  screenModeLabel();
}
function screenModeLabel() {
  const m = screenModeGet();
  document.querySelectorAll("[data-screen-btn]").forEach(b => {
    b.textContent = `${m.icon} ${m.label}`;
    b.setAttribute("aria-label", `Screen mode: ${m.label}. Tap to change.`);
    b.title = "Screen mode — tap for Normal, Bright sun, or Night";
  });
}
document.querySelectorAll("[data-screen-btn]").forEach(b => b.addEventListener("click", () => {
  const i = SCREEN_MODES.findIndex(x => x.id === screenModeGet().id);
  screenModeSet(SCREEN_MODES[(i + 1) % SCREEN_MODES.length].id);
}));
screenModeSet(screenModeGet().id);
