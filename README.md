<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="app/static/assets/mark-light.svg">
    <img src="app/static/assets/mark.svg" alt="" width="150">
  </picture>
</p>

<h1 align="center">GetSetMix</h1>

<p align="center">
  <b>Get it when you hear it. Set it with one thumb. Mix it when you play.</b>
</p>

<p align="center">
  <a href="https://github.com/Fre0Grella/getsetmix/releases/latest"><b>Download GetSetMix Setup</b></a> ·
  <a href="https://fre0grella.github.io/getsetmix/docs.html">Docs</a> ·
  <a href="#install">How Setup works</a>
</p>

<p align="center">
  <a href="https://github.com/Fre0Grella/getsetmix/actions/workflows/ci.yml"><img src="https://github.com/Fre0Grella/getsetmix/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/Fre0Grella/getsetmix/actions/workflows/release.yml"><img src="https://github.com/Fre0Grella/getsetmix/actions/workflows/release.yml/badge.svg" alt="Release"></a>
  <a href="https://github.com/Fre0Grella/getsetmix/releases/latest"><img src="https://img.shields.io/github/v/release/Fre0Grella/getsetmix?label=latest" alt="Latest release"></a>
</p>

<p align="center">
  <img src="docs/screenshots/share-flow.png" alt="Get: share a video to GetSetMix from the phone's share menu. Set: GetSetMix opens with the track, pick a genre. Mix: the track is in Rekordbox's GetSetMix playlist, downloaded and tagged." width="100%">
</p>

Getting a track you just heard into Rekordbox usually means a session at the
computer, later: find the song again, download it, fix its tags, import it.
By then you've often forgotten what it was.

GetSetMix takes that session away. When you hear something you like, in a
video, a set, or one you just found with Shazam, you share its YouTube or
SoundCloud link from your phone, right then. By the time you sit down to
play, it's downloaded, tagged, and already in your Rekordbox collection.

## How it works

**GET.** You hear a track you want. In the YouTube or SoundCloud app on your
phone, tap **Share ▸ GetSetMix**. That's the whole step: GetSetMix is in the
share menu like any other app, and it opens straight on the track. A
playlist or a whole set becomes one row per track.

**SET.** Title and artist are already filled in. Pick the genre with one tap,
fix anything that's off, and send it. Tracks you already own are flagged
before you download them twice.

**MIX.** Your home server downloads it (MP3 320 or FLAC), tags it with the
cover and keeps it in your library, which is also your backup. Your computer
fetches it on its own, and when you open Rekordbox it's already in the
*GetSetMix* playlist. Nothing to search, download or import.

No home server? GetSetMix also runs on just your computer: you paste the
link there instead, and Set and Mix work the same. (Share to GetSetMix is
Android only: iPhones don't let web apps into the share menu.)

> Use GetSetMix only for content you have the rights to download.

## Features

<p align="center">
  <img src="docs/screenshots/app-desktop.png" alt="GetSetMix on a computer: a batch downloading, tracks ready to review, one already in the library" width="68%">
  &nbsp;
  <img src="docs/screenshots/app-phone.png" alt="GetSetMix on a phone: a track opened for editing, with one-tap genre picks" width="23%">
</p>

**Get: from your phone, the moment you hear it**

- **Share to GetSetMix** from YouTube, SoundCloud or any app that shares a link: install GetSetMix on Android from the browser and it appears in the share menu
- Single tracks, playlists and whole sets, from anything [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports
- Or paste a link on the computer: <kbd>Ctrl</kbd>+<kbd>V</kbd> anywhere on the page

**Set: the metadata, right the first time**

- Every field editable before anything downloads, with a DJ-genre picker and cover search or upload
- Duplicate detection against the Library, by source link or a fuzzy title and artist match; a finished download says whether its file is still in the Library, or in the trash (with Restore)
- ID3v2.4 and FLAC tags with embedded artwork; filenames from a template (`{artist} - {title}`, and more)
- Batch downloads with progress per track, adjustable parallelism, cancel and retry; one failure never stops the batch

**Mix: in Rekordbox when you play**

- The [companion](companion/README.md) writes new tracks straight into the Rekordbox collection, safely (backup, one transaction, integrity check), whenever you open Rekordbox through its shortcut
- With a home server, tracks download to each paired computer on their own, one way, so the server stays the backup

**Running it**

- [GetSetMix Setup](#install) for Windows and macOS: on this computer, or on a home server with Docker or Kubernetes and automatic updates
- Phone-first web UI, light or dark, in English and Italian
- Private by default, with optional token or Basic Auth; Prometheus `/metrics`; runs in well under 1 GB of RAM

## Install

Download **GetSetMix Setup** from the [latest release](https://github.com/Fre0Grella/getsetmix/releases/latest)
(`GetSetMix-Setup-windows-x64.exe`, or `GetSetMix-Setup-macos.zip`) and open it. It asks one
question, where GetSetMix should run, and does the rest:

| | **Just this computer** | **With my home server** |
|---|---|---|
| GetSetMix runs | in its own window, while it's open | on the server, always on |
| Send tracks from your phone | no | yes (Share from YouTube / SoundCloud) |
| Setup installs | the app, ffmpeg and Deno; a *GetSetMix* shortcut | GetSetMix on Docker or Kubernetes, with automatic updates (Watchtower / Keel) |
| Tracks reach Rekordbox | straight away, through the companion | downloaded to this computer every 15 minutes while it's on, then imported |

For the home server, Setup shows **one command to paste on the server**
(over SSH, or at its own keyboard). The server reports what it has back to
Setup, you choose in the window, and the server installs GetSetMix, turns on
updates and pairs your computer. If GetSetMix already runs there, Setup keeps
it, with its tracks and settings, and only adds updates and the pairing.
Re-run Setup on a second computer to pair that one too.

Tracks reach the computer one way: the server keeps every track (your
backup), and deleting one on the computer never touches the server's copy.
Already sync the server's music folder with Nextcloud or Syncthing? Pick
*My server's music folder is already synced here* and Setup only watches it.

The phone app needs HTTPS. Setup turns it on with **Tailscale** when the
server has it (`tailscale serve`); without it, the phone can still open
GetSetMix on your home Wi-Fi but can't install it or share to it.

Windows may say it doesn't know the publisher (*More info* > *Run anyway*);
on macOS, right-click *GetSetMix Setup* > *Open* the first time. Neither is
signed yet; see [code signing](#code-signing).

### What Setup changes on your computer, and how to remove it

Setup asks before it does anything, needs no administrator rights, and
changes only your own user account:

- **The programs**: the companion (`gsm-companion`) and, for *Just this
  computer*, the GetSetMix app with ffmpeg and Deno, downloaded from their
  publishers' releases at pinned versions and checked against a SHA-256
  before use. Windows:
  `%LOCALAPPDATA%\GetSetMix`; macOS: `~/Library/Application Support/GetSetMix`
  and the apps in `~/Applications`.
- **Its own settings and memory**: Windows `%APPDATA%\GetSetMix`; macOS
  `~/Library/Application Support/GetSetMix`. Backups of Rekordbox's
  `master.db` taken before each import are kept there too.
- **A launcher** that imports new tracks and then starts Rekordbox (a
  Start-menu shortcut on Windows, an app in `~/Applications` on macOS), and,
  with a home server, a **scheduled task** that fetches new tracks every 15
  minutes (Windows Task Scheduler, a launchd agent on macOS).
- **Rekordbox's collection**: new tracks are added to `master.db` and to the
  *GetSetMix* playlist, only while Rekordbox is closed and after a backup.

To remove it, run `gsm-companion uninstall` (in the programs folder above):
it removes the launcher, the autostart and the scheduled task. Then delete
the two folders above. Tracks already in Rekordbox stay there; remove them in
Rekordbox if you want.

### Code signing

GetSetMix Setup and the companion are not code-signed yet, so Windows
Defender may flag them (a machine-learning false positive) and macOS asks
before opening them. Signing is planned for the public launch.

### Privacy

This program will not transfer any information to other networked systems
unless specifically requested by the user or the person installing or
operating it. The companion talks only to the GetSetMix server you pair it
with; the app downloads only the links you give it. No usage data is
collected.

The sections below are the same installs by hand.

## Quickstart — Docker Compose

```yaml
# deploy/docker-compose.yml (edit the music volume path)
services:
  getsetmix:
    build: ..
    ports: ["8765:8765"]
    volumes:
      - getsetmix-data:/data
      - /path/to/your/music/library:/music
    environment:
      GSM_LANGUAGE: en          # or it
      # GSM_AUTH_TOKEN: change-me   # enable token auth if exposed
volumes:
  getsetmix-data:
```

```bash
docker compose -f deploy/docker-compose.yml up -d --build
# open http://localhost:8765
```

## Kubernetes (first-class)

Plain manifests live in `deploy/k8s/getsetmix.yaml` (Namespace, ConfigMap, PVCs for data + music, Deployment with health probes and Prometheus scrape annotations, Service, optional Ingress commented out).

```bash
# 1. build & push the image, then point the Deployment at it
docker build -t ghcr.io/fre0grella/getsetmix:latest .
docker push ghcr.io/fre0grella/getsetmix:latest

# 2. apply
kubectl apply -f deploy/k8s/getsetmix.yaml
kubectl -n getsetmix get pods
```

Notes:

- `replicas: 1` with `strategy: Recreate` is intentional — state is SQLite on a PVC.
- Mount your real music library into the `music` PVC (or replace it with `hostPath`/NFS as your cluster dictates).
- A Helm chart is not included; the manifests are small enough to kustomize directly.

## Local app mode (Linux / Windows / macOS)

Same UI, not always-on — auto-opens your browser. Grab a prebuilt executable from the [Releases page](https://github.com/Fre0Grella/getsetmix/releases) (no Python needed, data lives in `~/.getsetmix`), or run from source:

```bash
pip install -r requirements.txt
# ffmpeg must be on PATH (apt install ffmpeg / brew install ffmpeg / winget install ffmpeg)
# and so must a JavaScript runtime for YouTube — Deno is the default:
#   winget install DenoLand.Deno / brew install deno / curl -fsSL https://deno.land/install.sh | sh
python run_local.py            # opens http://127.0.0.1:8765
python run_local.py --port 9000 --no-browser
```

> **YouTube downloads fail with `HTTP Error 403`?** YouTube only serves media to
> clients that solve its JavaScript challenges. yt-dlp does that with an external
> runtime (Deno, or Node ≥ 22) plus the `yt-dlp-ejs` scripts that
> `yt-dlp[default]` installs. The Docker image ships both and is rebuilt every
> week with the newest yt-dlp; in local mode GetSetMix shows a banner when the
> runtime is missing or yt-dlp is out of date. `GET /api/status` reports both.

## Using it

1. Paste a link into the field in the bottom bar, or press <kbd>Ctrl</kbd>+<kbd>V</kbd> anywhere on the page (playlists fan out into one row per entry). With the field empty, **Add** reads the clipboard. On Android, install the app and share links to it from YouTube or SoundCloud.
2. Rows resolve their metadata. Fix title/artist, pick a genre, optionally set the album and the cover. On a computer every field is editable in place (hover the artwork to search or upload a cover); on a phone, tap a row to open it, with one-tap genre picks under the genre field.
3. Press **Download** to start the batch (the ×N selector overrides parallelism for this batch only). Edits lock once a track is queued.
4. Watch per-track progress and the batch bar; cancel anytime (in-flight tracks are stopped and re-staged).
5. When tracks show **In your library**, the companion brings them into Rekordbox (below). The label follows the Library: a track you delete there shows **In the trash**, with a Restore button, and one that is gone for good shows **Not in your library anymore**. A staged track the Library already has (same source link, or the same title and artist) is marked **Already owned?**; tap the mark to open that track, and **Download** asks before making a second copy.

### Into Rekordbox: gsm-companion

[`companion/`](companion/README.md) is the program on the computer that runs
Rekordbox, and GetSetMix Setup installs it for you. It adds new tracks
**straight into the Rekordbox collection** (into a `GetSetMix` playlist).
Without it, add the files from the library folder to Rekordbox yourself.
With a home server it also downloads them first
(`gsm-companion fetch`, every 15 minutes while the computer is on). Nothing
has to stay running: Rekordbox must be closed while its database is written,
so you open Rekordbox through a *Rekordbox (GetSetMix)* shortcut that imports
first (≈1 s) and then starts it. By hand:

```sh
gsm-companion setup && gsm-companion install
```

## Share to GetSetMix (Android)

GetSetMix ships as an installable PWA with a [Web Share Target](https://developer.mozilla.org/en-US/docs/Web/Manifest/share_target), so you can push a link into it straight from the YouTube or SoundCloud share sheet instead of copy-pasting.

1. **Expose the instance over HTTPS.** Browsers only let a site install (and register a share target) from a secure origin. The simplest route is the Kubernetes deployment behind a TLS Ingress — uncomment and adapt the Ingress block in `deploy/k8s/getsetmix.yaml` (it includes a cert-manager `tls:` example). Any HTTPS reverse proxy works too.
2. **Install it.** Open the HTTPS URL in **Chrome/Edge on your Android phone** → menu → **Install app / Add to Home screen**.
3. **Share.** In the YouTube or SoundCloud app, tap **Share → GetSetMix**. The app opens, the link is fetched, and the track appears staged in the list — edit metadata and hit **Download** as usual.

Notes:

- **Android only.** iOS Safari doesn't implement the Web Share Target API, so GetSetMix can't appear in the iPhone share sheet (paste-link still works).
- If you've enabled `GSM_AUTH_TOKEN` / Basic Auth, open the installed app and authenticate once first — the token is stored in the browser and reused when you share.

## Configuration

Everything is editable in the UI (settings icon) and persisted to `<data>/config.json`. The theme (Auto, Light or Dark) is the exception: it's kept per device, in the browser. Environment variables override on boot:

| Variable | Default | Purpose |
|---|---|---|
| `GSM_DATA_DIR` | `./data` (`/data` in Docker) | SQLite DB, config, covers |
| `GSM_LIBRARY_ROOT` | `./music` (`/music` in Docker) | Downloads land directly here (no inbox folder) |
| `GSM_OUTPUT_FORMAT` | `mp3` | `mp3` (320 kbps) or `flac` — global only |
| `GSM_CONCURRENCY` | `2` | Global parallel-download default |
| `GSM_FILENAME_TEMPLATE` | `{artist} - {title}` | Tokens: `{title} {artist} {album} {source} {id} {genre}` |
| `GSM_LANGUAGE` | `en` | `en` or `it` |
| `GSM_TRASH_DAYS` | `30` | Days a track deleted in the Library stays in the trash (`<library>/.trash/`); `0` keeps it until the trash is emptied by hand |
| `GSM_EDIT_HISTORY_DAYS` | `30` | Days a batch edit of tags can be undone; after that it stays in the history without its changes. `0` keeps every edit undoable |
| `GSM_AUTH_TOKEN` | *(unset)* | Static token auth (`X-Auth-Token`, `Authorization: Bearer`, or `?token=`) |
| `GSM_BASIC_USER` / `GSM_BASIC_PASS` | *(unset)* | HTTP Basic Auth alternative |

With auth enabled the API and `/metrics` return 401 without credentials; the UI prompts for the token once and stores it in the browser.

## Metrics

`GET /metrics` (Prometheus text format):

```
getsetmix_jobs{status="..."}            # job counts by status
getsetmix_active_downloads
getsetmix_download_duration_seconds_sum / _count
getsetmix_errors_total{source="..."}
getsetmix_songs_downloaded{window="30d"|"365d"|"all"}
getsetmix_healthy
```

`GET /healthz` returns `ok` for probes.

## Development, CI/CD & releases

```bash
pip install -r requirements.txt pytest httpx ruff pre-commit
python -m pytest tests/ -v     # unit + API tests (no network needed)
ruff check app tests run_local.py
pre-commit install --hook-type commit-msg --hook-type pre-commit   # local guard rails
```

### Conventional Commits are mandatory

Commit messages **must** follow [Conventional Commits](https://www.conventionalcommits.org/) — versioning is fully automated from them, so a non-conforming message fails CI:

| Commit | Example | Version bump |
|---|---|---|
| `fix:` | `fix: stop crash on empty playlist` | patch — `1.0.0 → 1.0.1` |
| `feat:` | `feat: share target for YouTube` | minor — `1.0.0 → 1.1.0` |
| `feat!:` / `BREAKING CHANGE:` footer | `feat!: drop Python 3.10` | major — `1.0.0 → 2.0.0` |

Other types (`chore`, `docs`, `ci`, `refactor`, `test`, …) are valid and release nothing on their own. The local `commit-msg` hook (from `pre-commit install` above) and the `commitlint.yml` workflow both enforce the format; to hard-block bad commits, enable branch protection on `main` and require the **Commit lint** check.

### CI/CD workflows (`.github/workflows/`)

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | push to `main`, every PR | ruff lint, pytest suite (with ffmpeg), and a no-push Docker build as a PR safety net |
| `commitlint.yml` | push to `main`, every PR | validates commit messages against Conventional Commits |
| `docker-publish.yml` | green `ci.yml` run on `main`, weekly | builds the image for **linux/amd64 + linux/arm64** and pushes to **GHCR** as `latest`, `main`, and the commit SHA |
| `release.yml` | green `ci.yml` run on `main` | **automated semantic versioning**: bumps the version from the commits, tags `vX.Y.Z`, creates the GitHub Release, builds **GetSetMix Setup** (Windows / macOS), the standalone executables (Windows / macOS / Linux, PyInstaller) and the immutable versioned images (`:1.2.3`, `:1.2`, `:1`) |
| `pages.yml` | push to `main` touching `site/**` | deploys the landing + docs site in `site/` to **GitHub Pages** |
| `companion.yml` | changes under `companion/`, `companion-v*` tags | tests the companion and Setup on Windows/macOS/Linux and builds GetSetMix Setup as a downloadable artifact (before a release, try it with `wizard --demo`: a real install needs the released app and image); when `companion/VERSION` names an unreleased version on `main`, builds Windows + universal macOS binaries and publishes the `companion-vX.Y.Z` release |

One-time setup after pushing to GitHub:

1. Replace `Fre0Grella` with your GitHub username in `deploy/k8s/getsetmix.yaml`, `site/*.html`, and this README (`grep -rl Fre0Grella .`).
2. **Settings ▸ Pages ▸ Source: GitHub Actions** to enable the site.
3. After the first publish, **Packages ▸ getsetmix ▸ Package settings ▸ Change visibility** if you want the image public (no `imagePullSecrets` needed in K8s).
4. *(optional)* **Settings ▸ Branches** → protect `main` and require the **Commit lint** check so only Conventional Commits can land.
5. **If `main` requires signed commits**, give the release bot a signing key so its version-bump commit is accepted (run once, locally, with `gh` authenticated):

   ```bash
   ssh-keygen -t ed25519 -C "getsetmix-release-bot" -f gsm_release_key -N ""
   gh ssh-key add gsm_release_key.pub --type signing --title "getsetmix release bot"
   gh secret set SSH_SIGNING_PRIVATE_KEY < gsm_release_key
   gh secret set SSH_SIGNING_PUBLIC_KEY  < gsm_release_key.pub
   rm gsm_release_key gsm_release_key.pub   # the keys now live in GitHub
   ```

   Set `git_committer_email` in `release.yml` to a verified email on the account that owns the signing key so the bot's commits show as **Verified**.

Releasing is automatic — just merge Conventional Commits to `main`. Both
`release.yml` and `docker-publish.yml` wait for `ci.yml` to pass on the
merged commit, so a commit whose tests fail on `main` never ships:

```text
feat: …  →  semantic-release tags v1.1.0, publishes the GitHub Release with
            getsetmix-windows-x64.zip / -macos-arm64.zip / -linux-x64, and pushes
            ghcr.io/fre0grella/getsetmix:1.1.0 (+ :1.1, :1)
```

The website lives in `site/` — a static landing page (`index.html`) and documentation (`docs.html`), no build step. Edit and push; the workflow handles the rest.

## Project layout

```
app/
  main.py        # FastAPI app, API routes, auth middleware
  worker.py      # asyncio download queue (yt-dlp + ffmpeg)
  metadata.py    # server-side metadata fetch, playlist fan-out
  tagger.py      # ID3v2.4 / FLAC tagging + cover embedding
  library.py     # the Library index: one row per audio file, trash, tag edits
  matching.py    # same-song rules (source link, title + artist tokens)
  naming.py      # filename templates + sanitization
  db.py          # SQLite persistence (tracks, history, counters)
  metrics.py     # Prometheus exposition
  config.py      # settings + env overrides
  link.py        # /api/link: paired computers download finished tracks
  static/        # the UI (vanilla JS, no build step)
companion/       # Go: the Rekordbox companion, which is also GetSetMix Setup
  internal/setup/         # Setup's window (local web UI) and install steps
  internal/serverscript/  # the scripts Setup sends to a home server
  internal/fetch/         # one-way download from the server
  scripts/build-setup.sh  # builds Setup for Windows / macOS
deploy/
  docker-compose.yml
  k8s/getsetmix.yaml
site/            # landing + docs, deployed to GitHub Pages
tests/           # pytest suite run by CI
.github/workflows/   # ci.yml · docker-publish.yml · pages.yml
run_local.py     # local app mode
companion/       # gsm-companion (Go): imports deliveries into Rekordbox's master.db
```

## API sketch

| Method & path | Purpose |
|---|---|
| `POST /api/tracks {url}` | Add URL (playlist fans out); returns ids + duplicate flag |
| `GET /api/tracks` | All rows + active download count; finished rows carry `library_state` (`present` / `trashed` / `absent`) and `library_id`, staged ones `duplicate`, `duplicate_reason` (the matching Library track) and `duplicate_of` |
| `PATCH /api/tracks/{id}` | Edit metadata (only before download / after error) |
| `DELETE /api/tracks/{id}` | Remove row |
| `POST /api/tracks/{id}/cover` / `GET …/cover` | Upload / fetch cover |
| `GET /api/cover-search?q=` | Cover candidates (iTunes) |
| `POST /api/tracks/{id}/retry` | Retry a failed track |
| `POST /api/batch/start {ids?, concurrency?}` | Start batch |
| `POST /api/batch/cancel` | Cancel batch, re-stage in-flight |
| `GET/PUT /api/settings` | Read / update settings |
| `GET /api/stats` · `GET /api/history` · `POST /api/purge` | Stats, URL history, manual purge |

## Architecture

[`docs/architecture.md`](docs/architecture.md) is the overview: the parts, how they talk, where they run, and the decision log. Design docs for single modules live in `docs/design/`, and the results of research spikes in `docs/research/`.

## License

GetSetMix is free software under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). You can run, study, change and share it; if you offer a modified GetSetMix to others over a network, you have to publish your changes under the same license. The components GetSetMix ships or downloads, and their licenses, are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Every build carries them: the Docker image has both files in `/usr/share/doc/getsetmix/`, the executables have them bundled and the running app shows them at `/licenses` (the footer link), each GitHub Release lists them as assets, and GetSetMix Setup shows them from its "Licenses" link and `gsm-companion licenses`.
