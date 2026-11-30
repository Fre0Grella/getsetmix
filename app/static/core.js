/* What every screen shares: the DOM shortcut, escaping and formatting,
   requests (the token and its prompt), the toasts, the dialogs (closing
   them, the phone's Back button) and the app's yes/no question, and the
   little state two screens read. */
import { serverError, T } from "./i18n.js";

export const $ = (sel) => document.querySelector(sel);

// Phones: rows are compact until tapped open. Matches the CSS breakpoint.
export const narrow = matchMedia("(max-width: 720px)");

// Rules the Library sheet applies as you type, from /api/library/rules; the
// server checks them again on save, so before they arrive nothing is refused.
export const libRules = { year: null, source: null };

// The one-tap genre picks: the server's, ranked by what the Downloads list
// uses (app.js writes them, the Library sheet reads them).
export const shared = { genrePicks: [] };

export function authHeaders() {
  const tok = localStorage.getItem("gsm_token");
  return tok ? { "X-Auth-Token": tok } : {};
}

// Every request goes through here: it adds the token and, on a 401, asks
// for it and tries again. One question at a time, shared by the requests
// that fail together (the covers of a screenful of rows); a dismissed
// question is not asked again until the page reloads, so polling never
// turns into a stream of prompts. The Response is the caller's, any status
// but 401; api() below is the JSON shortcut.
let tokenAsked = null;
export async function request(path, opts = {}) {
  const send = () => fetch(path, { ...opts, headers: { ...authHeaders(), ...(opts.headers || {}) } });
  const res = await send();
  if (res.status !== 401) return res;
  const asking = tokenAsked ??= Promise.resolve().then(() => {
    const tok = prompt(T.tokenPrompt);
    if (tok) localStorage.setItem("gsm_token", tok);
    return Boolean(tok);
  });
  if (!(await asking)) throw new Error("unauthorized");
  if (tokenAsked === asking) tokenAsked = null; // answered: a later 401 may ask again
  return send();
}

// The message of a failed response: the server's `detail`, else its status text.
export async function errorOf(res) {
  let detail = res.statusText;
  try { detail = (await res.json()).detail || detail; } catch { /* noop */ }
  detail = serverError(detail);
  const err = new Error(detail);
  err.status = res.status;
  return err;
}

export async function api(path, opts = {}) {
  const res = await request(path, {
    ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  if (!res.ok) throw await errorOf(res);
  if (res.status === 204) return null;
  return res.json();
}

export function fmtDur(sec) {
  sec = Math.round(sec || 0);
  if (!sec) return "";
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

// A short note that goes by itself: something was done.
export function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden", "toast--action", "toast--error");
  el.setAttribute("role", "status");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

// Something went wrong: the message stays until it is dismissed, so it is
// never gone before it is read (audit F). The next toast replaces it.
export function toastError(msg) {
  const el = $("#toast");
  el.innerHTML = `<span class="toast-msg">${esc(msg)}</span><button type="button" class="toast-x" aria-label="${esc(T.close)}" title="${esc(T.close)}"><svg viewBox="0 0 24 24"><use href="#i-close"/></svg></button>`;
  el.classList.remove("hidden");
  el.classList.add("toast--action", "toast--error");
  el.setAttribute("role", "alert");
  clearTimeout(toast._t);
  el.querySelector(".toast-x").addEventListener("click", () => el.classList.add("hidden"), { once: true });
}

// The app's own yes/no question (not the browser's confirm(), which looks
// foreign and can be turned off). Resolves true only on `yes`; Cancel, the
// A toast with one action (Undo); it shares toast()'s timer.
export function toastAction(msg, label, fn) {
  const el = $("#toast");
  el.innerHTML = `<span class="toast-msg">${esc(msg)}</span><button type="button" class="toast-act">${esc(label)}</button>`;
  el.classList.remove("hidden", "toast--error");
  el.classList.add("toast--action");
  el.setAttribute("role", "status");
  clearTimeout(toast._t);
  el.querySelector(".toast-act").addEventListener("click", () => {
    clearTimeout(toast._t);
    el.classList.add("hidden");
    fn();
  }, { once: true });
  toast._t = setTimeout(() => el.classList.add("hidden"), 7000);
}

// backdrop and Escape all hide the modal, which answers false.
export function askConfirm(text, yes, no, { danger = false } = {}) {
  const modal = $("#confirmModal");
  const ok = $("#confirmYes");
  $("#confirmText").textContent = text;
  ok.textContent = yes;
  $("#confirmNo").textContent = no;
  ok.className = `btn ${danger ? "btn-danger" : "btn-primary"}`;
  modal.classList.remove("hidden");
  ok.focus();
  return new Promise((resolve) => {
    let answer = false;
    const onYes = () => { answer = true; modal.classList.add("hidden"); };
    const watch = new MutationObserver(() => {
      if (!modal.classList.contains("hidden")) return;
      watch.disconnect();
      ok.removeEventListener("click", onYes);
      resolve(answer);
    });
    ok.addEventListener("click", onYes);
    watch.observe(modal, { attributes: true, attributeFilter: ["class"] });
  });
}

// ---------------------------------------------------------------- dialogs
// Every dialog is a layer: each `.modal`, and a sheet that says so
// (layerShown, layerHidden). An open layer puts an entry in the browser's
// history, so a phone's Back button closes the top layer instead of leaving
// the app. ✕ ([data-close]), Escape, a tap outside and Back all go through
// closeLayer: a layer may take Back for itself (the cancelable `layer-back`
// event: the edit dialog goes back a step), or stay open (guardClose:
// changes not saved). Code that closes a dialog itself (after a save) just
// hides it, and asks no one.
const layers = [];            // open, bottom first: { el, close }
let entries = 0;              // history entries pushed for the layers
let going = 0;                // our own history.go() whose popstate is still to come
let syncing = false;
const guards = new WeakMap(); // layer element -> () => boolean | Promise<boolean>

// As many history entries as open layers: one change at a time, since going
// back is asynchronous and a push before its popstate would be undone.
function syncHistory() {
  if (going) return;
  if (entries > layers.length) {
    going += 1;
    history.go(layers.length - entries);
    entries = layers.length;
    return;
  }
  while (entries < layers.length) {
    history.pushState({ gsmLayer: entries + 1 }, "");
    entries += 1;
  }
}
function syncSoon() {   // after the current task: Escape may close several at once
  if (syncing) return;
  syncing = true;
  queueMicrotask(() => { syncing = false; syncHistory(); });
}

export function layerShown(el, close) {
  if (layers.some((l) => l.el === el)) return;
  layers.push({ el, close });
  syncSoon();
}
export function layerHidden(el) {
  const i = layers.findIndex((l) => l.el === el);
  if (i < 0) return;
  layers.splice(i, 1);
  syncSoon();
}
// `fn` says whether the layer may close; it may ask (askConfirm).
export function guardClose(el, fn) { guards.set(el, fn); }

// Close a layer the way a person asks to; false when it stays open.
export async function closeLayer(el, how = "close") {
  const layer = layers.find((l) => l.el === el);
  if (!layer) return false;
  if (how === "back" && !el.dispatchEvent(new CustomEvent("layer-back", { cancelable: true }))) return false;
  const guard = guards.get(el);
  if (guard && !(await guard())) return false;
  layer.close();
  return true;
}

window.addEventListener("popstate", () => {
  if (going) { going -= 1; syncHistory(); return; }
  entries = Math.max(0, entries - 1);   // Back took one of ours
  const top = layers[layers.length - 1];
  if (top) closeLayer(top.el, "back").finally(syncSoon);   // still open: its entry comes back
});

// Every .modal is a layer, shown and hidden by its class as all the code
// does. A tap on the backdrop closes it only when the press started there
// too: selecting a field's text and letting go outside the card is no close.
for (const m of document.querySelectorAll(".modal")) {
  new MutationObserver(() => {
    if (m.classList.contains("hidden")) layerHidden(m);
    else layerShown(m, () => m.classList.add("hidden"));
  }).observe(m, { attributes: true, attributeFilter: ["class"] });
  let pressedBackdrop = false;
  m.addEventListener("pointerdown", (e) => { pressedBackdrop = e.target === m; });
  m.addEventListener("click", (e) => {
    const backdrop = e.target === m && pressedBackdrop;
    pressedBackdrop = false;
    if (backdrop || e.target.closest("[data-close]")) closeLayer(m);
  });
}
// Escape closes the top layer only (a question first, then what it was asked
// over), and nothing else hears it: the selection stays.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !layers.length) return;
  e.stopImmediatePropagation();
  closeLayer(layers[layers.length - 1].el);
});
