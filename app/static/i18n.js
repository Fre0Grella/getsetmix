/* The UI's words, in English and Italian. Every module reads the current
   language's through T; a module with words of its own adds them to STR
   when it loads (library.js). The language is a server setting. */

export const STR = {
  it: {
    offline: "Il server non risponde",
    paste: "Aggiungi", download: "Scarica", stop: "Ferma",
    urlPh: "Incolla il link di una traccia o playlist",
    settings: "Impostazioni", save: "Salva", close: "Chiudi", search: "Cerca", link: "Link",
    discardAsk: "Scartare le modifiche?", discard: "Scarta", keepEditing: "Continua a modificare",
    dlProblem: {
      age: ["Verifica età", "Il sito chiede di accedere per confermare l'età: GetSetMix non può scaricare questo brano."],
      private: ["Privato", "Il brano è privato: solo chi l'ha caricato può ascoltarlo."],
      geo: ["Bloccato qui", "Il sito non offre questo brano in questo paese."],
      gone: ["Rimosso", "Il brano non è più online: controlla il link."],
      blocked: ["Rifiutato", "Il sito ha rifiutato il download: riprova più tardi."],
      unsupported: ["Link non valido", "GetSetMix non sa scaricare da questo link: incolla il link di un brano."],
      noaudio: ["Nessun audio", "Il sito non offre l'audio di questo brano."],
      network: ["Irraggiungibile", "Il sito non risponde: controlla la connessione e riprova."],
      disk: ["Disco pieno", "Il disco è pieno: libera spazio e riprova."],
      folder: ["Non scrivibile", "Non si può scrivere nella cartella della libreria: controllala nelle Impostazioni."],
      convert: ["Non convertito", "Non è stato possibile convertire l'audio: riprova, o scegli un altro formato nelle Impostazioni."],
      meta: ["Servono titolo e artista", "Scrivi il titolo e l'artista, poi scarica."],
      failed: ["Non riuscito", "Il download non è riuscito: il testo qui sotto dice perché."],
    },
    secDownloads: "Download", secLibrary: "Libreria",
    whereTitle: "Dove scarichi?",
    whereServer: "Sul server", whereServerHint: "Questo computer riceve le tracce ogni 15 minuti, o quando apri Rekordbox.",
    whereHere: "Su questo computer", whereHereHint: "Subito, per una richiesta durante il set: poi trascinala in Rekordbox.",
    secInterface: "Interfaccia", secMaintenance: "Manutenzione",
    outputFormat: "Formato", concurrency: "Download paralleli",
    template: "Nome file", libraryRoot: "Cartella libreria",
    trashDays: "Tieni i brani eliminati (giorni)",
    trashDaysHint: "Poi il cestino li cancella per sempre. 0 li tiene finché non svuoti il cestino.",
    editDays: "Annulla le modifiche in blocco per (giorni)",
    editDaysHint: "Dopo resta nella cronologia ma non si può più annullare. 0 la tiene annullabile per sempre.",
    browse: "Sfoglia", select: "Seleziona",
    pickerTitle: "Scegli un percorso",
    language: "Lingua", coverTitle: "Copertina", uploadCover: "Carica un'immagine",
    purgeCompleted: "Togli le righe finite", purgeHistory: "Dimentica i link",
    colTrack: "Traccia", album: "Album", genre: "Genere", colTime: "Durata", colStatus: "Stato",
    emptyTitle: "La cassa è ancora vuota",
    emptyHint: "Incolla qui sotto un link di YouTube o SoundCloud. Una playlist diventa una riga per traccia.",
    footSource: "Codice sorgente",
    footDocs: "Guida",
    footLicenses: "Licenze",
    footMadeBy: "Fatto con ❤️ da FreoGrella",
    footDonate: "☕ Dona",
    shareHint: "Su Android, installa GetSetMix e condividi i link direttamente da YouTube o SoundCloud.",
    pasteAnywhere: "funziona ovunque nella pagina",
    theme: "Tema", themeSystem: "Auto", themeLight: "Chiaro", themeDark: "Scuro",
    themeHint: "Vale solo per questo dispositivo.", doneEdit: "Fatto",
    fetching: u => `Lettura di ${u}`,
    ready: "Pronto", queued: "In coda", processing: p => `${p}%`,
    tagging: "Scrittura tag", done: "Nella libreria", retry: "Riprova", remove: "Rimuovi",
    inTrash: "Nel cestino", gone: "Non è più nella libreria",
    downloadOne: "Scarica questa", showPath: "Copia il percorso", changeCover: "Cambia copertina",
    downloading: "Download in corso", titlePh: "Titolo (obbligatorio)",
    artistPh: "Artista (obbligatorio)", albumPh: "Aggiungi album", genrePh: "Aggiungi genere",
    statsLine: (a, b, c) => `${a} negli ultimi 30 giorni · ${b} nell'anno · ${c} in totale`,
    notUrl: "Questo non sembra un link",
    duplicate: "Questo link è già stato scaricato",
    dupBadge: "Già presente?",
    dupOf: (t) => `Già nella libreria: “${t}”. Tocca per aprirlo.`,
    dupConfirm: (n) => plural(n, "1 brano sembra già nella tua libreria. Scaricarlo comunque?",
      "{n} brani sembrano già nella tua libreria. Scaricarli comunque?"),
    dupAnyway: "Scarica comunque", dupSkip: "Salta i duplicati",
    batchOf: (d, t) => `${d} di ${t}`,
    needMeta: "Servono titolo e artista",
    purged: n => `Eliminati ${n} elementi`, saved: "Impostazioni salvate",
    copyPath: "Percorso copiato", tokenPrompt: "Token di accesso:",
    coverSet: "Copertina aggiornata",
  },
  en: {
    offline: "The server does not answer",
    paste: "Add", download: "Download", stop: "Stop",
    urlPh: "Paste a track or playlist link",
    settings: "Settings", save: "Save", close: "Close", search: "Search", link: "Link",
    discardAsk: "Discard your changes?", discard: "Discard", keepEditing: "Keep editing",
    dlProblem: {
      age: ["Age check", "The site asks to sign in to confirm an age: GetSetMix cannot download this track."],
      private: ["Private", "The track is private: only whoever uploaded it can play it."],
      geo: ["Region locked", "The site does not offer this track in this country."],
      gone: ["Taken down", "The track is no longer online: check the link."],
      blocked: ["Refused", "The site refused the download: try again later."],
      unsupported: ["Bad link", "GetSetMix cannot download from this link: paste the link of one track."],
      noaudio: ["No audio", "The site offers no audio for this track."],
      network: ["Unreachable", "The site does not answer: check the connection and try again."],
      disk: ["Disk full", "The disk is full: free some space and try again."],
      folder: ["Can't write", "The library folder cannot be written: check it in Settings."],
      convert: ["Not converted", "The audio could not be converted: try again, or pick another format in Settings."],
      meta: ["Title and artist are required", "Fill in the title and the artist, then download."],
      failed: ["Failed", "The download failed: the text below says why."],
    },
    secDownloads: "Downloads", secLibrary: "Library",
    whereTitle: "Where to download?",
    whereServer: "On the server", whereServerHint: "This computer gets the tracks every 15 minutes, or when you open Rekordbox.",
    whereHere: "On this computer", whereHereHint: "Right away, for a request during a set: then drag it into Rekordbox.",
    secInterface: "Interface", secMaintenance: "Housekeeping",
    outputFormat: "Format", concurrency: "Parallel downloads",
    template: "File name", libraryRoot: "Library folder",
    trashDays: "Keep deleted tracks (days)",
    trashDaysHint: "Then the trash removes them for good. 0 keeps them until you empty the trash.",
    editDays: "Undo batch edits for (days)",
    editDaysHint: "After that an edit stays in the history but can no longer be undone. 0 keeps it undoable for good.",
    browse: "Browse", select: "Select",
    pickerTitle: "Choose a path",
    language: "Language", coverTitle: "Cover art", uploadCover: "Upload an image",
    purgeCompleted: "Clear finished rows", purgeHistory: "Forget link history",
    colTrack: "Track", album: "Album", genre: "Genre", colTime: "Time", colStatus: "Status",
    emptyTitle: "Nothing in the crate yet",
    emptyHint: "Paste a YouTube or SoundCloud link below. A playlist becomes one row per track.",
    footSource: "Source code",
    footDocs: "Docs",
    footLicenses: "Licenses",
    footMadeBy: "Made with ❤️ by FreoGrella",
    footDonate: "☕ Donate",
    shareHint: "On Android, install GetSetMix and share links to it straight from YouTube or SoundCloud.",
    pasteAnywhere: "works anywhere on this page",
    theme: "Theme", themeSystem: "Auto", themeLight: "Light", themeDark: "Dark",
    themeHint: "Applies to this device only.", doneEdit: "Done",
    fetching: u => `Reading ${u}`,
    ready: "Ready", queued: "Queued", processing: p => `${p}%`,
    tagging: "Writing tags", done: "In your library", retry: "Retry", remove: "Remove",
    inTrash: "In the trash", gone: "Not in your library anymore",
    downloadOne: "Download this one", showPath: "Copy file path", changeCover: "Change cover",
    downloading: "Downloading", titlePh: "Title (required)",
    artistPh: "Artist (required)", albumPh: "Add album", genrePh: "Add genre",
    statsLine: (a, b, c) => `${a} in the last 30 days · ${b} this year · ${c} all time`,
    notUrl: "That doesn't look like a link",
    duplicate: "This link was downloaded before",
    dupBadge: "Already owned?",
    dupOf: (t) => `Already in your library: “${t}”. Tap to open it.`,
    dupConfirm: (n) => plural(n, "1 track looks like it's already in your library. Download it anyway?",
      "{n} tracks look like they're already in your library. Download them anyway?"),
    dupAnyway: "Download anyway", dupSkip: "Skip the duplicates",
    batchOf: (d, t) => `${d} of ${t}`,
    needMeta: "Title and artist are required",
    purged: n => `Removed ${n} items`, saved: "Settings saved",
    copyPath: "Path copied", tokenPrompt: "Access token:",
    coverSet: "Cover updated",
  },
};

export let lang = "en";
export let T = STR[lang];

// The server writes its errors in English. These say them in Italian; a
// message not listed stays English. Each pattern matches one message of
// app/*.py, and tests/test_ui_words.py fails when a message has none.
const SERVER_ERRORS_IT = [
  [/^no such track$/, "Brano non trovato"],
  [/^at most (\d+) tracks at once$/, "Al massimo $1 brani alla volta"],
  [/^no such edit$/, "Modifica non trovata"],
  [/^another edit is being applied: wait for it to end$/, "Un'altra modifica è in corso: aspetta che finisca"],
  [/^nothing is left to apply$/, "Non resta nulla da applicare"],
  [/^nothing is left to undo$/, "Non resta nulla da annullare"],
  [/^this edit can no longer be undone$/, "Questa modifica non si può più annullare"],
  [/^a rule set needs a name of up to 100 characters$/, "Un insieme di regole vuole un nome di al massimo 100 caratteri"],
  [/^another rule set has this name$/, "Un altro insieme di regole ha questo nome"],
  [/^no such rule set$/, "Insieme di regole non trovato"],
  [/^that image upload is not kept here: upload it again$/, "Quell'immagine non è più qui: caricala di nuovo"],
  [/^the image is no longer kept$/, "L'immagine non è più conservata"],
  [/^the file is marked read-only on disk$/, "Il file è segnato in sola lettura sul disco"],
  [/^only an edit being applied can be stopped$/, "Si può fermare solo una modifica in corso"],
  [/^only a preview can be changed$/, "Si può cambiare solo un'anteprima"],
  [/^the built-in rule set cannot be changed: save a copy$/, "L'insieme predefinito non si cambia: salvane una copia"],
  [/^the built-in rule set cannot be removed$/, "L'insieme predefinito non si può eliminare"],
  [/^the preview expired: make it again$/, "L'anteprima è scaduta: rifalla"],
  [/^an edit that is (\w+) cannot be applied$/, "Questa modifica ($1) non si può applicare"],
  [/^Track not found$/, "Brano non trovato"],
  [/^no such file$/, "File non trovato"],
  [/^the file is not on disk$/, "Il file non è sul disco"],
  [/^this track has no cover$/, "Questo brano non ha una copertina"],
  [/^No uploaded cover$/, "Nessuna copertina caricata"],
  [/^the track was removed from the library$/, "Il brano è stato tolto dalla libreria"],
  [/^the track was purged from the trash$/, "Il brano è stato cancellato dal cestino"],
  [/^the track is not in the trash$/, "Il brano non è nel cestino"],
  [/^the track is already deleted$/, "Il brano è già eliminato"],
  [/^the file is no longer in the trash$/, "Il file non è più nel cestino"],
  [/^the file is in the trash$/, "Il file è nel cestino"],
  [/^the file is no longer in the library$/, "Il file non è più nella libreria"],
  [/^(.+) is read-only in this version$/, "$1: in questa versione è in sola lettura"],
  [/^the file is in use by another program: close it there \(or unload it from the deck\) and try again$/,
    "Il file è aperto in un altro programma: chiudilo (o toglilo dal deck) e riprova"],
  [/^another file has taken this track's place: (.+)$/, "Un altro file ha preso il posto di questo brano: $1"],
  [/^a damaged file cannot be edited$/, "Un file danneggiato non si può modificare"],
  [/^the image is larger than 10 MB$/, "L'immagine supera i 10 MB"],
  [/^the cover must be a JPEG, PNG or WebP image$/, "La copertina deve essere un'immagine JPEG, PNG o WebP"],
  [/^the address must start with http:\/\/ or https:\/\/$/, "L'indirizzo deve iniziare con http:// o https://"],
  [/^could not download an image from that address$/, "Non è stato possibile scaricare un'immagine da quell'indirizzo"],
  [/^year must be an integer from (\d+) to (\d+), or null$/, "L'anno deve essere un numero da $1 a $2, o vuoto"],
  [/^Cover search failed: (.+)$/, "Ricerca copertina non riuscita: $1"],
  [/^Track is locked while downloading$/, "Il brano è bloccato durante il download"],
  [/^Cannot remove a track while it downloads$/, "Non si può rimuovere un brano mentre si scarica"],
  [/^Only failed tracks can be retried$/, "Si possono riprovare solo i brani non riusciti"],
  [/^Not a valid URL$/, "Non è un indirizzo valido"],
  [/^Not a directory$/, "Non è una cartella"],
  [/^Permission denied$/, "Permesso negato"],
  [/^output_format must be 'mp3' or 'flac'$/, "Il formato deve essere mp3 o flac"],
  [/^language must be 'it' or 'en'$/, "La lingua deve essere it o en"],
  [/^concurrency must be between (\d+) and (\d+)$/, "I download in parallelo devono essere da $1 a $2"],
  [/^(\w+_days|\d) must be between 0 and (\d+)$/, "$1: i giorni devono essere da 0 a $2"],
  [/^filename_template cannot be empty$/, "Il modello del nome file non può essere vuoto"],
];

// A server error in the current language (English: as the server wrote it).
export function serverError(detail) {
  if (lang !== "it" || !detail) return detail;
  for (const [pattern, text] of SERVER_ERRORS_IT) {
    if (pattern.test(detail)) return detail.replace(pattern, text);
  }
  return detail;
}

// A number as the current language writes it (1,234 / 1.234).
export function num(n) {
  return n.toLocaleString(lang);
}

// One of the two forms of a counted phrase, its {n} written with num():
// plural(n, "1 track", "{n} tracks").
export function plural(n, one, other) {
  return (n === 1 ? one : other).replaceAll("{n}", num(n));
}

// Switch language; an unknown one falls back to English.
export function setLang(next) {
  lang = STR[next] ? next : "en";
  T = STR[lang];
  return lang;
}
