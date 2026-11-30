/* GetSetMix: batch editing (docs/design/batch-editing.md 4.3, 4.4, 4.10).
   The bulk bar's *Edit tags* opens one dialog in three steps, the same on a
   phone (a sheet) and a computer (centred):
   1 What: a cleanup (cleanup.js) or changes to fields written as sentences
     (*Set Genre to …*), with what the tracks hold now under each and a live
     summary: a dry run of the server, nothing stored;
   2 Check: *Next* stores the preview; its changes, grouped by track, each
     one can be left out;
   3 Done: *Apply* writes exactly those, one file at a time, with the
     progress, *Stop*, the outcome, *Try again* and *Undo*. Closing during
     the apply leaves it running, and a toast says when it is done.
   The History lists past edits, each with Undo while it can be undone. */
import { $, api, errorOf, esc, libRules, narrow, request, toast, toastAction, toastError } from "./core.js";
import { lang, num, plural, serverError, STR, T } from "./i18n.js";
import { cleanupOpen, cleanupReset, cleanupSetId, cleanupSteps } from "./cleanup.js";
import { addSelAction, libChanged, selection } from "./library.js";

const SKIP_IT = {
  "read-only format": "formato in sola lettura", "damaged file": "file danneggiato",
  "in the trash": "nel cestino", "not on disk": "non sul disco",
  "not in the library": "non più nella libreria", "no such track": "brano non trovato",
};
Object.assign(STR.en, {
  edEditTags: "Edit tags",
  edTitle: (n) => plural(n, "Edit 1 track", "Edit {n} tracks"),
  edStep: { 1: "1 of 3 · What", 2: "2 of 3 · Check", 3: "3 of 3 · Done" },
  edModeCleanup: "Clean up", edModeCleanupHint: "Tidy titles, artists and genres with a set of rules",
  edModeFields: "Change fields", edModeFieldsHint: "Set, replace, add or clear a value",
  edVerbWord: "What to do", edFieldWord: "Which field", edWhereWord: "Where",
  edVerb: { set: "Set", replace: "Replace", add: "Add", clear: "Clear" },
  edTo: "to", edIn: "in", edWith: "with", edWhere: { before: "before", after: "after" },
  edValuePh: "New value", edFind: "Text to find", edWithPh: "New text", edAddPh: "Text to add",
  edWord: "Whole words", edCase: "Match case",
  edAddRow: "+ Add a change", edRemoveRow: "Remove this change",
  edAddCond: "+ Add a condition", edRemoveCond: "Remove this condition", edWhen: "where",
  edMatchWord: "Which conditions", edMatch: { all: "all of these", any: "any of these" },
  edTestWord: "How to compare",
  edTest: { contains: "contains", not_contains: "doesn't contain", is: "is", is_not: "isn't",
    starts: "starts with", ends: "ends with", empty: "is empty", not_empty: "isn't empty",
    before: "before", after: "after" },
  edNow: "Now:", edEmpty: "empty", edMoreValues: (n) => plural(n, "1 more", "{n} more"),
  edCover: "Cover", edCoverPick: "Choose an image", edUploading: "Sending the image…",
  edCoverNew: "new image", edCoverNone: "no cover", edCoverHad: "its cover",
  edLiveEmpty: "Write a change to see what it does.", edCounting: "Counting the changes…",
  edNext: "Next", edBack: "Back",
  edStop: "Stop", edStopping: "Stopping after the file being written…",
  edStopped: "Stopped. Apply again to carry on, or undo what was written.",
  edAll: "All", edWarned: "With a warning", edKeepTrack: "Keep this track in the edit",
  edKeepChange: "Keep this change",
  edResend: (t, mb) => `${plural(t, "Each paired computer downloads 1 track again", "Each paired computer downloads {n} tracks again")} (${mb} MB).`,
  edCounts: (c, t) => `${plural(c, "1 change", "{n} changes")} on ${plural(t, "1 track", "{n} tracks")}`,
  edNothing: "Nothing to change: the tracks already hold this.",
  edNothingLeft: "Nothing left to write",
  edUnchanged: (n) => plural(n, "1 track already holds it.", "{n} tracks already hold it."),
  edSkipped: (list) => `Left out: ${list}.`,
  edWhy: (r) => r,
  edApply: (c, t) => `Change ${plural(c, "1 tag", "{n} tags")} on ${plural(t, "1 track", "{n} tracks")}`,
  edRetry: (n) => plural(n, "Try 1 file again", "Try {n} files again"),
  edWriting: (d, t) => `Writing: ${num(d)} of ${num(t)} files`,
  edDone: (n) => plural(n, "Written to 1 file.", "Written to {n} files."),
  edFailed: (n) => plural(n, "1 file could not be written.", "{n} files could not be written."),
  edConflict: (n) => plural(n, "1 file changed meanwhile and was left as it is.",
    "{n} files changed meanwhile and were left as they are."),
  edEditing: (n) => plural(n, "Editing 1 track…", "Editing {n} tracks…"),
  edEdited: (n) => plural(n, "Edited 1 track", "Edited {n} tracks"),
  edMore: (n) => plural(n, "and 1 more change", "and {n} more changes"),
  edWarn: { would_empty: "it would be empty: left out", too_long: "longer than 255 characters: left out",
    merges_values: "the file holds several values; they become this one" },
  edState: { pending: "", applied: "Written", failed: "Not written", conflict: "Changed meanwhile",
    blocked: "Left out", excluded: "Left out", undone: "Undone" },
  edUndo: "Undo", edHistory: "History", edHistoryEmpty: "No batch edits yet.",
  edUndoLabel: (what) => `Undo: ${what}`,
  edUndoing: "Undoing…",
  edLineUndone: { all: "Undone", some: "Partly undone" },
  edLineGone: "Can no longer be undone",
});
Object.assign(STR.it, {
  edEditTags: "Modifica tag",
  edTitle: (n) => plural(n, "Modifica 1 brano", "Modifica {n} brani"),
  edStep: { 1: "1 di 3 · Cosa", 2: "2 di 3 · Controlla", 3: "3 di 3 · Fatto" },
  edModeCleanup: "Pulisci", edModeCleanupHint: "Sistema titoli, artisti e generi con un insieme di regole",
  edModeFields: "Cambia i campi", edModeFieldsHint: "Imposta, sostituisci, aggiungi o svuota un valore",
  edVerbWord: "Cosa fare", edFieldWord: "Quale campo", edWhereWord: "Dove",
  edVerb: { set: "Imposta", replace: "Sostituisci", add: "Aggiungi", clear: "Svuota" },
  edTo: "a", edIn: "in", edWith: "con", edWhere: { before: "prima di", after: "dopo" },
  edValuePh: "Nuovo valore", edFind: "Testo da trovare", edWithPh: "Nuovo testo", edAddPh: "Testo da aggiungere",
  edWord: "Parole intere", edCase: "Maiuscole uguali",
  edAddRow: "+ Aggiungi una modifica", edRemoveRow: "Togli questa modifica",
  edAddCond: "+ Aggiungi una condizione", edRemoveCond: "Togli questa condizione", edWhen: "dove",
  edMatchWord: "Quali condizioni", edMatch: { all: "valgono tutte queste", any: "vale almeno una di queste" },
  edTestWord: "Come confrontare",
  edTest: { contains: "contiene", not_contains: "non contiene", is: "è", is_not: "non è",
    starts: "inizia con", ends: "finisce con", empty: "è vuoto", not_empty: "non è vuoto",
    before: "prima del", after: "dopo il" },
  edNow: "Ora:", edEmpty: "vuoto", edMoreValues: (n) => plural(n, "un altro", "altri {n}"),
  edCover: "Copertina", edCoverPick: "Scegli un'immagine", edUploading: "Invio dell'immagine…",
  edCoverNew: "nuova immagine", edCoverNone: "nessuna copertina", edCoverHad: "la sua copertina",
  edLiveEmpty: "Scrivi una modifica per vedere cosa fa.", edCounting: "Conto le modifiche…",
  edNext: "Avanti", edBack: "Indietro",
  edStop: "Ferma", edStopping: "Mi fermo dopo il file che sto scrivendo…",
  edStopped: "Fermata. Applica di nuovo per continuare, o annulla quello che è stato scritto.",
  edAll: "Tutte", edWarned: "Con un avviso", edKeepTrack: "Tieni questo brano nella modifica",
  edKeepChange: "Tieni questa modifica",
  edResend: (t, mb) => `${plural(t, "Ogni computer abbinato riscarica 1 brano", "Ogni computer abbinato riscarica {n} brani")} (${mb} MB).`,
  edCounts: (c, t) => `${plural(c, "1 modifica", "{n} modifiche")} su ${plural(t, "1 brano", "{n} brani")}`,
  edNothing: "Niente da cambiare: i brani hanno già questo.",
  edNothingLeft: "Non resta niente da scrivere",
  edUnchanged: (n) => plural(n, "1 brano lo ha già.", "{n} brani lo hanno già."),
  edSkipped: (list) => `Esclusi: ${list}.`,
  edWhy: (r) => SKIP_IT[r] || r,
  edApply: (c, t) => `Cambia ${plural(c, "1 tag", "{n} tag")} su ${plural(t, "1 brano", "{n} brani")}`,
  edRetry: (n) => plural(n, "Riprova 1 file", "Riprova {n} file"),
  edWriting: (d, t) => `Scrittura: ${num(d)} file su ${num(t)}`,
  edDone: (n) => plural(n, "Scritto in 1 file.", "Scritto in {n} file."),
  edFailed: (n) => plural(n, "1 file non è stato scritto.", "{n} file non sono stati scritti."),
  edConflict: (n) => plural(n, "1 file è cambiato nel frattempo ed è rimasto com'era.",
    "{n} file sono cambiati nel frattempo e sono rimasti com'erano."),
  edEditing: (n) => plural(n, "Modifica di 1 brano…", "Modifica di {n} brani…"),
  edEdited: (n) => plural(n, "Modificato 1 brano", "Modificati {n} brani"),
  edMore: (n) => plural(n, "e un'altra modifica", "e altre {n} modifiche"),
  edWarn: { would_empty: "resterebbe vuoto: escluso", too_long: "più lungo di 255 caratteri: escluso",
    merges_values: "il file ha più valori; diventano questo" },
  edState: { pending: "", applied: "Scritto", failed: "Non scritto", conflict: "Cambiato nel frattempo",
    blocked: "Escluso", excluded: "Escluso", undone: "Annullato" },
  edUndo: "Annulla", edHistory: "Cronologia", edHistoryEmpty: "Ancora nessuna modifica in blocco.",
  edUndoLabel: (what) => `Annulla: ${what}`,
  edUndoing: "Annullamento…",
  edLineUndone: { all: "Annullata", some: "Annullata in parte" },
  edLineGone: "Non si può più annullare",
});

const SHOWN = 500;        // changes listed in step 2; the rest are counted
const POLL_MS = 600;      // how often the progress of an apply is read
const LIVE_MS = 500;      // the live summary waits this long after the last change
const HELD_IDS = 1000;    // past this many ids the *Now:* hint is not asked for (a URL's length)
const FIELD_LABEL = { title: "libTitle", artist: "libArtist", album: "album", genre: "genre",
  year: "libYear", comment: "libComment", cover: "edCover" };
const FIELDS = ["title", "artist", "album", "genre", "year", "comment"];
const TEXT = ["title", "artist", "album", "genre", "comment"];
// Which fields each verb takes, as the server's operations allow them: the
// title and the artist cannot be cleared, the year is only set or cleared.
const VERB_FIELDS = { set: [...FIELDS, "cover"], replace: TEXT, add: TEXT,
  clear: ["album", "genre", "year", "comment", "cover"] };
const VERBS = ["set", "replace", "add", "clear"];
// Conditions on a change (design 4.11): the comparisons each field takes, as
// the server's rules.py checks them; at most 10 per change and 20 changes.
const TEXT_TESTS = ["contains", "not_contains", "is", "is_not", "starts", "ends", "empty", "not_empty"];
const YEAR_TESTS = ["is", "before", "after", "empty", "not_empty"];
const VALUELESS = ["empty", "not_empty"];
const MAX_CONDS = 10;
const MAX_ROWS = 20;

const modal = $("#edModal");
const Ed = { sel: null, count: 0, mode: "", rows: [], held: null, row: 0, seq: 0, gen: 0, liveTimer: null,
  dry: null, liveError: "", edit: null, busy: false, items: [], filter: "all", phone: false };

const fieldName = (f) => T[FIELD_LABEL[f]] || f;
const edSelection = () => (Ed.sel.all ? { filter: Ed.sel.filter } : { ids: Ed.sel.ids });

// ------------------------------------------------------------ the steps
function edStep(n) {
  modal.dataset.step = String(n);
  $("#edStep").textContent = T.edStep[n];
  modal.querySelector(".modal-body").scrollTop = 0;
}

// What steps 2 and 3 showed goes; step 1 is kept.
function edReset() {
  Ed.edit = null;
  for (const id of ["#edApply", "#edUndo", "#edResult", "#edProgress", "#edStop"]) $(id).classList.add("hidden");
  $("#edList").innerHTML = "";
  $("#edFilter").innerHTML = "";
  Ed.items = [];
  Ed.filter = "all";
}

function edOpen() {
  const sel = selection();
  if (!sel.count) return;
  Object.assign(Ed, { sel, count: sel.count, mode: "", rows: [], held: null, dry: null, liveError: "" });
  Ed.seq += 1;   // answers still on their way are for the dialog that was
  Ed.gen += 1;
  clearTimeout(Ed.liveTimer);
  edReset();
  cleanupReset();
  $("#edTitle").textContent = T.edTitle(Ed.count);
  Ed.phone = narrow.matches;
  modal.classList.toggle("ed-phone", Ed.phone);
  edMode("");
  edStep(1);
  modal.classList.remove("hidden");
  modal.querySelector(".ed-choice").focus();
  edHeld();
}

// Clean up or Change fields: the step shows only the one picked.
function edMode(mode) {
  Ed.mode = mode;
  Ed.dry = null;   // a summary of the other choice says nothing about this one
  Ed.liveError = "";
  $("#edWhat").dataset.mode = mode;
  modal.querySelectorAll(".ed-choice").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  if (mode === "cleanup") {   // its cleanup-change starts the live summary
    $("#edLive").classList.add("is-loading");
    $("#edLiveCounts").textContent = T.edCounting;
    $("#edLiveFirst").innerHTML = "";
    $("#edNext").disabled = true;
    cleanupOpen();
  }
  if (mode === "fields") {
    if (!Ed.rows.length) edAddRow();
    else edRowsPaint();
    edLiveSoon();
  }
  if (!mode) edLivePaint();
}
modal.querySelectorAll(".ed-choice").forEach((b) => b.addEventListener("click", () => {
  if (Ed.mode === b.dataset.mode) return;
  edMode(b.dataset.mode);
  if (b.dataset.mode === "fields") $("#edRows .ed-s:last-child input, #edRows .ed-s:last-child select")?.focus();
}));
$("#edCleanup").addEventListener("cleanup-change", () => { if (Ed.mode === "cleanup") edLiveSoon(); });

// ----------------------------------------------- the sentences (fields)
function edNewRow() {
  Ed.row += 1;
  return { id: Ed.row, verb: "set", field: "genre", value: "", find: "", with: "", word: false, kase: false,
    where: "after", source: null, fileName: "", uploading: false, match: "all", conds: [] };
}

function edNewCond() {
  Ed.row += 1;   // one counter: a condition's id never meets a row's
  return { id: Ed.row, field: "artist", test: "contains", value: "" };
}

function edAddRow() {
  Ed.rows.push(edNewRow());
  edRowsPaint();
  edLiveSoon();
}

const edRowOf = (el) => Ed.rows.find((r) => r.id === Number(el.closest(".ed-s").dataset.row));
const edCondOf = (r, el) => r.conds.find((c) => c.id === Number(el.closest(".ed-cond").dataset.cond));

function edInput(cls, value, ph, extra = "") {
  return `<input class="ed-in ${cls}" type="text" spellcheck="false" value="${esc(value)}" placeholder="${esc(ph)}" aria-label="${esc(ph)}"${extra} />`;
}

function edSelect(cls, label, options, chosen) {
  return `<select class="ed-select ${cls}" aria-label="${esc(label)}">${options.map(([v, text]) =>
    `<option value="${esc(v)}"${v === chosen ? " selected" : ""}>${esc(text)}</option>`).join("")}</select>`;
}

// One change as a sentence: the verb first, the rest of the row follows it.
function edRowHtml(r) {
  const w = (t) => `<span class="ed-w">${esc(t)}</span>`;
  const verb = edSelect("ed-verb", T.edVerbWord, VERBS.map((v) => [v, T.edVerb[v]]), r.verb);
  const field = edSelect("ed-field", T.edFieldWord, VERB_FIELDS[r.verb].map((f) => [f, fieldName(f)]), r.field);
  let body;
  if (r.verb === "set" && r.field === "cover") {
    body = `${verb}${field}${w(T.edTo)}<label class="ed-pick"><input class="ed-file-in" type="file" accept="image/jpeg,image/png,image/webp" />
      <span>${esc(r.uploading ? T.edUploading : r.fileName || T.edCoverPick)}</span></label>`;
  } else if (r.verb === "set") {
    const extra = r.field === "genre" ? ' list="genres"' : r.field === "year" ? ' inputmode="numeric" maxlength="4"' : "";
    body = `${verb}${field}${w(T.edTo)}${edInput("ed-v", r.value, T.edValuePh, extra)}`;
  } else if (r.verb === "replace") {
    body = `${verb}${w(T.edIn)}${field}${edInput("ed-find", r.find, T.edFind)}${w(T.edWith)}${edInput("ed-with", r.with, T.edWithPh)}
      <span class="ed-checks"><label class="ed-check"><input class="ed-word" type="checkbox"${r.word ? " checked" : ""} /> ${esc(T.edWord)}</label>
      <label class="ed-check"><input class="ed-case" type="checkbox"${r.kase ? " checked" : ""} /> ${esc(T.edCase)}</label></span>`;
  } else if (r.verb === "add") {
    const where = edSelect("ed-where", T.edWhereWord, [["before", T.edWhere.before], ["after", T.edWhere.after]], r.where);
    body = `${verb}${edInput("ed-v", r.value, T.edAddPh, r.field === "genre" ? ' list="genres"' : "")}${where}${field}`;
  } else {
    body = `${verb}${field}`;
  }
  const i = Ed.rows.indexOf(r);
  const btn = (cls, label, icon, off) => `<button type="button" class="icon-btn ${cls}" aria-label="${esc(label)}" title="${esc(label)}"${off ? " disabled" : ""}>${icon}</button>`;
  return `<div class="ed-s" data-row="${r.id}" data-verb="${r.verb}">
    <div class="ed-sentence">${body}</div>
    <div class="ed-row-acts">${btn("ed-up", T.edUp, "↑", i === 0)}${btn("ed-down", T.edDown, "↓", i === Ed.rows.length - 1)}${btn("ed-remove", T.edRemoveRow, '<svg viewBox="0 0 24 24"><use href="#i-close" /></svg>', false)}</div>
    ${edNowHtml(r)}
    ${edWhenHtml(r)}
  </div>`;
}

// The change's conditions: *where*, then all or any once there are two.
function edWhenHtml(r) {
  const n = r.conds.length;
  const head = n ? `<div class="ed-when-head"><span class="ed-w">${esc(T.edWhen)}</span>${n > 1
    ? edSelect("ed-match", T.edMatchWord, [["all", T.edMatch.all], ["any", T.edMatch.any]], r.match) : ""}</div>` : "";
  const add = n < MAX_CONDS ? `<button type="button" class="ed-link ed-add-cond">${esc(T.edAddCond)}</button>` : "";
  return `<div class="ed-when${n ? " has-conds" : ""}">${head}${r.conds.map(edCondHtml).join("")}${add}</div>`;
}

function edCondHtml(c) {
  const year = c.field === "year";
  const field = edSelect("ed-cfield", T.edFieldWord, FIELDS.map((f) => [f, fieldName(f)]), c.field);
  const test = edSelect("ed-ctest", T.edTestWord, (year ? YEAR_TESTS : TEXT_TESTS).map((t) => [t, T.edTest[t]]), c.test);
  const valued = !VALUELESS.includes(c.test);
  const value = valued ? edInput("ed-cv", c.value, year ? T.libYear : T.edValuePh,
    year ? ' inputmode="numeric" maxlength="4"' : c.field === "genre" ? ' list="genres"' : "") : "";
  return `<div class="ed-cond" data-cond="${c.id}">
    <div class="ed-sentence">${field}${test}${value}</div>
    <button type="button" class="icon-btn ed-cremove" aria-label="${esc(T.edRemoveCond)}" title="${esc(T.edRemoveCond)}"><svg viewBox="0 0 24 24"><use href="#i-close" /></svg></button>
    ${valued ? edNowFor(c.field) : ""}
  </div>`;
}

// What the tracks hold now in the row's field: a tap on a value fills it in.
function edNowHtml(r) {
  return ["set", "replace"].includes(r.verb) && r.field !== "cover" ? edNowFor(r.field) : "";
}
function edNowFor(field) {
  if (!Ed.held) return "";
  const h = Ed.held.fields[field];
  if (!h || (!h.values.length && !h.empty)) return "";
  const bits = h.values.map((v) => `<button type="button" class="ed-now-v" data-v="${esc(String(v.value))}">${esc(String(v.value))} <span>(${num(v.count)})</span></button>`);
  if (h.empty) bits.push(`<span class="ed-now-e">${esc(T.edEmpty)} (${num(h.empty)})</span>`);
  const more = h.distinct - h.values.length;
  if (more > 0) bits.push(`<span class="ed-now-e">${esc(T.edMoreValues(more))}</span>`);
  return `<p class="ed-now"><span class="ed-now-k">${esc(T.edNow)}</span> ${bits.join('<span class="ed-dot" aria-hidden="true">·</span>')}</p>`;
}

function edRowsPaint() {
  $("#edRows").innerHTML = Ed.rows.map(edRowHtml).join("");
  $("#edAddRow").classList.toggle("hidden", Ed.rows.length >= MAX_ROWS);
  edRowsCheck();
}

function edRowPaint(r, focus) {
  const el = $(`#edRows .ed-s[data-row="${r.id}"]`);
  if (!el) return;
  el.outerHTML = edRowHtml(r);
  edRowsCheck();
  $(`#edRows .ed-s[data-row="${r.id}"] ${focus}`)?.focus();
}

// A year that is not one is marked where it was typed.
function edRowsCheck() {
  for (const r of Ed.rows) {
    const input = $(`#edRows .ed-s[data-row="${r.id}"] .ed-sentence .ed-v`);
    if (input) input.setAttribute("aria-invalid", String(r.verb === "set" && r.field === "year" && r.value.trim() !== "" && edYear(r.value) === null));
    for (const c of r.conds) {
      const cv = $(`#edRows .ed-cond[data-cond="${c.id}"] .ed-cv`);
      if (cv) cv.setAttribute("aria-invalid", String(c.field === "year" && c.value.trim() !== "" && !/^\d{4}$/.test(c.value.trim())));
    }
  }
}

function edYear(text) {
  const s = text.trim();
  const [lo, hi] = libRules.year || [1000, 9999];
  return /^\d{4}$/.test(s) && Number(s) >= lo && Number(s) <= hi ? Number(s) : null;
}

// A condition as the server takes it, or null while it is not written out yet.
function edCondStep(c) {
  if (VALUELESS.includes(c.test)) return { field: c.field, test: c.test };
  const v = c.value.trim();
  if (c.field === "year") return /^\d{4}$/.test(v) ? { field: c.field, test: c.test, value: Number(v) } : null;
  return v ? { field: c.field, test: c.test, value: c.value } : null;
}

// The step a row asks for, with its conditions. A condition not written out
// yet holds the whole change back: without it the change would reach tracks
// it is not meant for.
function edStepOf(r) {
  const step = edBareStep(r);
  const conds = r.conds.map(edCondStep);
  if (!step || conds.includes(null)) return null;
  return conds.length ? { ...step, when: { match: conds.length > 1 ? r.match : "all", if: conds } } : step;
}

// The step a row asks for, or null while it is not written out yet.
function edBareStep(r) {
  if (r.verb === "set" && r.field === "cover") return r.source ? { op: "set_cover", source: r.source } : null;
  if (r.verb === "clear") return r.field === "cover" ? { op: "clear_cover" } : { op: "clear", field: r.field };
  if (r.verb === "set") {
    if (r.field === "year") { const y = edYear(r.value); return y === null ? null : { op: "set", field: "year", value: y }; }
    return r.value.trim() ? { op: "set", field: r.field, value: r.value.trim() } : null;
  }
  if (r.verb === "replace") {
    return r.find ? { op: "replace", field: r.field, find: r.find, with: r.with,
      match: r.word ? "word" : "text", ignore_case: !r.kase } : null;
  }
  // Add: a space between the text and the value, unless one was typed
  const v = r.value;
  if (!v.trim()) return null;
  return r.where === "before" ? { op: "prepend", field: r.field, value: /\s$/.test(v) ? v : `${v} ` }
    : { op: "append", field: r.field, value: /^\s/.test(v) ? v : ` ${v}` };
}

$("#edRows").addEventListener("change", (e) => {
  const t = e.target;
  if (!t.closest(".ed-s")) return;
  const r = edRowOf(t);
  if (t.matches(".ed-match")) r.match = t.value;
  else if (t.matches(".ed-cfield, .ed-ctest")) {
    const c = edCondOf(r, t);
    if (t.matches(".ed-cfield")) {
      c.field = t.value;
      const tests = c.field === "year" ? YEAR_TESTS : TEXT_TESTS;
      if (!tests.includes(c.test)) c.test = tests[0];
    } else c.test = t.value;
    edRowPaint(r, `.ed-cond[data-cond="${c.id}"] ${t.matches(".ed-cfield") ? ".ed-cfield" : ".ed-ctest"}`);
  } else if (t.matches(".ed-verb")) {
    r.verb = t.value;
    if (!VERB_FIELDS[r.verb].includes(r.field)) r.field = VERB_FIELDS[r.verb].includes("genre") ? "genre" : VERB_FIELDS[r.verb][0];
    edRowPaint(r, ".ed-verb");
  } else if (t.matches(".ed-field")) {
    r.field = t.value;
    edRowPaint(r, ".ed-field");
  } else if (t.matches(".ed-where")) r.where = t.value;
  else if (t.matches(".ed-word")) r.word = t.checked;
  else if (t.matches(".ed-case")) r.kase = t.checked;
  else if (t.matches(".ed-file-in")) { edUpload(r, t.files[0]); return; }
  else return;
  edLiveSoon();
});
$("#edRows").addEventListener("input", (e) => {
  const t = e.target;
  if (!t.matches(".ed-in")) return;
  const r = edRowOf(t);
  if (t.matches(".ed-cv")) edCondOf(r, t).value = t.value;
  else if (t.matches(".ed-v")) r.value = t.value;
  else if (t.matches(".ed-find")) r.find = t.value;
  else if (t.matches(".ed-with")) r.with = t.value;
  edRowsCheck();
  edLiveSoon();
});
$("#edRows").addEventListener("click", (e) => {
  const move = e.target.closest(".ed-up, .ed-down");
  if (move) {   // changes run top to bottom: the order is the DJ's
    const r = edRowOf(move);
    const i = Ed.rows.indexOf(r);
    const j = i + (move.matches(".ed-up") ? -1 : 1);
    [Ed.rows[i], Ed.rows[j]] = [Ed.rows[j], Ed.rows[i]];
    edRowsPaint();
    const again = $(`#edRows .ed-s[data-row="${r.id}"] ${move.matches(".ed-up") ? ".ed-up" : ".ed-down"}`);
    (again && !again.disabled ? again : $(`#edRows .ed-s[data-row="${r.id}"] .ed-verb`)).focus();
    edLiveSoon();
    return;
  }
  const addCond = e.target.closest(".ed-add-cond");
  if (addCond) {
    const r = edRowOf(addCond);
    const c = edNewCond();
    r.conds.push(c);
    edRowPaint(r, `.ed-cond[data-cond="${c.id}"] .ed-cv`);
    edLiveSoon();
    return;
  }
  const dropCond = e.target.closest(".ed-cremove");
  if (dropCond) {
    const r = edRowOf(dropCond);
    const c = edCondOf(r, dropCond);
    r.conds = r.conds.filter((x) => x !== c);
    edRowPaint(r, ".ed-add-cond");
    edLiveSoon();
    return;
  }
  const remove = e.target.closest(".ed-remove");
  if (remove) {
    const r = edRowOf(remove);
    Ed.rows = Ed.rows.filter((x) => x !== r);
    edRowsPaint();
    $("#edAddRow").focus();
    edLiveSoon();
    return;
  }
  const pick = e.target.closest(".ed-now-v");
  if (pick && pick.closest(".ed-cond")) {
    const c = edCondOf(edRowOf(pick), pick);
    c.value = pick.dataset.v;
    const input = pick.closest(".ed-cond").querySelector(".ed-cv");
    if (input) { input.value = pick.dataset.v; input.focus(); }
    edRowsCheck();
    edLiveSoon();
    return;
  }
  if (pick) {
    const r = edRowOf(pick);
    const input = pick.closest(".ed-s").querySelector(r.verb === "replace" ? ".ed-sentence .ed-find" : ".ed-sentence .ed-v");
    if (r.verb === "replace") r.find = pick.dataset.v; else r.value = pick.dataset.v;
    if (input) { input.value = pick.dataset.v; input.focus(); }
    edRowsCheck();
    edLiveSoon();
  }
});
$("#edAddRow").addEventListener("click", () => {
  edAddRow();
  $("#edRows .ed-s:last-child .ed-v")?.focus();
});

// The image of *Set cover* is sent as soon as it is chosen, so the live
// summary can count it; the server keeps it until the edit is made.
async function edUpload(r, file) {
  r.source = null;
  r.fileName = file ? file.name : "";
  if (!file) { edRowPaint(r, ".ed-file-in"); edLiveSoon(); return; }
  r.uploading = true;
  edRowPaint(r, ".ed-file-in");
  try {
    const form = new FormData();
    form.append("file", file);
    const res = await request("/api/library/edits/covers", { method: "POST", body: form });
    if (!res.ok) throw await errorOf(res);
    r.source = (await res.json()).source;
  } catch (err) {
    r.fileName = "";
    toastError(err.message);
  } finally {
    r.uploading = false;
    edRowPaint(r, ".ed-file-in");
    edLiveSoon();
  }
}

// What the selected tracks hold now, for the hints: one request per dialog.
async function edHeld() {
  const s = Ed.sel;
  let query;
  if (s.all) query = new URLSearchParams({ values: "true", ...Object.fromEntries(Object.entries(s.filter).filter(([, v]) => v)) });
  else if (s.ids.length <= HELD_IDS) query = new URLSearchParams({ ids: s.ids.join(",") });
  else return;
  const gen = Ed.gen;
  try {
    const held = await api(`/api/library/facets?${query}`);
    if (gen !== Ed.gen) return;
    Ed.held = held;
    if (Ed.mode === "fields") {
      for (const r of Ed.rows) {
        const el = $(`#edRows .ed-s[data-row="${r.id}"]`);
        if (el && !el.querySelector(":scope > .ed-now")) el.querySelector(".ed-row-acts").insertAdjacentHTML("afterend", edNowHtml(r));
        for (const c of r.conds) {
          const ce = el && el.querySelector(`.ed-cond[data-cond="${c.id}"]`);
          if (ce && !ce.querySelector(".ed-now") && !VALUELESS.includes(c.test)) ce.insertAdjacentHTML("beforeend", edNowFor(c.field));
        }
      }
    }
  } catch { /* the hint helps; the dialog works without it */ }
}

// ------------------------------------------------- the live summary
function edWhat() {
  if (Ed.mode === "cleanup") {
    const steps = cleanupSteps();
    return steps.length ? { steps, ...(cleanupSetId() ? { ruleset_id: cleanupSetId() } : {}) } : null;
  }
  if (Ed.mode === "fields") {
    const steps = Ed.rows.map(edStepOf).filter(Boolean);
    return steps.length ? { steps } : null;
  }
  return null;
}

function edLiveSoon() {
  clearTimeout(Ed.liveTimer);
  Ed.seq += 1;
  const what = edWhat();
  if (!what) { Ed.dry = null; Ed.liveError = ""; edLivePaint(); return; }
  $("#edLive").classList.add("is-loading");
  if (!Ed.dry) { $("#edLiveCounts").textContent = T.edCounting; $("#edLiveFirst").innerHTML = ""; }
  $("#edNext").disabled = true;
  const seq = Ed.seq;
  Ed.liveTimer = setTimeout(() => edLive(seq, what), LIVE_MS);
}

async function edLive(seq, what) {
  try {
    const dry = await api("/api/library/edits", { method: "POST",
      body: JSON.stringify({ selection: edSelection(), ...what, dry: true }) });
    if (seq !== Ed.seq) return;
    Ed.dry = dry;
    Ed.liveError = "";
  } catch (err) {
    if (seq !== Ed.seq) return;
    Ed.dry = null;
    Ed.liveError = err.message;
  }
  edLivePaint();
}

function edNotes(c, resend) {
  const notes = [];
  if (c.unchanged && c.changes) notes.push(T.edUnchanged(c.unchanged));
  const skipped = Object.entries(c.skipped_by_reason || {});
  if (skipped.length) notes.push(T.edSkipped(skipped.map(([r, n]) => `${T.edWhy(r)} (${num(n)})`).join(", ")));
  if (resend && resend.tracks) {
    notes.push(T.edResend(resend.tracks, (resend.bytes / 1048576).toLocaleString(lang, { maximumFractionDigits: 1 })));
  }
  return notes.join(" ");
}

function edLivePaint() {
  const box = $("#edLive");
  box.classList.remove("is-loading");
  box.classList.toggle("is-error", Boolean(Ed.liveError));
  let text = "";
  let first = "";
  if (Ed.liveError) text = Ed.liveError;
  else if (!Ed.dry) text = Ed.mode === "cleanup" ? T.edNoRules : T.edLiveEmpty;
  else {
    const c = Ed.dry.counts;
    text = c.changes ? T.edCounts(c.changes, c.changed) : T.edNothing;
    const notes = edNotes(c);
    first = Ed.dry.first.map((ch) => {
      const { label, was, now } = edShown(ch);
      const name = ch.path.slice(ch.path.lastIndexOf("/") + 1);
      return `<li><span class="ed-live-file" title="${esc(ch.path)}">${esc(name)}</span>
        <span class="ed-change">${esc(label)}: <span class="ed-old">${was}</span> → <span class="ed-new">${now}</span></span></li>`;
    }).join("") + (notes ? `<li class="ed-more">${esc(notes)}</li>` : "");
  }
  $("#edLiveCounts").textContent = text;
  $("#edLiveFirst").innerHTML = first;
  $("#edNext").disabled = !(Ed.dry && Ed.dry.counts.changes);
}

// Next: the preview is made and stored, and step 2 shows it.
$("#edNext").addEventListener("click", async () => {
  const what = edWhat();
  if (!what || Ed.busy) return;
  Ed.busy = true;
  $("#edNext").disabled = true;
  try {
    const edit = await api("/api/library/edits", { method: "POST",
      body: JSON.stringify({ selection: edSelection(), ...what }) });
    edReset();
    Ed.edit = edit;
    edStep(2);
    await edShow(edit);
    $("#edApply").focus();
  } catch (err) {
    toastError(err.message);   // step 1 stays as it was
  } finally {
    Ed.busy = false;
    if (modal.dataset.step === "1") $("#edNext").disabled = !(Ed.dry && Ed.dry.counts.changes);
  }
});
function edBackToWhat() {
  edReset();
  edStep(1);
  $("#edNext").disabled = !(Ed.dry && Ed.dry.counts.changes);
}
$("#edBack").addEventListener("click", edBackToWhat);
// The phone's Back button on step 2 is the Back button; elsewhere it closes.
modal.addEventListener("layer-back", (e) => {
  if (modal.dataset.step !== "2") return;
  e.preventDefault();
  edBackToWhat();
});

// ------------------------------------------------------ 2 Check, 3 Done
function edSummary(edit) {
  const c = edit.counts;
  $("#edCounts").textContent = c.changes ? T.edCounts(c.changes, c.changed) : T.edNothing;
  $("#edNotes").textContent = edNotes(c, edit.state === "preview" ? edit.resend : null);
}

// The part of a value that changed, marked: what goes in <del>, what comes in <mark>.
function edDiff(before, after) {
  const a = String(before ?? ""), b = String(after ?? "");
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s += 1;
  const part = (t, tag) => esc(t.slice(0, p)) + (t.length - p - s > 0 ? `<${tag}>${esc(t.slice(p, t.length - s))}</${tag}>` : "") + esc(t.slice(t.length - s));
  return [part(a, "del"), part(b, "mark")];
}

// The changes, grouped by track (they come adjacent): a checkbox per track
// and per change while it is a preview, then what happened once written.
async function edList(edit) {
  const page = await api(`/api/library/edits/${edit.id}/changes?limit=${SHOWN}`);
  Ed.items = page.items;
  edFilters(edit);
  edRender();
}

function edFilters(edit) {
  const fields = Object.keys(edit.counts.by_field || {});
  const chips = [["all", T.edAll]];
  if (Ed.items.some((c) => c.warnings.length)) chips.push(["warn", T.edWarned]);
  if (fields.length > 1) fields.forEach((f) => chips.push([`field:${f}`, fieldName(f)]));
  if (!chips.some(([k]) => k === Ed.filter)) Ed.filter = "all";
  $("#edFilter").innerHTML = chips.length > 1 ? chips.map(([k, label]) =>
    `<button type="button" class="chip" data-filter="${esc(k)}" aria-pressed="${k === Ed.filter}">${esc(label)}</button>`).join("") : "";
}

// What a change shows: its field, before and after (cover: in words), and why not.
function edShown(c) {
  const label = fieldName(c.field);
  const warn = c.warnings.filter((w) => T.edWarn[w]).map((w) => T.edWarn[w]);
  const why = c.error ? serverError(c.error) : warn.join(" · ");
  const [was, now] = c.field === "cover"
    ? [esc(c.old ? T.edCoverHad : T.edCoverNone), esc(c.new ? T.edCoverNew : T.edCoverNone)]
    : edDiff(c.old, c.new);
  return { label, why, was, now };
}

function edRender() {
  const open = Ed.edit && Ed.edit.state === "preview";
  const shown = Ed.items.filter((c) => Ed.filter === "all" || (Ed.filter === "warn" ? c.warnings.length
    : c.field === Ed.filter.slice(6)));
  let groups = [];
  for (const c of shown) {
    if (!groups.length || groups[groups.length - 1].id !== c.file_id) groups.push({ id: c.file_id, path: c.path, items: [] });
    groups[groups.length - 1].items.push(c);
  }
  // Tracks with a warning first; once written, a phone shows only what failed.
  const warned = (g) => (g.items.some((c) => c.warnings.length) ? 0 : 1);
  groups.sort((x, y) => warned(x) - warned(y));
  if (Ed.phone) {
    if (!open) groups = groups.filter((g) => g.items.some((c) => c.state === "failed" || c.state === "conflict"));
    $("#edList").innerHTML = groups.map((g) => edCard(g, open)).join("");
    return;
  }
  const html = groups.map((g) => {
    const name = g.path.slice(g.path.lastIndexOf("/") + 1);
    const kept = g.items.some((c) => c.state === "pending");
    const can = g.items.some((c) => c.state === "pending" || c.state === "excluded");
    const box = open && can ? `<input type="checkbox" data-file="${g.id}" aria-label="${esc(T.edKeepTrack)}"${kept ? " checked" : ""} />` : "";
    return `<div class="ed-track">
      <label class="ed-file" title="${esc(g.path)}">${box}<span>${esc(name)}</span></label>
      ${g.items.map((c) => {
    const { label, why, was, now } = edShown(c);
    const cbox = open && c.state !== "blocked"
      ? `<input type="checkbox" data-change="${c.change_id}" aria-label="${esc(T.edKeepChange)}"${c.state === "pending" ? " checked" : ""} />` : "<span></span>";
    return `<div class="ed-row" data-state="${esc(c.state)}">${cbox}<span class="ed-change">${esc(label)}: <span class="ed-old">${was}</span> → <span class="ed-new">${now}</span></span><span class="ed-state">${esc(T.edState[c.state] || "")}</span>${why ? `<span class="ed-why">${esc(why)}</span>` : ""}</div>`;
  }).join("")}
    </div>`;
  });
  const more = Ed.edit ? Ed.edit.counts.changes - Ed.items.length : 0;
  $("#edList").innerHTML = html.join("") + (more > 0 ? `<p class="ed-more">${esc(T.edMore(more))}</p>` : "");
}

function edCard(g, open) {
  const name = g.path.slice(g.path.lastIndexOf("/") + 1);
  const kept = g.items.some((c) => c.state === "pending");
  const can = open && g.items.some((c) => c.state === "pending" || c.state === "excluded");
  const sw = can ? `<label class="ed-switch"><input type="checkbox" role="switch" data-file="${g.id}" aria-label="${esc(T.edKeepTrack)}"${kept ? " checked" : ""} /><span></span></label>` : "";
  return `<section class="ed-card" data-file="${g.id}">
    <header class="ed-card-head"><span class="ed-card-name" title="${esc(g.path)}">${esc(name)}</span>${sw}</header>
    ${g.items.map((c) => {
    const { label, why, was, now } = edShown(c);
    const live = open && c.state !== "blocked";
    return `<button type="button" class="ed-card-change" data-change="${c.change_id}" data-state="${esc(c.state)}" aria-pressed="${c.state !== "excluded" && c.state !== "blocked"}"${live ? "" : " disabled"}>
      <span class="ed-card-field">${esc(label)}</span><span class="ed-card-was">${was}</span><span class="ed-card-now">${now}</span>${why ? `<span class="ed-why">${esc(why)}</span>` : ""}</button>`;
  }).join("")}
  </section>`;
}

$("#edFilter").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-filter]");
  if (!chip) return;
  Ed.filter = chip.dataset.filter;
  $("#edFilter").querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === chip)));
  edRender();
});

// Leaving out a track or a change, or putting it back, before Apply: a
// checkbox or a switch, or a tap on a change's card.
async function edKeep(what, keep) {
  const edit = Ed.edit;
  if (!edit || edit.state !== "preview") return false;
  try {
    Ed.edit = await api(`/api/library/edits/${edit.id}`, {
      method: "PATCH", body: JSON.stringify({ [keep ? "include" : "exclude"]: what }),
    });
    edSummary(Ed.edit);
    edButton(Ed.edit);
    await edList(Ed.edit);
    return true;
  } catch (err) {
    toastError(err.message);
    return false;
  }
}
$("#edList").addEventListener("change", async (e) => {
  const box = e.target;
  if (box.matches("button") || !(box.dataset.file || box.dataset.change)) return;
  const what = box.dataset.file ? { files: [Number(box.dataset.file)] } : { changes: [Number(box.dataset.change)] };
  if (!(await edKeep(what, box.checked))) box.checked = !box.checked;
});
$("#edList").addEventListener("click", (e) => {
  const card = e.target.closest("button.ed-card-change");
  if (card && !card.disabled) edKeep({ changes: [Number(card.dataset.change)] }, card.getAttribute("aria-pressed") !== "true");
});

// Apply names the numbers; with all left out it says so and waits; after an
// apply it offers to try the failures again.
function edButton(edit) {
  const btn = $("#edApply");
  const s = edit.counts.by_state || {};
  const p = edit.progress;
  let text = "";
  btn.disabled = false;
  if (edit.state === "preview") {
    text = s.pending ? T.edApply(s.pending, p.files_total) : T.edNothingLeft;
    btn.disabled = !s.pending;
  } else if (edit.state === "cancelled" && (s.pending || s.failed)) text = T.edApply((s.pending || 0) + (s.failed || 0), p.files_total - p.files_done);
  else if (edit.state !== "applying" && s.failed) text = T.edRetry(p.files_failed);
  btn.textContent = text;
  btn.classList.toggle("hidden", !text);
  const undo = $("#edUndo");
  undo.classList.toggle("hidden", !edit.undoable || edit.state === "applying");
  undo.disabled = false;
}

async function edShow(edit) {
  edSummary(edit);
  await edList(edit);
  edButton(edit);
}

function edProgress(edit) {
  const p = edit.progress;
  const done = p.files_done + p.files_failed + p.files_conflict;
  $("#edProgress").classList.toggle("hidden", edit.state !== "applying");
  $("#edStop").classList.toggle("hidden", edit.state !== "applying");
  $("#edProgressText").textContent = T.edWriting(done, p.files_total);
  $("#edProgressFill").style.width = `${p.files_total ? ((done / p.files_total) * 100).toFixed(1) : 0}%`;
}

function edOutcome(edit) {
  const p = edit.progress;
  const lines = [];
  if (p.files_done) lines.push(T.edDone(p.files_done));
  if (p.files_failed) lines.push(T.edFailed(p.files_failed));
  if (p.files_conflict) lines.push(T.edConflict(p.files_conflict));
  if (edit.state === "cancelled") lines.push(T.edStopped);
  return lines.join(" ");
}

// Follow an apply until it ends. The dialog may be closed meanwhile: the
// write goes on, and a toast says when it is done, with Undo.
async function edFollow(id) {
  let edit;
  try {
    edit = await api(`/api/library/edits/${id}`);
  } catch {
    setTimeout(() => edFollow(id), POLL_MS * 3);
    return;
  }
  const here = Ed.edit && Ed.edit.id === id;
  if (here) { Ed.edit = edit; edProgress(edit); }
  if (edit.state === "applying") { setTimeout(() => edFollow(id), POLL_MS); return; }
  libChanged();
  if (!here) return;
  if (modal.classList.contains("hidden")) {
    const said = [T.edEdited(edit.progress.files_done), edit.progress.files_failed && T.edFailed(edit.progress.files_failed)]
      .filter(Boolean).join(" · ");
    if (edit.undoable) toastAction(said, T.edUndo, () => edUndoStart(id).then((u) => edHistoryFollow(u.id)).catch((err) => toastError(err.message)));
    else toast(said);
    return;
  }
  const el = $("#edResult");
  el.textContent = edOutcome(edit);
  el.classList.toggle("hidden", !el.textContent);
  edSummary(edit);   // the resend note was about the preview
  await edList(edit);
  edButton(edit);
}

$("#edApply").addEventListener("click", async () => {
  const edit = Ed.edit;
  if (!edit || Ed.busy) return;
  const btn = $("#edApply");
  btn.disabled = true;
  Ed.busy = true;
  try {
    Ed.edit = await api(`/api/library/edits/${edit.id}/apply`, { method: "POST" });
    edStep(3);
    btn.classList.add("hidden");
    $("#edResult").classList.add("hidden");
    edProgress(Ed.edit);
    edFollow(edit.id);
  } catch (err) {
    toastError(err.message);
    btn.disabled = false;
  } finally {
    Ed.busy = false;
  }
});

// Stop: the file in hand is finished, then the apply ends (`cancelled`).
$("#edStop").addEventListener("click", async () => {
  const edit = Ed.edit;
  if (!edit || edit.state !== "applying") return;
  $("#edStop").disabled = true;
  try {
    await api(`/api/library/edits/${edit.id}/cancel`, { method: "POST" });
    toast(T.edStopping);
  } catch (err) { toastError(err.message); } finally { $("#edStop").disabled = false; }
});

// Undo: a new edit that writes the old values back, followed like an apply.
async function edUndoStart(id) {
  const edit = await api(`/api/library/edits/${id}/undo`, { method: "POST" });
  toast(T.edUndoing);
  return edit;
}
$("#edUndo").addEventListener("click", async () => {
  const edit = Ed.edit;
  if (!edit || Ed.busy) return;
  Ed.busy = true;
  $("#edUndo").disabled = true;
  try {
    Ed.edit = await edUndoStart(edit.id);
    $("#edUndo").classList.add("hidden");
    $("#edApply").classList.add("hidden");
    $("#edResult").classList.add("hidden");
    edProgress(Ed.edit);
    edFollow(Ed.edit.id);
  } catch (err) {
    toastError(err.message);
    $("#edUndo").disabled = false;
  } finally {
    Ed.busy = false;
  }
});

// ------------------------------------------------------------ history
const histModal = $("#edHistoryModal");
const edLabel = (label) => (label.startsWith("undo: ") ? T.edUndoLabel(edLabel(label.slice(6))) : label);

function edLineHtml(e) {
  const when = new Date(e.applied_at || e.created_at).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" });
  const bits = [when];
  if (e.counts.changes) bits.push(T.edCounts(e.counts.changes, e.counts.changed));
  if (e.undone) bits.push(T.edLineUndone[e.undone]);
  else if (e.purged) bits.push(T.edLineGone);
  if (e.progress.files_failed) bits.push(T.edFailed(e.progress.files_failed));
  const undo = e.undoable ? `<button type="button" class="btn btn-quiet" data-undo="${e.id}">${esc(T.edUndo)}</button>` : "";
  return `<div class="ed-row ed-line" data-id="${e.id}">
    <span class="ed-line-what">${esc(edLabel(e.label))}</span>${undo}
    <span class="ed-line-meta">${esc(bits.join(" · "))}</span>
  </div>`;
}

async function edHistory() {
  try {
    const page = await api("/api/library/edits?limit=50");
    $("#edHistoryList").innerHTML = page.items.map(edLineHtml).join("");
    $("#edHistoryEmpty").classList.toggle("hidden", page.items.length > 0);
  } catch (err) { toastError(err.message); }
}

// Wait for an undo started outside the dialog, then say how it went.
async function edHistoryFollow(id) {
  try {
    const e = await api(`/api/library/edits/${id}`);
    if (e.state === "applying") { setTimeout(() => edHistoryFollow(id), POLL_MS); return; }
    const p = e.progress;
    toast([p.files_done && T.edDone(p.files_done), p.files_failed && T.edFailed(p.files_failed),
      p.files_conflict && T.edConflict(p.files_conflict)].filter(Boolean).join(" ") || T.edNothing);
  } catch (err) { toastError(err.message); }
  libChanged();
  if (!histModal.classList.contains("hidden")) edHistory();
}

$("#libHistoryBtn").addEventListener("click", () => {
  histModal.classList.remove("hidden");
  edHistory();
});
$("#edHistoryList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-undo]");
  if (!btn) return;
  btn.disabled = true;
  try {
    const started = await edUndoStart(Number(btn.dataset.undo));
    edHistoryFollow(started.id);
  } catch (err) {
    toastError(err.message);
    btn.disabled = false;
  }
});

// Closed: a live summary on its way is dropped; an apply carries on, and says so.
new MutationObserver(() => {
  if (!modal.classList.contains("hidden")) return;
  clearTimeout(Ed.liveTimer);
  Ed.seq += 1;
  if (Ed.edit && Ed.edit.state === "applying") toast(T.edEditing(Ed.edit.progress.files_total));
}).observe(modal, { attributes: true, attributeFilter: ["class"] });

// A language change: the texts set from code follow; what was chosen stays.
new MutationObserver(() => {
  if (!histModal.classList.contains("hidden")) edHistory();
  if (modal.classList.contains("hidden")) return;
  $("#edTitle").textContent = T.edTitle(Ed.count);
  $("#edStep").textContent = T.edStep[modal.dataset.step || 1];
  if (Ed.mode === "fields") edRowsPaint();
  if (modal.dataset.step === "1") edLivePaint();
  if (Ed.edit) { edSummary(Ed.edit); edButton(Ed.edit); edList(Ed.edit).catch(() => {}); }
}).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

addSelAction("edit", edOpen);
