"""The local app's start-up, outside the server (run_local.py)."""
import os
import socket
import subprocess
import sys
import time
import urllib.request

import run_local


def test_a_build_without_a_console_logs_to_a_file_and_trims_it(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)
    log = tmp_path / "getsetmix.log"
    log.write_bytes(b"x" * ((1 << 20) + 1))
    run_local.log_to_file(str(tmp_path))
    print("started")
    sys.stdout.close()
    assert log.read_text("utf-8") == "started\n"
    assert (tmp_path / "getsetmix.log.1").stat().st_size > 1 << 20


def test_the_server_stops_when_its_parent_closes_stdin_and_keeps_a_log(tmp_path):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = dict(os.environ, GSM_DATA_DIR=str(tmp_path / "data"), GSM_LIBRARY_ROOT=str(tmp_path / "library"))
    proc = subprocess.Popen([sys.executable, run_local.__file__, "--stop-with-parent", "--no-browser",
                             "--port", str(port)], stdin=subprocess.PIPE, env=env)
    try:
        url = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 30
        while True:
            try:
                urllib.request.urlopen(url + "/healthz", timeout=2).close()
                break
            except OSError:
                assert time.monotonic() < deadline, "the server did not start"
                time.sleep(0.2)
        assert proc.stdin is not None
        proc.stdin.close()
        proc.wait(timeout=15)  # raises if the server is still up
    finally:
        proc.kill()
    # The companion's window shows no console: the log must be in the file.
    assert "Uvicorn running" in (tmp_path / "data" / "getsetmix.log").read_text("utf-8")
