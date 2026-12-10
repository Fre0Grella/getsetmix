# Downloading on this computer too

| | |
|---|---|
| **Status** | approved by the maintainer on 2026-12-10; one pull request |
| **Issue** | [#121](https://github.com/Fre0Grella/getsetmix/issues/121) |
| **Depends on** | the [Library module](library.md) (link protocol 2, the ledger in `fetched.json`) |
| **Date** | 2026-12-10 |

System-level decisions are in the
[decision log](../architecture.md#9-decision-log). This design asks for one
new decision (section 4.6): a computer may send the server the tracks it
downloaded itself. That changes the one-way rule in
[8.2](../architecture.md#82-one-way-delivery).

## 1. Goals and non-goals

### Goals

- **Choose where to download, from one place.** With a home server paired,
  the Rekordbox computer can also download tracks itself. One GetSetMix
  shortcut opens a choice: download on the server, or on this computer.
- **A request in seconds.** Downloading on this computer skips the server
  and the 15-minute fetch, so a request during a set can be played in that
  set: the DJ drags the new file into Rekordbox.
- **One folder.** Every track, from the server or from this computer, lives
  in the same tracks folder, always. Nothing is moved later.
- **The server ends up with it.** A track downloaded here is sent to the
  server, so the library is complete and other computers get it.

### Non-goals

- **Adding the track to an open Rekordbox by itself.** Not possible today
  (section 2). The DJ drags it in.
- **Sending anything else to the server.** Only tracks the app downloaded
  here travel up; edits, deletions and files copied in by hand do not.
- **Choosing per download inside one window.** The choice is made on the
  landing view; switching means going back to it.

## 2. Research: getting a track into an open Rekordbox

Short spike, 2026-12-10, from Rekordbox's documentation and forums and what
the companion already knows:

- **`master.db`** is written by Rekordbox while it runs and must not be
  written by anyone else then (companion README, Safety). Ruled out.
- **A watched folder.** Rekordbox 7 has none; the Pioneer forums' answer is
  to import the folder again by hand. (djay Pro and Lexicon have one.)
- **The rekordbox xml pane.** Needs a manual refresh and then a drag, so it
  is no quicker than dragging the file from Explorer or Finder, and decision
  8 removed the XML features.

So the fallback the issue names is the answer: the file is downloaded, the
DJ drags it into Rekordbox.

## 3. Interfaces and data contracts

### 3.1 Setup

The "Home server" path gets one checkbox on the computer step: **Also
download on this computer** (off by default). Ticked, Setup also runs the
"Just this computer" steps `app`, `ffmpeg`, `deno` and the GetSetMix
shortcut, and writes the local app's `config.json` with:

- `library_root`: the tracks folder, the same one the companion fills;
- `server_url`: the paired server's address (new setting);
- `outbox`: the `outbox` folder in the companion's folder (new setting).

Unticked, the server path is what it is today.

### 3.2 The landing view

The local app, when `server_url` is set, opens on a landing view with two
choices:

- **Download on the server** opens the server's GetSetMix in the same
  window, with whatever login the server asks for (token or Basic Auth, as
  in a browser today).
- **Download on this computer** opens the local app as it is today.

Without `server_url` (plain "Just this computer") there is no landing view.
The phone keeps using the server directly.

### 3.3 The outbox

The local app's contract with the companion: the folder `outbox` in the
companion's folder. Each download the app finishes leaves one file there,
`<download id>.json`, written under a hidden name and renamed:

```json
{"path": "Artist - Title.mp3", "at": "2026-12-10T22:41:07+00:00"}
```

`path` is relative to the tracks folder. The companion deletes the file once
the server has the track, or adds `"refused": true` (4.3). One file per
track means the app and the companion never write the same file, so no lock
is shared between them; the companion changes the outbox only under
`fetch.lock`.

### 3.4 Link protocol: upload

`POST /api/link/upload?path=<path>`, the computer's token, the file as the
body. The server:

- refuses a path that exists, leaves the library root, or would not be
  listed (`served`);
- writes `name.part` then renames, like every other download;
- indexes it, and answers with the listing entry
  `{path, size, mtime, id, rev}`.

If the server already has that audio id under another path it stores
nothing and answers with the existing entry (section 6, question 2).

### 3.5 `fetched.json`

Nothing new. An uploaded track is recorded as fetched under the entry the
server answered with, so `fetch` never downloads it again, and a later edit
on the server reaches it like any fetched track.

## 4. Design

### 4.1 Why the same path on both sides

The track is stored on the server at the path it has here. The local file is
then already where `fetch` would have put it: nothing moves, the Rekordbox
row (with its cues) keeps its path, and the upload does not need Rekordbox
to be closed. Moving a file after the set, the first idea in the issue,
would need a path update in `master.db` and a move that can fail halfway.

### 4.2 When a track travels up

Every `fetch` (the launcher and the 15-minute task) first sends the tracks
in the outbox whose files are complete (the scanner's rules: no `.part`,
not modified in the last 10 seconds), records each answer in
`fetched.json`, and deletes its outbox file. Then it fetches as today. An
upload that fails stays in the outbox and is tried next run; the local file
is never touched.

### 4.3 A name the server already uses

Two different tracks can get the same file name. While a track is in the
outbox, `fetch` never writes over its path. If the server refuses the
upload because another track has that path, the track stays here only, the
server's track is not fetched over it, and the companion logs it once and
marks its outbox file `refused`, which keeps the path protected. Renaming either file is ruled out (decision 5).

### 4.4 In Rekordbox

During the set the DJ drags the file into Rekordbox, which adds a row for
it. At the next launcher run the importer finds that path in the collection
and skips it, as it already does for any track Rekordbox has
(`library.Import`, "never doubled"); the row the DJ made, with its cues,
stays. If the DJ did not drag it in, it is imported as usual. Nothing to
build here.

### 4.5 Deleted on the server, downloaded here

The two never mix. A track deleted on the server reaches the companion as
a tombstone in the listing, by audio id, and is handled as today (the
"GetSetMix: removed on server" playlist). A track downloaded here is known
only through the outbox, by the app's own record; the companion uploads
nothing else. If the DJ downloads here a track the server had deleted (the
same audio id), the upload brings it back on the server, the listing names
it again, and the companion handles that as a restore: the track leaves the
"removed on server" playlist.

### 4.6 The decision

Decision 12 in the log:

> A computer may send the server the tracks GetSetMix downloaded on it, at
> the same path, and nothing else. Why: a request downloaded during a set
> should reach the library like any other track, without a second folder.
> Rejected: keeping them on the computer only (the library misses them); a
> separate requests folder moved after the set (a path change in
> Rekordbox); sending every new local file (a file copied in by hand is not
> the library's).

## 5. Alternatives

- **A separate `Requests` folder.** Rejected by the maintainer: every track
  belongs in one folder.
- **A tick per download in the server's form, the server passing the job to
  the laptop.** Needs the laptop reachable from the server and online; the
  landing view gives the same choice with no new channel.
- **Two shortcuts, one per GetSetMix.** Rejected by the maintainer: one
  entry point.
- **The companion uploads every file it does not know.** Cannot tell a
  download from a file copied in by hand; the outbox can.

## 6. Open questions

1. A dragged-in track (4.4): the skip compares paths as the companion
   writes them, checked against Rekordbox 7.2 for imports; a drag from
   Explorer should match too. Checked by hand in the first pull request.
2. A track the server already has under another path: this computer may
   then hold it twice (here, and at the server's path if fetched before).
   Proposed: accept it for the first version and log it.

## 7. Testing

- Setup: the checkbox adds the local steps and the three settings;
  unticked, the server path is unchanged (existing tests).
- App: the landing view appears only with `server_url`; a finished download
  leaves one outbox file, and none without an outbox.
- Server: upload refuses taken paths, paths outside the root, bad tokens; a
  good upload is listed with its id.
- Companion: `fetch` uploads complete outbox tracks, records them, does not
  download them back, retries a failed upload, and never writes over a
  path still in the outbox.
- By hand on Windows: download on this computer with Rekordbox open, drag
  it in, close, open through the launcher; one row, cues kept, the track on
  the server.

## 8. Delivery

One pull request, as the maintainer asked.
