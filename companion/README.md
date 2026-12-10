# gsm-companion — straight into Rekordbox

GetSetMix puts tracks in a folder; your sync client (Nextcloud, Syncthing, …)
brings that folder to the computer that runs Rekordbox. **gsm-companion** is
the last step: it adds those tracks to the Rekordbox **collection** itself,
into a `GetSetMix` playlist — no XML to refresh, no drag and drop.

One file, ~5 MB, no runtime to install. Windows and macOS (the platforms
Rekordbox runs on).

## How it stays out of your way

Rekordbox keeps its collection in `master.db` and must be **closed** while
anyone else writes to it. So the companion doesn't need to run all the time —
it needs to run *right before Rekordbox starts*:

| Mode | What runs in the background | When tracks appear |
|---|---|---|
| **Launcher** (default) — open Rekordbox with the *Rekordbox (GetSetMix)* shortcut | **nothing** — it imports (≈1 s, 0.1 s when nothing is new), starts Rekordbox, exits | every time you open Rekordbox |
| **Autostart**, Windows — `install --autostart` | one ~10 MB process asleep on folder notifications (0 % CPU, no polling) | as soon as they arrive; if Rekordbox is open, the moment you close it |
| **Autostart**, macOS — `install --autostart` | **nothing** — launchd watches the folder and starts a one-shot sync | same |

## Install

The easy way is **GetSetMix Setup** (the
[latest release](https://github.com/Fre0Grella/getsetmix/releases/latest)):
it is this same program, and opened with no arguments it installs itself,
finds Rekordbox and, with a home server, pairs this computer so new tracks
download here on their own (see `fetch` below). By hand:

1. Download the build for your OS from the
   [Releases page](https://github.com/Fre0Grella/getsetmix/releases?q=companion)
   (`gsm-companion-windows-x64.zip` or `gsm-companion-macos.tar.gz`) and unpack
   it somewhere permanent, e.g. `%LOCALAPPDATA%\GetSetMix` or `~/Applications`.
2. Close Rekordbox, then in a terminal in that folder:

   ```sh
   gsm-companion setup      # finds your Rekordbox library and the folder to watch
   gsm-companion install    # creates the "Rekordbox (GetSetMix)" launcher
   ```

3. Open Rekordbox with **Rekordbox (GetSetMix)** from now on (Start menu /
   Desktop on Windows, `~/Applications` on macOS — it has Rekordbox's icon).

`setup` proposes the folder that holds most of your collection; pass
`--folder DIR` (repeatable) to choose. Tracks already in that folder count as
handled, so nothing you deliberately left out of Rekordbox gets pulled in —
add `--import-existing` if you *do* want them. Delete a track from Rekordbox
later and it stays deleted: the companion remembers what it has handled.

New tracks are not analysed yet: select the `GetSetMix` playlist and choose
**Analyze Track**, or let Rekordbox analyse them when you load them.

### macOS: first run

The binaries are not notarised. The first time, right-click → Open, or run
`xattr -d com.apple.quarantine gsm-companion`.

## Commands

```text
gsm-companion setup [--folder DIR]... [--playlist NAME] [--import-existing]
gsm-companion install [--autostart]     launcher (+ unattended imports)
gsm-companion launch                    import new tracks, then start Rekordbox
gsm-companion sync [--dry-run] [--wait] one import; --wait outlasts an open Rekordbox
gsm-companion fetch [--for DURATION]    download new tracks from the paired server, then import
gsm-companion wizard [--demo]           GetSetMix Setup (what running it with no arguments opens)
gsm-companion watch                     stay running and import as tracks arrive
gsm-companion status                    what it watches, what is pending
gsm-companion uninstall                 remove launcher and autostart
```

On Windows the release also has `gsm-companionw.exe`: the same program without
a console window, used by the launcher and autostart so nothing flashes up.

Config, state, log and the last backup live in `%APPDATA%\GetSetMix`
(Windows) or `~/Library/Application Support/GetSetMix` (macOS).

## Safety

Writing to another program's database deserves suspicion, so:

- **Never while Rekordbox runs.** Checked before reading and again right
  before writing.
- **Nothing is opened unless something is new.** The usual run is a folder
  scan and an exit.
- **One import at a time.** The launcher, the scheduled fetch and `watch`
  can each start one; a second waits up to 30 s for the first (`sync.lock`)
  and otherwise leaves its tracks to the next one, so two never write
  `master.db` or the backup at once.
- **Backup first, one transaction, integrity check after.** `master.db` and
  `masterPlaylists6.xml` are copied to `backup/` before every write; if the
  write or SQLite's `quick_check` fails, the backup is put back.
- **Rows match Rekordbox's own.** Every column mirrors what Rekordbox stores
  for an imported track — device, `ContentLink`, `rb_file_id` (the NTFS file
  ID / inode), timestamps, the change counter (`localUpdateCount` and each
  row's `rb_local_usn`) and the playlist mirror in `masterPlaylists6.xml` —
  checked field by field against a real Rekordbox 7.2 library, and read back
  with [pyrekordbox](https://github.com/dylanljones/pyrekordbox) as an
  independent reader.
- **Files still syncing are left alone**: hidden/temp names (Nextcloud's
  `.name.~xxxx`), partial downloads, conflict copies, and anything modified in
  the last 10 seconds.

If something ever looks wrong, close Rekordbox and copy the files from
`backup/` back into Rekordbox's folder (`%APPDATA%\Pioneer\rekordbox` /
`~/Library/Pioneer/rekordbox`). Rekordbox also keeps its own dated
`master.backup.*.db` copies there.

## How it works

`master.db` is a SQLCipher 4 database. Its key is the same on every install
and has been public since pyrekordbox extracted it, which is what makes this
possible without hooking into Rekordbox at all. The companion adds one
`djmdContent` row per track (plus `djmdArtist`/`djmdAlbum`/`djmdGenre` rows by
exact name, reusing existing ones), appends them to the playlist through
`djmdSongPlaylist`, and bumps the change counters Rekordbox uses to notice
local edits (and to sync them, if you use Cloud Library Sync).

Built with Go and [go-sqlcipher](https://github.com/mutecomm/go-sqlcipher)
(SQLCipher compiled in, no OpenSSL), [fsnotify](https://github.com/fsnotify/fsnotify)
and [tag](https://github.com/dhowden/tag).

## Releasing

`companion/VERSION` is the version. A push to `main` that changes it builds
both platforms and publishes the `companion-vX.Y.Z` release (see
`.github/workflows/companion.yml`); pushing a `companion-v*` tag does the same
for that commit, as a pre-release when the version has a suffix (`-rc.1`).

## Downloading from a home server

When GetSetMix Setup pairs this computer with a home server, `companion.json`
gets a `server` entry (address, this computer's token, the folder to fill)
and a scheduled task (Windows Task Scheduler, or a launchd agent on macOS)
runs `fetch` every 15 minutes. The launcher runs it too and starts
Rekordbox only once every new track is in, waiting for a fetch already
running; a download that takes more than a moment shows a small window
with **Start Rekordbox now**, which leaves the rest for next time. `fetch` asks the server for its tracks
(`GET /api/link/files`), downloads the ones this computer hasn't had before
as `name.part` and renames them when complete, then imports them if
Rekordbox is closed.

It only reads from the server, except for tracks downloaded on this
computer (below). A track fetched once is never fetched
again (`fetched.json`), so deleting it here sticks, and nothing done on this
computer changes the server's copy. A server that speaks link protocol 2
names each track by its audio, so a track renamed on the server is not fetched twice;
the first fetch against it rewrites `fetched.json` and keeps the old file as
`fetched.v1.json`.

When a track is edited in GetSetMix's Library view, the server's listing
says so, and `fetch` downloads the newer copy over the one here (after
checking that its audio is the same track). The next import then updates
that track's row in Rekordbox instead of adding a new one: only the fields
that changed on the server (title, artist, album, genre, year, comment), plus
the file's size and identity. Cues, the beat grid, ratings, play counts and
playlists stay as they are, and a field you changed in Rekordbox that the
server did not touch keeps your value. A track you deleted here is still not
fetched again, and a track you removed from Rekordbox is not imported again.

### Downloading on this computer too

With **Also download on this computer** ticked in Setup, GetSetMix is
installed here as well, and its shortcut asks where to download: on the
server, or right here for a request during a set. A track downloaded here
lands in the same tracks folder at once; drag it into Rekordbox. GetSetMix
leaves a note in `outbox/`, and the next `fetch` sends the track to the
server under the same name and records it as fetched, so it is never
downloaded back and nothing is moved. When you open Rekordbox through the
launcher, a track you already dragged in is left as it is, cues included;
one you did not is imported. If the server already has another track under
that name, yours stays on this computer only and is never written over.

Files Rekordbox cannot import (Ogg, Opus) are not downloaded. The server
keeps them, and `gsm-companion status` says how many were skipped and why.

A track deleted in GetSetMix's Library (or gone from the server's disk for
more than a day) is never removed from your Rekordbox collection: removing it
would also lose its cues, beat grid and playlist entries. Instead it is
listed once in a root playlist, **GetSetMix: removed on server**, written
under the same safety as an import (Rekordbox closed, backup, integrity
check). Restore the track on the server and it leaves that playlist. The
local file stays, unless `companion.json` has `"delete_removed_files": true`
in its `server` entry (*Delete the local file too*, off by default): the file
then goes to the Recycle Bin or the Trash, never further, and is left in
place where no bin is available (a network share, a USB stick). On macOS the
first time asks whether GetSetMix may control the Finder, which does the move.
