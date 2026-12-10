/* GetSetMix front-end: the Downloads screen, settings and the folder picker.
   The entry module: it loads the Library screen (library.js) with it. */
import {
  $, api, askConfirm, errorOf, esc, fmtDur, guardClose, libRules, narrow, request, shared, toast,
  toastError,
} from "./core.js";
import { openCoverModal } from "./cover.js";
import { lang, setLang, T } from "./i18n.js";
import { openSheet } from "./library.js";
import "./edits.js";   // batch editing: adds Edit tags to the Library's bulk bar


// The genre list and the one-tap picks live on the server (app/genres.py) and
// arrive with GET /api/library/rules; see loadGenres().
const list = $("#trackList");

let tracks = [];
let busy = false;
let batchTotal = 0;
let settingsCache = {};
let pollTimer = null;
let highlightId = null; // newly added (e.g. shared) track to scroll to + flash
let openId = null; // the row expanded for editing on a phone
let genreBasePicks = []; // the server's one-tap picks
const dirtyFields = new Set(); // "id:field" being edited right now
const rowCache = new Map(); // id -> last-rendered row HTML, to skip untouched DOM


// ------------------------------------------------------------------ theme
// Per device, not a server setting: the phone can be dark while the desktop
// follows the system. The inline script in <head> applies it before paint.
const THEME_KEY = "gsm_theme";
const THEME_BAR = { light: "#fdfdff", dark: "#14161b" }; // --surface, for the status bar
const darkScheme = matchMedia("(prefers-color-scheme: dark)");
let themePref = "system";
try { themePref = localStorage.getItem(THEME_KEY) || "system"; } catch { /* storage blocked */ }

function applyTheme(pref) {
  themePref = pref === "light" || pref === "dark" ? pref : "system";
  // data-theme holds the theme shown, the system's when following it: the CSS
  // has one dark palette, keyed on it (index.html sets it before first paint).
  const shown = themePref === "system" ? (darkScheme.matches ? "dark" : "light") : themePref;
  document.documentElement.dataset.theme = shown;
  $('meta[name="theme-color"]').content = THEME_BAR[shown];
  document.querySelectorAll('input[name="theme"]').forEach((r) => { r.checked = r.value === themePref; });
}

function setTheme(pref) {
  try {
    if (pref === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch { /* still applies for this visit */ }
  applyTheme(pref);
}

darkScheme.addEventListener("change", () => applyTheme(themePref));
document.querySelectorAll('input[name="theme"]').forEach((r) =>
  r.addEventListener("change", () => setTheme(r.value)));
applyTheme(themePref);

$("#footYear").textContent = new Date().getFullYear();

// ------------------------------------------------------------------- i18n
function applyLang(next) {
  setLang(next);
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const v = T[el.dataset.i18n];
    if (typeof v === "string") el.textContent = v;
  });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    el.placeholder = T[el.dataset.i18nPh];
  });
  // labels a screen reader speaks: translated like the visible words
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    const v = T[el.dataset.i18nAria];
    if (typeof v === "string") el.setAttribute("aria-label", v);
  });
  $("#btnSettings").title = T.settings;
  $("#btnSettings").setAttribute("aria-label", T.settings);
  rowCache.clear(); // rows embed translated labels
  render();
}

// ------------------------------------------------------------------ icons
const I = {
  dl: '<svg viewBox="0 0 24 24"><use href="#i-download"/></svg>', // the sprite in index.html
  x: '<svg viewBox="0 0 24 24"><use href="#i-close"/></svg>', // the sprite in index.html
  retry: '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M20 11a8 8 0 1 0-2.34 6.06M20 5v6h-6"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h3.5l2 2H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5m0 0l-6 6m6-6l6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// ----------------------------------------------------------------- render



// A download error in plain words (audit B): yt-dlp's text, matched to what
// happened, why and what to do. The cell shows the short name; a tap on it
// opens the sentence and the full text, with Retry beside it.
const PROBLEMS = [
  ["age", /confirm your age|age.restricted|inappropriate for some users/i],
  ["private", /private video|is private/i],
  ["geo", /not available in your country|geo.?restrict|in your country/i],
  ["gone", /video unavailable|has been removed|no longer available|does not exist|HTTP Error 404|not found|terminated/i],
  ["blocked", /HTTP Error 40[13]|forbidden|sign in to confirm|not a bot|challenge|HTTP Error 429|too many requests/i],
  ["unsupported", /unsupported url|not a valid url/i],
  ["noaudio", /requested format is not available|no video formats|no audio/i],
  ["network", /unable to download webpage|urlopen error|name resolution|timed out|connection (refused|reset|aborted)|network is unreachable|getaddrinfo/i],
  ["disk", /no space left|disk full|errno 28/i],
  ["folder", /permission denied|read-only file system|errno 13/i],
  ["convert", /ffmpeg|ffprobe|postprocess/i],
  ["meta", /title and artist are required/i],
];
const rawError = (e) => String(e || "").replace(/^ERROR:\s*/i, "");
function problemOf(error) {
  const kind = (PROBLEMS.find(([, re]) => re.test(error || "")) || ["failed"])[0];
  const [short, sentence] = T.dlProblem[kind];
  return { kind, short, sentence };
}
const errOpen = new Set();   // rows whose error is spelled out

// One status cell per state: a dot + label, then the actions that apply.
function stateHtml(t) {
  const act = (name, icon, label, cls = "") =>
    `<button class="icon-btn ${cls}" data-act="${name}" title="${label}" aria-label="${label}">${icon}</button>`;
  // An open row (phones) also gets a Done button that folds it back up.
  const done = t.id === openId
    ? `<button class="btn btn-quiet act-done" data-act="collapse">${I.check}<span>${T.doneEdit}</span></button>` : "";
  const cell = (cls, label, acts = "", title = "") =>
    `<div class="state ${cls}"><span class="state-label"${title ? ` title="${esc(title)}"` : ""}>${label}</span>
      <span class="row-acts">${acts}</span>${done}</div>`;
  switch (t.status) {
    case "queued":
      return cell("st-wait", T.queued);
    case "downloading":
      return cell("st-active", T.processing(Math.floor(t.progress || 0)));
    case "tagging":
      return cell("st-active", T.tagging);
    case "ingested":
      return ingestedHtml(t, act, cell);
    case "error":
      return errorCell(t, act("retry", I.retry, T.retry, "go") + act("remove", I.x, T.remove), done);
    case "fetch_error":
      return errorCell(t, act("download-one", I.dl, T.downloadOne, "go") + act("remove", I.x, T.remove), done);
    default: // staged
      return cell("st-ready", T.ready, act("download-one", I.dl, T.downloadOne, "go") + act("remove", I.x, T.remove));
  }
}

// A failed row: the problem's short name, a button that spells it out.
function errorCell(t, acts, done) {
  const p = problemOf(t.error);
  const open = errOpen.has(t.id);
  return `<div class="state st-error"><button type="button" class="state-label err-why" data-act="why"
      aria-expanded="${open}" title="${esc(rawError(t.error))}">${esc(p.kind === "meta" ? T.needMeta : p.short)}</button>
    <span class="row-acts">${acts}</span>${done}</div>`;
}
function errorMore(t) {
  if (!["error", "fetch_error"].includes(t.status) || !errOpen.has(t.id)) return "";
  const p = problemOf(t.error);
  return `<div class="err-more" role="note"><p>${esc(p.sentence)}</p>
    ${t.error ? `<p class="err-raw">${esc(rawError(t.error))}</p>` : ""}</div>`;
}

// Where a finished download is now, as the Library index says (issue #71).
// library_state is null until the first index is done: the plain label then.
function ingestedHtml(t, act, cell) {
  if (t.library_state === "trashed") {
    return cell("st-trash", T.inTrash, act("restore", I.retry, T.libRestore, "go"), t.file_path);
  }
  if (t.library_state === "absent") return cell("st-gone", T.gone, "", t.file_path);
  return cell("st-done", T.done, act("path", I.folder, T.showPath), t.file_path);
}

function rowHtml(t) {
  if (t.status === "fetching") {
    return `<article class="track is-fetching" data-id="${t.id}">
      <div class="skeleton"></div>
      <span class="fetch-label">${T.fetching(esc(t.title || t.url))}</span>
    </article>`;
  }
  const editable = t.editable; // the server says which statuses allow edits
  const dis = editable ? "" : "disabled";
  const open = t.id === openId;
  const sel = [
    t.status === "downloading" || t.status === "tagging" ? "is-selected" : "",
    open ? "is-open" : "",
  ].join(" ").trim();
  const chips = open && editable
    ? `<div class="genre-chips">${shared.genrePicks.map((g) =>
        `<button type="button" class="chip" data-act="genre" data-genre="${esc(g)}" aria-pressed="${g === t.genre}">${esc(g)}</button>`
      ).join("")}</div>`
    : "";
  const dup = t.duplicate && t.status === "staged";
  const thumb = t.cover_path
    ? `/api/tracks/${t.id}/cover?v=${encodeURIComponent(t.updated_at || "")}`
    : (t.cover_url || t.thumbnail || "");
  const field = (name, cls, ph, extra = "") =>
    `<input class="f ${cls}${editable && !t[name] && (name === "title" || name === "artist") ? " missing" : ""}"
       data-field="${name}" value="${esc(t[name])}" placeholder="${ph}" aria-label="${ph}" ${extra} ${dis}>`;
  return `<article class="track ${sel}" data-id="${t.id}">
    <div class="thumb">
      ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" onerror="this.remove()">` : ""}
      ${editable ? `<button class="cover-btn" data-act="cover" title="${T.changeCover}" aria-label="${T.changeCover}">${I.cam}</button>` : ""}
    </div>
    <div class="who">
      ${field("title", "f-title", T.titlePh)}
      <div class="who-sub">
        ${field("artist", "f-artist", T.artistPh)}
        ${dup ? `<button type="button" class="dup badge badge--warn" data-act="dup-open" title="${esc(T.dupOf(t.duplicate_reason))}">${T.dupBadge}</button>` : ""}
      </div>
    </div>
    <div class="c-album" data-label="${T.album}">${field("album", "f-album", T.albumPh)}</div>
    <div class="c-genre" data-label="${T.genre}">${field("genre", "f-genre", T.genrePh, 'list="genres"')}</div>
    <span class="dur">${fmtDur(t.duration)}</span>
    ${chips}
    ${stateHtml(t)}
    ${errorMore(t)}
    ${t.status === "downloading" ? `<div class="row-progress" style="width:${t.progress || 0}%"></div>` : ""}
  </article>`;
}

function nodeFromHtml(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return tpl.content.firstElementChild;
}

function render() {
  const focused = document.activeElement;
  const focusField = focused && focused.dataset && focused.dataset.field ? focused.dataset.field : null;
  const focusId = focusField ? focused.closest(".track")?.dataset.id : null;
  const focusPos = focusField ? focused.selectionStart : 0;

  // Genres this list already uses come first, most used first.
  const used = new Map();
  for (const t of tracks) if (t.genre) used.set(t.genre, (used.get(t.genre) || 0) + 1);
  const top = [...used].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  shared.genrePicks = [...new Set([...top, ...genreBasePicks])].slice(0, 8);

  // Reconcile rows keyed by id instead of rebuilding the whole list every poll.
  // Wholesale innerHTML replacement tore down (and repainted) even the input the
  // user was editing — the genre field flickered teal->white each cycle. Reusing
  // untouched nodes, and never replacing the row currently being edited, kills it.
  const byId = new Map();
  for (const node of list.children) byId.set(node.dataset.id, node);

  let cursor = list.firstElementChild;
  for (const t of tracks) {
    const html = rowHtml(t);
    const existing = byId.get(t.id);
    let node;
    if (existing) {
      byId.delete(t.id);
      // Reuse the node unless its HTML actually changed. Never rebuild the row
      // being edited: its typed values are already in the DOM, and replacing it
      // would blur the field and re-blink the datalist popup.
      if (t.id !== focusId && rowCache.get(t.id) !== html) {
        node = nodeFromHtml(html);
        rowCache.set(t.id, html);
      } else {
        node = existing;
      }
    } else {
      node = nodeFromHtml(html);
      rowCache.set(t.id, html);
    }
    if (cursor === existing) {
      if (node !== existing) cursor.replaceWith(node); // swap in place, keep order
      cursor = node.nextElementSibling;
    } else {
      list.insertBefore(node, cursor); // new (or reordered) node goes before cursor
    }
  }
  for (const [id, node] of byId) { rowCache.delete(id); node.remove(); }

  $("#emptyState").classList.toggle("hidden", tracks.length > 0);
  $("#listHead").classList.toggle("hidden", tracks.length === 0);

  // Safety net: if a replace/insert stole focus, restore it. Guard against
  // re-focusing the already-focused input — focus() itself re-triggers the datalist.
  if (focusId && focusField) {
    const el = list.querySelector(`.track[data-id="${focusId}"] input[data-field="${focusField}"]`);
    if (el && document.activeElement !== el) {
      el.focus();
      try { el.setSelectionRange(focusPos, focusPos); } catch { /* noop */ }
    }
  }

  if (highlightId) {
    const row = list.querySelector(`.track[data-id="${highlightId}"]`);
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.classList.add("track--new");
      row.addEventListener("animationend", () => row.classList.remove("track--new"), { once: true });
      highlightId = null; // one-shot once the row exists
    }
  }

  // toolbar
  const staged = tracks.filter((t) => t.status === "staged").length;
  const badge = $("#stagedCount");
  badge.textContent = staged;
  badge.classList.toggle("hidden", staged === 0);
  $("#btnDownload").disabled = staged === 0 && !busy;
  $("#btnCancel").classList.toggle("hidden", !busy);
  $("#topStatus").textContent = busy ? T.downloading : "";

  // batch bar
  const active = tracks.filter((t) => t.active);
  if (busy || active.length) {
    if (!batchTotal) batchTotal = active.length;
    batchTotal = Math.max(batchTotal, active.length);
    const finishedInBatch = batchTotal - active.length;
    let pct = batchTotal ? (finishedInBatch / batchTotal) * 100 : 0;
    const cur = active.find((t) => t.status === "downloading");
    if (cur && batchTotal) pct += (cur.progress || 0) / batchTotal;
    $("#batchBar").classList.remove("hidden");
    $("#batchFill").style.width = `${Math.min(100, pct).toFixed(1)}%`;
    $("#batchLabel").textContent = T.batchOf(Math.min(finishedInBatch + 1, batchTotal), batchTotal);
  } else {
    batchTotal = 0;
    $("#batchBar").classList.add("hidden");
  }
}

// ---------------------------------------------------------------- polling
async function poll() {
  try {
    const data = await api("/api/tracks");
    busy = data.busy;
    const editingIds = new Set([...dirtyFields].map((k) => k.split(":")[0]));
    // keep user-typed values: skip refresh of rows being edited
    tracks = data.tracks.map((nt) => {
      if (editingIds.has(nt.id)) {
        const old = tracks.find((o) => o.id === nt.id);
        if (old) return { ...nt, title: old.title, artist: old.artist, album: old.album, genre: old.genre };
      }
      return nt;
    });
    render();
    health.offline = false;
  } catch {
    health.offline = true;
  }
  showHealth();
  const fetching = tracks.some((t) => t.status === "fetching");
  schedulePoll(busy || fetching ? 1200 : 4000);
}

function schedulePoll(ms) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, ms);
}

async function refreshStats() {
  try {
    const s = await api("/api/stats");
    $("#statsText").textContent = T.statsLine(s.songs_30d, s.songs_365d, s.songs_all_time);
  } catch { /* noop */ }
  setTimeout(refreshStats, 15000);
}

// Download-engine health: YouTube 403s without a JS runtime, so say it up front.
async function refreshEngine() {
  try {
    const { ytdlp } = await api("/api/status");
    const problems = ytdlp.problems || [];
    const banner = $("#engineBanner");
    banner.textContent = problems.join(" ");
    banner.classList.toggle("hidden", !problems.length);
    health.engine = problems;
    showHealth();
  } catch { /* noop */ }
}

// The dot answers two questions, kept apart so one never clears the other:
// is the server reachable (every poll), and is the download engine sound
// (once, at load). Red while either is wrong.
const health = { offline: false, engine: [] };
function showHealth() {
  const problems = [...(health.offline ? [T.offline] : []), ...health.engine];
  $("#healthDot").classList.toggle("bad", problems.length > 0);
  $("#healthDot").title = problems.length ? problems.join("\n") : "healthy";
}

// ---------------------------------------------------------------- actions


async function addUrl(url) {
  if (!/^https?:\/\//i.test(url)) { toastError(T.notUrl); return null; }
  try {
    const res = await api("/api/tracks", { method: "POST", body: JSON.stringify({ url }) });
    if (res.duplicate) toast(T.duplicate);
    if (res.ids && res.ids.length) highlightId = res.ids[0];
    schedulePoll(150);
    return res;
  } catch (e) { toastError(e.message); return null; }
}

// The link field takes typed or pasted links; an empty field falls back to
// the clipboard so the button still works as a one-tap "paste".
async function addFromField() {
  const input = $("#urlInput");
  let text = input.value.trim();
  if (!text) {
    try { text = (await navigator.clipboard.readText()).trim(); } catch { /* blocked */ }
  }
  if (!text) { input.focus(); return; }
  // "youtu.be/abc" typed by hand: assume https rather than reject it.
  if (!/^https?:\/\//i.test(text) && /^[\w-]+(\.[\w-]+)+\/\S*$/.test(text)) text = `https://${text}`;
  if (await addUrl(text)) input.value = "";
}

const firstUrl = (text) => (text.match(/https?:\/\/\S+/i) || [])[0];

// Web Share Target landing (/share?…). Android share sheets from YouTube /
// SoundCloud drop the link inside the text/title field rather than a bare url,
// so pull the first http(s) URL out of whatever we were handed.
async function consumeShare() {
  if (location.pathname !== "/share") return;
  const p = new URLSearchParams(location.search);
  const blob = [p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" ");
  const match = blob.match(/https?:\/\/\S+/i);
  history.replaceState({}, "", "/"); // strip params so a reload won't re-add
  if (match) await addUrl(match[0]);
}

async function startBatch(ids = null, force = false) {
  const sel = $("#batchConcurrency").value;
  const body = { ids, concurrency: sel ? Number(sel) : null, force };
  try {
    const res = await api("/api/batch/start", { method: "POST", body: JSON.stringify(body) });
    if (res.needs_confirm) {
      const list = res.duplicates
        .map((d) => `• ${d.artist ? d.artist + " – " : ""}${d.title}`).join("\n");
      // the app's own dialog; anything but yes (Cancel, Escape, the backdrop)
      // skips the duplicates and downloads the rest, as the browser's did
      if (await askConfirm(`${T.dupConfirm(res.duplicates.length)}\n\n${list}`, T.dupAnyway, T.dupSkip)) {
        return startBatch(ids, true);                       // download anyway
      }
      const dupIds = new Set(res.duplicates.map((d) => d.id));
      const base = ids || tracks.filter((t) => t.status === "staged").map((t) => t.id);
      const rest = base.filter((id) => !dupIds.has(id));     // skip the duplicates
      if (rest.length) return startBatch(rest, true);
      return;
    }
    batchTotal = res.count;
    schedulePoll(150);
  } catch (e) { toastError(e.message); }
}

async function commitField(input) {
  const row = input.closest(".track");
  if (!row) return;
  const id = row.dataset.id;
  const field = input.dataset.field;
  dirtyFields.delete(`${id}:${field}`);
  const local = tracks.find((t) => t.id === id);
  if (local) local[field] = input.value;
  try {
    await api(`/api/tracks/${id}`, {
      method: "PATCH", body: JSON.stringify({ [field]: input.value }),
    });
    schedulePoll(200);
  } catch (e) { toastError(e.message); }
}

list.addEventListener("input", (e) => {
  const input = e.target.closest("input[data-field]");
  if (!input) return;
  const id = input.closest(".track")?.dataset.id;
  dirtyFields.add(`${id}:${input.dataset.field}`);
  const local = tracks.find((t) => t.id === id);
  if (local) local[input.dataset.field] = input.value;
});
list.addEventListener("focusout", (e) => {
  const input = e.target.closest("input[data-field]");
  if (input) commitField(input);
});
list.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("input[data-field]")) e.target.blur();
});

// Phones: a tap anywhere on a compact row opens it for editing.
function openRow(id) {
  openId = id;
  render();
  const row = list.querySelector(`.track[data-id="${id}"]`);
  if (row) requestAnimationFrame(() => row.scrollIntoView({ behavior: "smooth", block: "nearest" }));
}

list.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) {
    const row = e.target.closest(".track");
    if (row && narrow.matches && row.dataset.id !== openId && !row.classList.contains("is-fetching")) {
      openRow(row.dataset.id);
    }
    return;
  }
  const row = btn.closest(".track");
  const id = row?.dataset.id;
  const act = btn.dataset.act;
  try {
    if (act === "why") {
      if (errOpen.has(id)) errOpen.delete(id); else errOpen.add(id);
      render();
    } else if (act === "collapse") {
      openId = null;
      render();
    } else if (act === "genre") {
      const input = row.querySelector('input[data-field="genre"]');
      input.value = input.value === btn.dataset.genre ? "" : btn.dataset.genre; // tap again to clear
      await commitField(input);
      render();
    } else if (act === "remove") {
      await api(`/api/tracks/${id}`, { method: "DELETE" });
      tracks = tracks.filter((t) => t.id !== id);
      if (openId === id) openId = null;
      render();
    } else if (act === "retry") {
      await api(`/api/tracks/${id}/retry`, { method: "POST" });
      schedulePoll(150);
    } else if (act === "download-one") {
      await startBatch([id]);
    } else if (act === "path") {
      const t = tracks.find((x) => x.id === id);
      if (t?.file_path) {
        try { await navigator.clipboard.writeText(t.file_path); toast(T.copyPath); }
        catch { prompt("", t.file_path); }
      }
    } else if (act === "cover") {
      pickStagedCover(id);
    } else if (act === "restore") {
      await restoreDownload(tracks.find((x) => x.id === id));
    } else if (act === "dup-open") {
      const t = tracks.find((x) => x.id === id);
      if (t?.duplicate_of) openSheet(t.duplicate_of); // library.js: the track's sheet
    }
  } catch (err) { toastError(err.message); }
});

// A finished download whose file is in the Library trash: put it back, asked
// first like the Library's own Restore. The texts are library.js's (lib*).
async function restoreDownload(t) {
  if (!t?.library_id) return;
  if (!(await askConfirm(T.libRestoreAsk(t.title), T.libRestore, T.cancel))) return;
  try {
    await api(`/api/library/${t.library_id}/restore`, { method: "POST" });
    toast(T.libRestored(t.title));
  } catch (e) {
    toastError(e.status === 409 ? T.libRestoreTaken : e.message);
  }
  schedulePoll(150);
}

// A staged download's cover: a searched image is set by its URL, an upload is
// stored with the track; either way the row refreshes.
function pickStagedCover(id) {
  const t = tracks.find((x) => x.id === id);
  const done = () => { $("#coverModal").classList.add("hidden"); toast(T.coverSet); schedulePoll(150); };
  openCoverModal([t?.artist, t?.title].filter(Boolean).join(" "), {
    url: async (full) => {
      try {
        await api(`/api/tracks/${id}`, { method: "PATCH", body: JSON.stringify({ cover_url: full }) });
        done();
      } catch (err) { toastError(err.message); }
    },
    file: async (file) => {
      const fd = new FormData();
      fd.append("file", file);
      try {
        const res = await request(`/api/tracks/${id}/cover`, { method: "POST", body: fd });
        if (!res.ok) throw await errorOf(res);
        done();
      } catch (err) { toastError(err.message); }
    },
  });
}

// --------------------------------------------------------- settings modal
async function openSettings() {
  // Open first, fill in when the values arrive: a slow fetch must not make
  // the panel pop up after the user has already pressed Escape.
  const panel = $("#settingsModal");
  const save = $("#btnSaveSettings");
  // Server settings can't be edited or saved until the current values are in.
  // The theme is local to this device, so it works straight away.
  const gated = panel.querySelectorAll("[data-server]");
  const gate = (on) => gated.forEach((el) => { el.inert = on; });
  save.disabled = true;
  gate(true);
  applyTheme(themePref);
  settingsShown = null;
  panel.classList.remove("hidden");
  try { settingsCache = await api("/api/settings"); } catch (e) { toastError(e.message); return; }
  if (panel.classList.contains("hidden")) return;
  $("#setFormat").value = settingsCache.output_format;
  $("#setConcurrency").value = settingsCache.concurrency;
  $("#setTemplate").value = settingsCache.filename_template;
  $("#setLibrary").value = settingsCache.library_root;
  $("#setLanguage").value = settingsCache.language;
  $("#setTrashDays").value = settingsCache.trash_days ?? 30;
  $("#setEditDays").value = settingsCache.edit_history_days ?? 30;
  settingsShown = JSON.stringify(settingsForm());
  save.disabled = false;
  gate(false);
}

// What Save would send. An empty days field keeps the current value (JSON
// drops undefined).
function settingsForm() {
  return {
    output_format: $("#setFormat").value,
    concurrency: Number($("#setConcurrency").value) || 2,
    filename_template: $("#setTemplate").value,
    library_root: $("#setLibrary").value,
    language: $("#setLanguage").value,
    trash_days: days("#setTrashDays"),
    edit_history_days: days("#setEditDays"),
  };
}
// The form as it was filled in; closing with a change asks first (audit C).
let settingsShown = null;
guardClose($("#settingsModal"), () => !settingsShown || JSON.stringify(settingsForm()) === settingsShown
  || askConfirm(T.discardAsk, T.discard, T.keepEditing, { danger: true }));

// A number of days from a settings field; empty means "keep the current value".
function days(sel) {
  const v = $(sel).value.trim();
  return v === "" ? undefined : Math.max(0, Math.round(Number(v) || 0));
}

$("#btnSaveSettings").addEventListener("click", async () => {
  try {
    const data = await api("/api/settings", { method: "PUT", body: JSON.stringify(settingsForm()) });
    $("#settingsModal").classList.add("hidden");
    toast(T.saved);
    applyLang(data.language);
  } catch (e) { toastError(e.message); }
});

$("#btnPurgeCompleted").addEventListener("click", async () => {
  const res = await api("/api/purge", { method: "POST", body: JSON.stringify({ scope: "completed" }) });
  toast(T.purged(res.purged));
  schedulePoll(100);
});
$("#btnPurgeHistory").addEventListener("click", async () => {
  const res = await api("/api/purge", { method: "POST", body: JSON.stringify({ scope: "history" }) });
  toast(T.purged(res.purged));
});

// ---------------------------------------------------------- folder picker
const PICK = {
  library: { input: "#setLibrary" },
};
let picker = null; // { conf, cur }

async function openPicker(kind) {
  const conf = PICK[kind];
  picker = { conf, cur: "" };
  $("#pickerModal").classList.remove("hidden");
  await loadPicker($(conf.input).value.trim());
}

async function loadPicker(path) {
  let res;
  try {
    res = await api(`/api/fs/list?path=${encodeURIComponent(path)}`);
  } catch (e) {
    if (path) { loadPicker(""); return; } // unreachable path -> fall back to roots
    toastError(e.message);
    return;
  }
  picker.cur = res.path;
  $("#pickerPath").textContent = res.path || "—";
  const rows = [];
  if (res.parent !== null) {
    rows.push(`<button type="button" class="picker-row up" data-nav="${esc(res.parent)}">${I.up} ..</button>`);
  }
  rows.push(...res.dirs.map((d) =>
    `<button type="button" class="picker-row dir" data-nav="${esc(d.path)}">${I.folder} ${esc(d.name)}</button>`));
  $("#pickerList").innerHTML = rows.join("") || "<small>—</small>";
}

$("#pickerList").addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  if (nav) loadPicker(nav.dataset.nav);
});

$("#btnPickerSelect").addEventListener("click", () => {
  if (!picker || !picker.cur) return; // drive list has no selectable path
  $(picker.conf.input).value = picker.cur;
  $("#pickerModal").classList.add("hidden");
});

document.querySelectorAll("[data-pick]").forEach((btn) =>
  btn.addEventListener("click", (e) => { e.preventDefault(); openPicker(btn.dataset.pick); }));

// --------------------------------------------------------------- wire up
$("#addForm").addEventListener("submit", (e) => { e.preventDefault(); addFromField(); });
// Pasting a link into the field adds it straight away.
$("#urlInput").addEventListener("paste", (e) => {
  const url = firstUrl(e.clipboardData?.getData("text") || "");
  if (url) { e.preventDefault(); addUrl(url); }
});
// ...and so does pasting anywhere that isn't a text field.
document.addEventListener("paste", (e) => {
  if (e.target.closest("input, textarea, [contenteditable]")) return;
  const url = firstUrl(e.clipboardData?.getData("text") || "");
  if (url) { e.preventDefault(); addUrl(url); }
});
$("#btnDownload").addEventListener("click", () => startBatch(null));
$("#btnCancel").addEventListener("click", async () => {
  await api("/api/batch/cancel", { method: "POST" });
  schedulePoll(150);
});
$("#btnSettings").addEventListener("click", openSettings);

async function loadGenres() {
  try {
    const r = await api("/api/library/rules");
    genreBasePicks = r.genre_picks || [];
    libRules.year = r.year_range || null;
    libRules.source = r.source_pattern ? new RegExp(r.source_pattern, "i") : null;
    $("#genres").innerHTML = (r.genres || []).map((g) => `<option value="${g}">`).join("");
  } catch { /* the picker is optional: no list, free typing */ }
}

// The list and the toast keep clear of the deck, whatever its height (batch
// bar, safe area). Ignore 0: the deck hides while a row field has the keyboard.
const dock = $(".dock");
new ResizeObserver(() => {
  if (dock.offsetHeight) document.documentElement.style.setProperty("--dock-h", `${dock.offsetHeight}px`);
}).observe(dock);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => { /* PWA install optional */ });
}

// With a paired server, ask where this window downloads; "here" holds until
// the window closes (docs/design/set-requests.md, 3.2).
function showLanding(serverUrl) {
  const landing = $("#landing");
  landing.classList.remove("hidden");
  $("#landingServer").onclick = () => { location.href = serverUrl; };
  $("#landingHere").onclick = () => {
    sessionStorage.setItem("gsmHere", "1");
    landing.classList.add("hidden");
  };
  $("#landingServer").focus();
}

(async function init() {
  try {
    const s = await api("/api/settings");
    applyLang(s.language);
    $("#batchConcurrency").options[0].text = `×${s.concurrency}`;
    if (s.server_url && !sessionStorage.getItem("gsmHere")) showLanding(s.server_url);
  } catch { applyLang("en"); }
  await loadGenres();
  poll();
  refreshStats();
  refreshEngine();
  consumeShare();
})();
