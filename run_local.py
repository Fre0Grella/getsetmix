"""GetSetMix — local app mode.

Same web UI, not always-on: starts the server and opens it in the default
browser. Works on Linux, Windows and macOS (ffmpeg must be on PATH, or in a
`bin` folder next to the packaged app, where Setup puts it).

    python run_local.py [--port 8765] [--no-browser]
"""
import argparse
import os
import sys
import threading
import time
import webbrowser


def default_data_dir() -> str:
    if getattr(sys, "frozen", False):
        # PyInstaller build: __file__ lives in a temp dir wiped on exit,
        # so persist next to the user profile instead.
        return os.path.join(os.path.expanduser("~"), ".getsetmix")
    return os.path.join(os.path.dirname(__file__), "data")


def log_to_file(data_dir: str) -> None:
    """Write the log to getsetmix.log in the data folder, trimmed past 1 MB:
    no console shows it (a build without one, or the companion's window)."""
    os.makedirs(data_dir, exist_ok=True)
    path = os.path.join(data_dir, "getsetmix.log")
    if os.path.exists(path) and os.path.getsize(path) > 1 << 20:
        os.replace(path, path + ".1")
    sys.stdout = sys.stderr = open(path, "a", encoding="utf-8", buffering=1)  # noqa: SIM115


def add_bundled_tools() -> None:
    """Setup installs ffmpeg and Deno into `bin` next to the packaged app."""
    if getattr(sys, "frozen", False):
        tools = os.path.join(os.path.dirname(sys.executable), "bin")
        if os.path.isdir(tools):
            os.environ["PATH"] = tools + os.pathsep + os.environ.get("PATH", "")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run GetSetMix locally")
    parser.add_argument("--port", type=int, default=int(os.environ.get("GSM_PORT", 8765)))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--stop-with-parent", action="store_true",
                        help="stop when the parent process closes its stdin pipe")
    args = parser.parse_args()
    if args.stop_with_parent and sys.stdin is None:
        sys.exit("--stop-with-parent needs a stdin pipe from the parent process")

    os.environ.setdefault("GSM_DATA_DIR", default_data_dir())
    # The companion's window gives a null stdout, not None: its flag says so.
    if sys.stdout is None or args.stop_with_parent:
        log_to_file(os.environ["GSM_DATA_DIR"])
    add_bundled_tools()
    url = f"http://{args.host}:{args.port}"

    # Imported here, after the environment above is set: app.config reads it on import.
    import uvicorn

    from app.main import app

    server = uvicorn.Server(uvicorn.Config(app, host=args.host, port=args.port, log_level="info"))

    def show() -> None:
        while not server.started and not server.should_exit:
            time.sleep(0.1)
        if not args.no_browser:
            webbrowser.open(url)

    def stop_at_eof() -> None:
        sys.stdin.read()  # returns when the parent closes the pipe
        server.should_exit = True

    if args.stop_with_parent:
        threading.Thread(target=stop_at_eof, daemon=True).start()
    threading.Thread(target=show, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
