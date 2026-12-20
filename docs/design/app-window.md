# The GetSetMix window on the computer

| | |
|---|---|
| **Status** | implemented on 2026-12-20 (`companion/internal/appwindow`); macOS still to be tried by hand (section 6) |
| **Replaces** | the landing view of [set-requests 3.2](set-requests.md#32-the-landing-view), and `run_local.py --window` |
| **Depends on** | the companion and Setup |

## 1. Goals and non-goals

### Goals

- **The choice shows at once.** "Where to download?" no longer waits for
  Python. Target: drawn within 1 second of the click, measured (section 7).
- **A real window.** One window with GetSetMix's own icon. No console, no
  Edge window posing as an app.
- **One interface.** Phone, server and computer show the same web page. Only
  the small choice page lives in the companion.

### Non-goals

- **Remembering the choice.** It is asked every time, with nothing
  preselected from last time (maintainer, 2026-12-20).
- **Switching inside the window.** Close it and open GetSetMix again.
- **Moving Setup and the "downloading before Rekordbox" window** to the same
  kind of window. They can follow; they are not slow.
- **Linux.** Setup does not support it; `run_local.py` opens the browser as
  today.

## 2. Today

Measured on the maintainer's PC, 2026-12-20, from start to the first answer
of the local server, started warm:

| Started | Time |
|---|---|
| The installed app (one 36 MB file) | 5.2 s |
| The same code from source | 3.1 s, of which 2.4 s is loading Python modules |

The one-file build unpacks itself into a temporary folder at every start,
which probably explains most of the difference. The choice is part of the
web page, so it waits for all of this, also when the answer is "on the
server" and the local app is not needed.

## 3. Design

```mermaid
sequenceDiagram
  actor DJ
  participant C as Companion (window)
  participant E as Engine (Python)
  participant S as Server
  DJ->>C: GetSetMix shortcut
  C->>DJ: choice page
  C->>E: start, hidden
  alt On the server
    DJ->>C: On the server
    C->>E: stop
    C->>S: same window opens the server's page
  else On this computer
    DJ->>C: On this computer
    C->>E: same window opens the local page, when ready
  end
  DJ->>C: close
  C->>E: stop
```

**Engine** here means the local app: the Python server on `127.0.0.1` that
downloads and serves the web page. It stays, hidden, because yt-dlp is
Python and the page talks to it over HTTP, as the phone does to the server.

### 3.1 The companion opens the window

- New command `gsm-companion app`. The GetSetMix shortcut runs it through the
  build without a console (`gsm-companionw.exe`).
- The window is the system's own web view: WebView2 on Windows, WKWebView on
  macOS.
- The choice page is one HTML file built into the companion, in English and
  Italian (the language of the local app's settings), light and dark.
- With no paired server ("Just this computer") there is nothing to choose:
  the same page says "Starting…" and the local page follows.
- The server's address comes from `companion.json`.
- A second click on the shortcut brings the open window to the front.
- Links that open a new tab (the footer's, a track's source) open a second
  web view window: `jchv/go-webview2` has no hook to send them to the
  default browser.
- The choice page calls the companion through one function, `gsm`. The
  library cannot remove it, so every page has it; it does nothing once
  the choice is made, so the server's page cannot reach the companion.
- The web view keeps its data in the companion's folder, so a login to the
  server lasts.

### 3.2 The engine's life

- The companion starts it at once, while the DJ is still choosing, with
  `--no-browser` and a new flag, `--stop-with-parent`: the engine ends when
  its standard input closes. So it also ends if the companion crashes, on
  both systems.
- "On the server" closes that input. So does closing the window; a download
  in progress stops, as today.
- If the engine ends early or does not answer within 30 seconds, the page
  says so, and offers the log and "Try again". Never an empty window.
- If something already answers on the port as GetSetMix, the window uses it
  and does not stop it at the end.

### 3.3 A folder instead of one file

Windows and macOS releases ship the app as a zip with an unpacked folder
(PyInstaller `--onedir`, no console). Setup unpacks it into `app/`. The new
folder is put in place with a rename, so a failed download leaves the old
app working. The Linux file stays as it is.

### 3.4 What goes away

- The landing view: its HTML, script, words and tests, and the `server_url`
  setting, which only it reads.
- In `run_local.py`: `--window`, `open_window`, `seed_profile`, `chromium`
  and `already_running`.

A computer set up before this keeps its old app and shortcut, which work
together, until Setup runs again.

## 4. Alternatives

| Alternative | Why not |
|---|---|
| **Electron** | Ships its own Chromium, and still has to start Python. |
| **Tauri** | The same idea with Rust, a third language beside Go and Python. |
| **Flutter or React Native** | One code for web and native, but the whole interface (about 5,700 lines) is written again. |
| **A system dialog for the choice** (no web view) | Instant, but the page after it would still need a window: the Edge one. |
| **Only the folder build** | Saves part of the wait; the choice still waits for Python, and the window stays Edge. |

## 5. Dependencies

| System | Library | Note |
|---|---|---|
| Windows | `jchv/go-webview2` | pure Go; WebView2 is part of Windows 11 and of updated Windows 10 |
| macOS | `webview/webview_go` | needs cgo, which the macOS build already uses |

Their licenses go in the third-party notices. Without WebView2 on an old
Windows 10, a message names it and links Microsoft's installer.

## 6. Open questions

The prototype (2026-12-20, Windows 11, `jchv/go-webview2`, a 3.6 MB test
program) answered the first one:

1. **Speed: met on Windows.** From start to the choice drawn: 1.14 s the
   first time, with a new data folder; then 0.67 to 0.72 s.

Still open:

2. **Basic Auth.** A server may ask for a name and password in the
   browser's own dialog. On Windows WebView2 shows its own: tried by the
   maintainer. macOS is not tried yet: if WKWebView shows nothing, the
   companion opens such a server in the default browser.
3. **Picking a file** (a cover upload): works on Windows, tried by the
   maintainer; macOS is not tried yet.

Questions 2 and 3 on macOS are checked by hand in step 3, which cannot be
released without them.

## 7. Testing

- **Companion (Go):** the engine starts while the choice is open; "on the
  server" and closing the window both stop it; one that was already running
  is left alone; one that fails shows the error page. With a fake engine and
  a fake window.
- **App (pytest):** `--stop-with-parent` ends the engine when its input
  closes.
- **Setup:** the zip is unpacked whole; a broken download leaves the old app
  in place; the shortcut runs `gsm-companion app`.
- **Release:** the built app starts and answers `/healthz`; today only
  `--help` is tried.
- **By hand, Windows and macOS:** time from click to choice and from choice
  to page; login; cover upload; preview playback.

## 8. Delivery

| Step | What | Goes on only if |
|---|---|---|
| 1 | Prototype of the window, not merged | section 6 is answered and the speed target is met |
| 2 | Folder build and Setup's zip | start time is measured again and is better |
| 3 | `gsm-companion app`, the engine's life, the shortcut | |
| 4 | Remove the landing view and `--window` | |

Step 2 is one pull request; steps 3 and 4 are one more. Every merge to
`main` is released, and step 3 alone would ask twice: in the window, then
on the old landing view. With step 3, two decisions go into the
[log](../architecture.md#9-decision-log): the companion owns the window, and
it uses the system's web view.
