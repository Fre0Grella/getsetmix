# GetSetMix architecture

This document is the overview: what GetSetMix is made of, how the parts
talk, where it runs, and the decisions that shape it. It follows
[arc42](https://arc42.org), with the sections that don't apply left out.
Detail lives in the design docs under [`docs/design/`](design/), one per
main module, and measured results live under [`docs/research/`](research/).

System-level decisions are recorded once, in the
[decision log](#9-decision-log). Design docs link to it instead of repeating
it.

## 1. Introduction and goals

GetSetMix gets tracks into a DJ's Rekordbox collection without a session at
the computer. The DJ shares a YouTube or SoundCloud link from the phone, sets
the metadata with one thumb, and finds the track downloaded, tagged and
already in Rekordbox when they sit down to play.

The roadmap ([#12](https://github.com/Fre0Grella/getsetmix/issues/12)) grows
it, stage by stage, into a suite for managing a DJ library:

| Stage | What it adds | State |
|---|---|---|
| 1. Ingest | share a link, set the tags, download, deliver to Rekordbox | built |
| 2. Library | see and fix every track: search, edit tags, delete | design ([#19](https://github.com/Fre0Grella/getsetmix/issues/19)) |
| 3. Metadata | batch tag editing and saved cleanup rules | design ([#20](https://github.com/Fre0Grella/getsetmix/issues/20)) |
| 4. Analysis | BPM/key match and sort, similar tracks, scatter map, graph playlist | research spikes |

Quality goals, in order:

1. **The DJ's collection is never damaged.** Rekordbox's database holds cues,
   grids and playlists that took years to build. Anything that writes to it
   is backed up, atomic and checked.
2. **The server's copy is the backup.** Nothing done on a computer can change
   or remove it.
3. **One thumb.** Every step on the phone works one-handed, in the moment.
4. **Small.** The server runs in well under 1 GB of RAM on a home lab board;
   the companion is one file with nothing left running.

## 2. Constraints

- **Rekordbox is closed.** There is no API. The collection is an encrypted
  SQLite database (`master.db`) with an undocumented schema, and it must not
  be written while Rekordbox runs.
- **Two languages.** The app is Python (FastAPI); the companion is Go,
  because it has to be a single small executable on Windows and macOS with
  SQLCipher compiled in.
- **No build step for the UI.** Plain HTML, CSS and JavaScript, served as
  static files, installable as a PWA.
- **Platforms.** The app runs on Linux (Docker image for amd64 and arm64),
  Windows and macOS. The companion and Setup run on Windows and macOS, the
  platforms Rekordbox runs on.
- **Licenses.** The project is AGPL-3.0, and every shipped component has to
  allow commercial use ([decisions 1 and 2](#9-decision-log)).
- **Phones.** Sharing into GetSetMix needs a Web Share Target, which only
  Android browsers implement, and an HTTPS origin.

## 3. Context

```mermaid
flowchart LR
    dj([DJ])
    phone[Phone browser / PWA]
    sources[(YouTube, SoundCloud)]
    covers[(iTunes Search)]
    gsm[[GetSetMix]]
    rb[Rekordbox]
    sync[Nextcloud / Syncthing]
    updates[(GHCR, GitHub Releases)]
    prom[Prometheus]

    dj -- shares a link, sets tags --> phone
    phone -- HTTPS --> gsm
    gsm -- downloads audio via yt-dlp --> sources
    gsm -- looks up cover art --> covers
    gsm -- adds tracks to the collection --> rb
    dj -- plays --> rb
    sync -. optional: carries the music folder .-> gsm
    updates -- images and installers --> gsm
    prom -. scrapes /metrics .-> gsm
```

| Neighbour | What crosses the boundary |
|---|---|
| DJ, through a phone or a computer browser | links in; tag edits; settings |
| YouTube, SoundCloud and anything yt-dlp supports | audio and metadata out of them, never anything in |
| iTunes Search | cover art candidates |
| Rekordbox | new rows in `master.db` |
| Nextcloud, Syncthing | optional: a music folder the DJ already syncs, which the companion only watches |
| GHCR and GitHub Releases | the Docker image, GetSetMix Setup, the companion; Watchtower or Keel pull updates |
| Prometheus | optional metrics scrape |

## 4. Solution strategy

- **One app, two places.** The same FastAPI app runs on a home server
  (always on, reachable from the phone) or on the DJ's computer in a window
  of its own (local mode). Features are built once and work in both.
- **The companion does the last step.** A small Go program on the computer
  that runs Rekordbox downloads finished tracks from the server and writes
  them into the collection. It is also GetSetMix Setup, the installer.
- **One way.** Tracks travel from the server to the computers. A computer
  never changes the server's library.
- **Nothing left running.** The companion runs right before Rekordbox starts
  (through a launcher shortcut) and on a 15-minute schedule to download; it
  is not a daemon.
- **Reuse before building.** yt-dlp downloads, ffmpeg converts, mutagen
  tags. For analysis, Rekordbox's own results (BPM, key, beat grid, phrases)
  are read before any model is run.
- **Spikes before features.** A feature whose usefulness or cost is unknown
  starts as a throwaway spike with a write-up in `docs/research/`.

## 5. Building blocks

```mermaid
flowchart TB
    subgraph server[Home server, or the computer in local mode]
        ui[Web UI<br/>static PWA]
        api[API<br/>FastAPI]
        worker[Download worker<br/>yt-dlp, ffmpeg, mutagen]
        db[(getsetmix.db<br/>SQLite)]
        lib[(Library root<br/>audio files)]
        ui --> api
        api --> worker
        api --> db
        worker --> db
        worker --> lib
    end

    subgraph computer[Computer that runs Rekordbox]
        setup[GetSetMix Setup]
        fetch[Companion: fetch]
        imp[Companion: importer]
        folder[(Music folder)]
        master[(Rekordbox master.db)]
        fetch --> folder
        folder --> imp
        imp --> master
    end

    api -- "/api/link: list and download" --> fetch
    setup -. installs and pairs .-> server
```

**The app** (`app/`, Python):

| Module | Responsibility |
|---|---|
| `main.py` | API routes, auth middleware, serves the UI |
| `worker.py` | the download queue: fetch, convert, tag, place in the library |
| `metadata.py`, `ytdl.py` | resolve a link into tracks; yt-dlp options and health |
| `tagger.py` | read and write ID3v2.4 and FLAC tags and the embedded cover |
| `naming.py` | file names from the template, sanitised |
| `library.py`, `library_api.py` | the Library index of every file under the root: tags, trash, edits, covers, the preview stream; where a finished download is now, and which staged one it already has |
| `audiohash.py` | a track's identity: the hash of its audio payload, tags skipped ([decision 4](#9-decision-log)) |
| `thumbs.py` | small cover thumbnails for the list, kept on disk |
| `matching.py` | the same-song rules: source link, or title and artist as token sets |
| `edits.py` | batch editing: an edit's preview, stored per track and field, and its apply, one file at a time through the Library's write |
| `rules.py`, `genres.py` | the cleanup rule catalogue, the field operations, the step runner, and the genre quick picks |
| `db.py` | SQLite: staged and processed tracks, URL history, counters, the Library index, edits and their changes |
| `link.py` | `/api/link`: what paired computers may list and download |
| `config.py`, `metrics.py` | settings with env overrides; Prometheus text |
| `static/` | the UI: vanilla JavaScript as ES modules, no build step, English and Italian, light and dark. `app.js` is the entry (Downloads, settings) and loads `library.js` (the Library screen); both use `core.js` (requests and the token, escaping, toasts, the dialogs and the Back button ([8.9](#89-dialogs-errors-and-the-back-button)), the yes/no dialog), `i18n.js` (the words) and `cover.js` (the cover picker). `library.js` never imports `app.js`. |

How they may depend on each other is in [8.8](#88-code-structure-and-its-checks).

**The companion** (`companion/`, Go):

| Package | Responsibility |
|---|---|
| `setup`, `serverscript` | GetSetMix Setup: the installer window, and the scripts it sends to a home server |
| `fetch` | download new tracks from the server, once each |
| `scan`, `watch` | find files that arrived in the watched folders |
| `importer` | one safe sync into Rekordbox (see [8.1](#81-writing-to-rekordbox)) |
| `library` | reads and writes `master.db` and `masterPlaylists6.xml` |
| `audio` | reads stream facts and tags from audio files, and the audio hash (the same function as `app/audiohash.py`, held together by shared test vectors in `testdata/audiohash`) |
| `rekordbox` | finds the Rekordbox install and whether it is running |
| `recycle` | moves a file to the system's recycle bin |
| `config`, `notices` | the companion's own settings; the third-party notices it ships |
| `install` | the launcher shortcut, autostart, the scheduled fetch |

Modules and their design docs, each written and approved before the module is built:

| Module | Design doc | Status |
|---|---|---|
| Library: index, identity, changes, trash, the Library view | `docs/design/library.md` | built; selection and bulk actions ([#39](https://github.com/Fre0Grella/getsetmix/issues/39)) and more formats ([#42](https://github.com/Fre0Grella/getsetmix/issues/42)) to come |
| Batch editing and cleanup rules | `docs/design/batch-editing.md` | built: the rule catalogue, one field operation previewed and applied ([#47](https://github.com/Fre0Grella/getsetmix/issues/47)), undo and the history ([#48](https://github.com/Fre0Grella/getsetmix/issues/48)) |
| The window on the computer: the choice, then the local or the server page | `docs/design/app-window.md` | approved; prototype done on Windows |
| Analysis | decided after the spikes | [#24](https://github.com/Fre0Grella/getsetmix/issues/24) |

## 6. Runtime

### 6.1 Get, Set, Mix with a home server

```mermaid
sequenceDiagram
    actor DJ
    participant Phone as Phone (PWA)
    participant App as App on the server
    participant Comp as Companion on the computer
    participant RB as Rekordbox

    DJ->>Phone: Share > GetSetMix
    Phone->>App: POST /api/tracks {url}
    App->>App: resolve metadata, flag songs the Library has
    DJ->>Phone: pick genre, fix tags, Download
    Phone->>App: POST /api/batch/start
    App->>App: download, convert, tag, place in the library
    loop every 15 minutes, and before Rekordbox starts
        Comp->>App: GET /api/link/files
        Comp->>App: GET /api/link/file (new tracks only)
    end
    DJ->>Comp: open "Rekordbox (GetSetMix)"
    Comp->>RB: import new tracks into master.db
    Comp->>RB: start Rekordbox
```

Without a home server the app runs on the computer, the DJ pastes the link
there, and the companion imports straight from the library folder. Without
the companion, the DJ adds the files to Rekordbox by hand.

### 6.2 One import into Rekordbox

1. Scan the watched folders. Stop if nothing is new; no database is opened.
2. Refuse to write while Rekordbox is running.
3. Read the collection, drop files it already has, probe the rest.
4. Back up `master.db` and `masterPlaylists6.xml`, write everything in one
   transaction, run SQLite's `quick_check`, and put the backup back if the
   write or the check fails.

## 7. Deployment

| Shape | What runs | Updates |
|---|---|---|
| **Just this computer** | the app as a packaged executable in its own window, with ffmpeg and Deno next to it; the companion | a new Setup download |
| **Home server, Docker** | one container from `ghcr.io/fre0grella/getsetmix`, a data volume and the music folder | Watchtower |
| **Home server, Kubernetes** | a Deployment with one replica and `Recreate`, two PVCs (data, music), a Service, an optional TLS Ingress | Keel |

In both server shapes each paired computer runs the companion, with a
scheduled `fetch` every 15 minutes. The phone needs HTTPS to install the PWA
and share into it; Setup turns it on with `tailscale serve` when the server
has Tailscale.

State on the server is SQLite on a volume, which is why there is exactly one
replica. State on the computer is the companion's folder (`companion.json`,
`state.json`, `fetched.json`, the last backup).

Releases are automatic: Conventional Commits on `main` drive semantic
versioning, the GitHub Release, the executables, Setup and the versioned
images. The release and the `:latest` image wait for CI to pass on the
merged commit ([decision 11](#9-decision-log)). The companion has its own version in `companion/VERSION`.

## 8. Cross-cutting concepts

### 8.1 Writing to Rekordbox

Every write to `master.db` follows the importer's rules: never while
Rekordbox runs (checked before reading and again before writing), backup
first, one transaction, integrity check after, restore on failure. Rows
mirror what Rekordbox itself stores, including its change counters. New
kinds of write (updating tags, cue points) use the same rules.

### 8.2 One-way delivery

The server's library is the full copy. `/api/link` only lists and serves
files; a track fetched once is never fetched again unless the server
changed it, so deleting it on a computer sticks and never reaches the
server. The Library module extends the listing with changed and deleted
tracks without giving computers a way to write: a changed track is fetched
again over the local copy, and its existing Rekordbox row is updated.
The one exception ([decision 12](#9-decision-log)): a computer sends up the
tracks GetSetMix downloaded on it (`POST /api/link/upload`), at the same
path, listed in its outbox; nothing else.

### 8.3 Track identity

A track is the hash of its audio payload ([decision 4](#9-decision-log)):
in the server's Library index, in the link listing (protocol 2), in the
companion's state, and for a finished download in the Downloads view. Tag
edits, moves and renames keep it. Python and Go compute it separately; the
shared test vectors in `testdata/audiohash` keep the two in step. The path
is only a fallback, for a download made before its id was stored.

### 8.4 Access

The app is private by default. A static token or Basic Auth protects the API
and `/metrics` when it is exposed. Each paired computer has its own link
token, read on every request, which only opens `/api/link`.

### 8.5 What may ship

Only components whose licenses allow commercial use go into the image, the
executables or Setup ([decision 2](#9-decision-log)). The check of each tool
is in `docs/research/licenses.md`
([#18](https://github.com/Fre0Grella/getsetmix/issues/18)).

### 8.6 Where tagging and analysis run

In the app, wherever it runs: on the computer in local mode, on the server
otherwise ([decision 3](#9-decision-log)). Anything a feature needs at run
time therefore has to fit the packaged Windows and macOS builds as well as
the Docker image.

### 8.7 Configuration and observability

Settings live in `<data>/config.json`, are editable in the UI, and are
overridden by `GSM_*` environment variables at boot. `/healthz` serves
probes; `/metrics` exposes job counts, durations and errors.

### 8.8 Code structure and its checks

The app is layered, and the layering is already clean; the checks keep it
that way.

- **Routes:** `main.py` and `library_api.py` take requests and answer them.
  Nothing imports them, except `main.py` mounting `library_api.py`.
- **Core:** the Library, the worker, the link, tagging, thumbnails, metadata
  and yt-dlp. They hold the rules and call storage. Batch editing
  (`edits.py`) sits on the Library: it writes only through the Library's
  write, so nothing below imports it.
- **Base:** `db.py` and `config.py`. They import nothing else from the app,
  except `db.py` reading `config.py`. Settings and environment variables are
  read only in `config.py`.
- **Pure modules:** `audiohash.py`, `matching.py`, `naming.py`, `genres.py`
  and `rules.py` hold rules with no storage behind them, so they can be
  tested and reused alone. They import neither `db`, `config`, the Library,
  the worker nor the routes.
- **The UI** talks to the app only through the API.
- **The companion** (decision 10): `track` holds the track types and imports
  nothing else of the companion. `track`, `audio`, `scan`, `fetch`,
  `config` and `ledger` never reach `library`, the SQLCipher package, even
  from their tests; only `importer`, `setup` and the command write
  `master.db`. Only `ledger` reads or writes `fetched.json`, `state.json`
  and their locks, and `config` is `companion.json` alone
  ([design 4.6.1](design/library.md#461-the-companions-view-of-server-changes-consolidation)).
- **One definition per thing:** search before writing a helper, a constant
  or an allowed value; extend the one that exists.

CI holds these rules with ratchets: each count is capped at its value on the
day the check was added, and a pull request that lowers a count lowers its
ceiling in the same change. A ceiling is never raised.

The fast checks also run on the developer's computer, as git hooks
(`.pre-commit-config.yaml`): commitlint on each commit message, ruff and
gofmt on each commit, `go vet` and the staticcheck ratchet before a push
that touches the companion. The tests run in CI: the app's only when a
pull request touches more than the companion, the docs or the site, the
companion's only when it touches the companion.

| Rule | Check | In CI |
|---|---|---|
| The layers above, and the pure modules | import-linter contracts | yes |
| The companion's layers | Go test `companion/internal/layers` (`go list -deps`) | yes |
| One definition per thing | duplication percentage per part (jscpd), capped; the rest in review | yes, and review |
| Lint and style | ruff with the project's own rule set, findings capped | yes |
| Types | pyright over `app/`, errors capped | yes |
| Go | `go vet`, staticcheck | yes |
| Commit messages and PR titles: Conventional Commits, lowercase subject, headline within 50 characters without the ` (#NN)` | commitlint (`commitlint.config.mjs`); locally the commit-msg hook | yes, and before each commit |
| Behaviour | pytest with a coverage floor; Go tests on three systems; browser tests of the UI | yes |
| Settings read only in `config.py` | review | no |
| The UI talks only through the API | review | no |

### 8.9 Dialogs, errors and the Back button

Every dialog of the UI (each `.modal`, and the phone's filter sheet) is a
layer that `core.js` keeps track of. An open layer puts an entry in the
browser's history, so the phone's Back button closes the top layer instead
of leaving the app; the edit dialog takes Back for itself on step 2 and goes
back to step 1. ✕, Escape, a tap outside and Back go through one function, and a
dialog may refuse to close: the track sheet and Settings ask *Discard your
changes?* when something is not saved. Code that closes a dialog after a save
just hides it.

A message that something went wrong stays on screen until it is dismissed;
a note that something was done goes by itself. A failed download shows a
short name for the problem (*Refused*, *Taken down*); a tap spells out what
happened and what to do, with the full text of the download engine under it
(issue [#109](https://github.com/Fre0Grella/getsetmix/issues/109)).

## 9. Decision log

| # | Date | Decision | Why | Alternatives rejected |
|---|---|---|---|---|
| 1 | 2026-11-13 | The project is licensed AGPL-3.0 (`AGPL-3.0-only`). | Self-hosting stays free and complete, and anyone who hosts a modified GetSetMix for others has to publish their changes. | Apache-2.0 or MIT: lets anyone run a closed hosted copy. A source-available license (BSL, FSL): not open source, and it conflicts with bundling GPL code. |
| 2 | 2026-11-13 | Only components whose licenses allow commercial use ship in the product. Non-commercial models may be used in a spike as a yardstick only. | A hosted offering is planned next to free self-hosting, which makes the project commercial for licensing purposes. | Shipping non-commercial models (the MTG and Essentia models, MERT): rules out the hosted offering. Letting users download them at run time: same problem for the hosted copy. |
| 3 | 2026-11-13 | Tagging and analysis run in the app, wherever it runs. When a computer and a server both exist, the computer is preferred. | Without a server the features still have to work; the computer sits next to Rekordbox's own data; a server lets the DJ do everything from the phone. | Server only: nothing works in local mode. Computer only: nothing can be done from the phone while the computer is off. |
| 4 | 2026-11-13 | A track is identified by a hash of its audio payload, skipping tag blocks. | It survives tag edits, moves and renames, never modifies a file, and gives the same answer on the server and on the computer. | An ID written into a tag: every existing file has to be rewritten, a copy carries the same ID, another tagger can strip it. The path: breaks on rename, and matching by relative path is guesswork. |
| 5 | 2026-11-13 | The first Library version does not rename files. | A rename ripples into Rekordbox's paths on every paired computer; tags are what the DJ sees. Decision 4 keeps renaming possible later. | Rename per track or in bulk from the filename template, as first proposed in #11. |
| 6 | 2026-11-13 | Roadmap scope. In: Library view, batch editing and cleanup rules, BPM/key match and sort, similar tracks, scatter map and graph playlist. To try: auto cue points. Out: online tag lookup, duplicates by audio fingerprint, identifying untagged files, genre detection. | The features in are the ones worth their cost to a DJ; each uncertain one starts with a spike. Tag lookup and fingerprint services add terms and rate limits for doubtful matches on this kind of library; genre is already one tap at ingest. | Building the whole list in #12. |
| 7 | 2026-11-14 | Auto cue points leave the roadmap. This replaces "to try: auto cue points" in decision 6. | The spike on a real library ([rekordbox-read](research/rekordbox-read.md)) showed Rekordbox's phrases are not a reliable source of cue positions: on tracks with hand-checked cues, a third of the cues are not on a phrase start and more than half of the phrase starts have no cue. A generator that works from those phrases already exists outside GetSetMix. | Building a cue generator on Rekordbox's phrases. Analysing song structure with a model of our own: not ruled out for later, not planned. |
| 8 | 2026-11-24 | The Rekordbox XML features are removed: the inbox XML written on ingest, its purge against a collection export, the duplicate check against both, and their settings (`xml_path`, `collection_xml_path`, `playlist_name`). "Already owned?" and "In your library" are answered from the Library index instead ([#71](https://github.com/Fre0Grella/getsetmix/issues/71)). | The companion imports straight into `master.db`, and the server indexes every file it has, so the XML only duplicated both. The collection export had to be made by hand and went stale; the inbox grew forever; "In your library" was set once at ingest and never checked again. | Keeping the collection XML as an extra source for tracks that are in Rekordbox but not on the server: a second, stale truth for a case the companion's import already covers. Keeping the inbox XML for DJs without the companion: Setup installs the companion in both of its shapes, and without it adding the files by hand is no more work than reloading an XML. |
| 9 | 2026-11-24 | The code rules in [8.8](#88-code-structure-and-its-checks) are enforced in CI by ratchets: lint findings, type errors and duplication are capped at their count on the day each check was added, test coverage has a floor, and the import rules must hold. A pull request that improves a count lowers its ceiling; none is ever raised. | A health check after a fast month found the code sound but unguarded: no type checking, ruff on its defaults, the same helper written up to five times, and the architecture text behind the code. Rules only written down are forgotten in long sessions; a check in CI is not. | Fixing every finding before adding any check: the count keeps moving while the fixes are made. Zero-tolerance checks from day one: the build is red until all old findings are fixed, so the checks get turned off. Review only: what slipped through is what review missed. |
| 10 | 2026-11-24 | The companion is layered too: a pure `track` package for the track types, one `ledger` that alone reads and writes `fetched.json` and `state.json` (each under its lock, plus a `sync.lock` so one sync runs at a time), and the SQLCipher package only for `master.db`. An import-rule test in CI keeps it so ([design 4.6.1](design/library.md#461-the-companions-view-of-server-changes-consolidation)). | One concept (removed or changed on the server) spread over five packages with two differently keyed maps, the state files written from places that skipped the lock, and two imports able to run at once over one backup folder. | Tests only, with the layout as is: the next change spreads the concept further. One SQLite state file: a format change on every computer for no gain the ledger does not already give. |
| 11 | 2026-12-01 | The release and the `:latest` image are built only when CI ends green on `main`, from the newest tested commit. | A flaky test failed on `main` on 2026-11-30 and the release still shipped: both workflows ran on the push, beside CI, and Keel rolls `:latest` onto the home server within minutes. | Required checks on pull requests only: a test can pass on the pull request and fail on `main`, as that one did. Running the tests again inside the release workflow: twice the minutes, and the image workflow would need them too. |
| 12 | 2026-12-10 | A computer may send the server the tracks GetSetMix downloaded on it, at the same path, and nothing else ([design](design/set-requests.md)). This narrows the one-way rule in [8.2](#82-one-way-delivery). | A request downloaded on the Rekordbox computer during a set should reach the library like any other track, in the one tracks folder. | Keeping them on the computer only: the library misses them. A separate requests folder moved after the set: changes the path in Rekordbox. Sending every new local file: a file copied in by hand is not the library's. |
| 13 | 2026-12-20 | The companion opens the GetSetMix window on the computer (`gsm-companion app`): the choice between server and computer, then that page. The local app starts hidden while the DJ chooses and stops with the window. | The choice shows in under a second instead of after Python starts; the app has no window code; a crash of the companion also stops the app. | The app opening an Edge window itself (`--window`): slow and looks like a web page. A separate launcher program: one more thing to install and update. |
| 14 | 2026-12-20 | The window is the system's own web view (WebView2 on Windows, WKWebView on macOS), showing the same web interface as the phone. | One interface for web and computer; nothing big to ship; the system keeps it up to date. | Electron: ships its own Chromium and still starts Python. Tauri: a third language. Flutter or React Native: the whole interface written again. |

The log starts on 2026-11-13. Earlier choices are described in
[section 4](#4-solution-strategy).

## 10. Risks and technical debt

| Risk or debt | Effect | Where it is handled |
|---|---|---|
| The server is single-user: one library root, one set of credentials. | A hosted offering needs either one instance per customer or tenancy in the app. | open; to decide before any hosting work |
| Hosting downloads for other people carries legal exposure that a self-hosted tool does not. | May limit what a hosted copy can offer. | open |
| `master.db` is undocumented and changes with Rekordbox versions. | A Rekordbox update can break the importer. | field-by-field checks against a real library; backups before every write |
| The tagger writes MP3 and FLAC only, while the link serves nine formats. | Tag edits can't cover the whole library yet. | [#42](https://github.com/Fre0Grella/getsetmix/issues/42) |
| The companion updates a track's tags in Rekordbox but not its artwork: Rekordbox keeps its own copy of the cover. | A cover changed on the server shows only after *Reload Tag*. | [#68](https://github.com/Fre0Grella/getsetmix/issues/68) |
| A computer gets a new companion only when Setup runs again. | Server and companion drift apart in version; fixes reach the computer late. | [#69](https://github.com/Fre0Grella/getsetmix/issues/69) |
| YouTube changes break downloads. | Ingest stops until yt-dlp catches up. | weekly image rebuild; a banner when yt-dlp is stale |
| Setup and the companion are unsigned. | Windows Defender and macOS Gatekeeper warn or block. | [#16](https://github.com/Fre0Grella/getsetmix/issues/16) |

## 11. Glossary

| Term | Meaning |
|---|---|
| **Library** | every audio file under the library root; on a server it is also the backup |
| **Library root** | the folder downloads land in (`GSM_LIBRARY_ROOT`) |
| **Companion** | `gsm-companion`, the Go program on the computer that runs Rekordbox |
| **GetSetMix Setup** | the companion opened with no arguments: the installer window |
| **Paired computer** | a computer whose companion holds a link token for a server |
| **Link token** | the per-computer credential for `/api/link` |
| **Local mode** | the app running on the DJ's computer in its own window, with no server |
| **`master.db`** | Rekordbox's collection database (SQLCipher) |
| **Analysis files** | the files Rekordbox writes per track: beat grid, waveform, cues, phrases |
| **Audio hash** | a track's identity: a hash of its audio payload without the tags |
| **Tombstone** | the record that a track was deleted on the server, so computers can learn of it |
| **Embedding** | the list of numbers an audio model gives a track; tracks that sound alike get close numbers |
| **Spike** | a throwaway experiment that answers one question and ends in a write-up |
