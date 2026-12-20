"""Ingestion worker.

Runs batch downloads with bounded parallelism (global default 2, optional
per-batch override). Each track: download (yt-dlp + ffmpeg) -> tag (mutagen)
-> move into the library root -> add its library index row, and keep the
file's audio id on the track so the Downloads view can find it in the Library
later (issue #71). Failed tracks don't halt the batch; they are marked
`error` and can be retried per-track.
"""
from __future__ import annotations

import asyncio
import json
import logging
import shutil
import threading
import time
from pathlib import Path

from . import atomic, audiohash, library, tagger, ytdl
from .config import DATA_DIR, clamp_concurrency, settings
from .db import db, now_iso
from .naming import render_filename, unique_path

log = logging.getLogger("getsetmix.worker")


class BatchCancelled(Exception):
    pass


class Worker:
    def __init__(self) -> None:
        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._cancel = threading.Event()
        self._place = threading.Lock()  # one name pick + move at a time
        self._runners: list[asyncio.Task] = []
        self.active_downloads = 0

    @property
    def busy(self) -> bool:
        return self.active_downloads > 0 or not self._queue.empty()

    # --------------------------------------------------------------- batch
    async def start_batch(self, ids: list[str], concurrency: int | None = None) -> list[str]:
        """Queue staged tracks; spin up runners. Returns the queued ids."""
        self._cancel.clear()
        queued: list[str] = []
        for tid in ids:
            track = db.get_track(tid)
            if not track or track["status"] not in ("staged", "error", "fetch_error"):
                continue
            if not (track.get("title") and track.get("artist")):
                db.update_track(tid, status="fetch_error",
                                error="Title and artist are required")
                continue
            db.update_track(tid, status="queued", progress=0, error="")
            self._queue.put_nowait(tid)
            queued.append(tid)

        n = clamp_concurrency(concurrency or settings["concurrency"])
        self._runners = [r for r in self._runners if not r.done()]
        while len(self._runners) < n:
            self._runners.append(asyncio.create_task(self._runner()))
        return queued

    async def cancel_batch(self) -> int:
        """Stop active downloads, return queued tracks to `staged`."""
        self._cancel.set()
        drained = 0
        while not self._queue.empty():
            try:
                tid = self._queue.get_nowait()
            except asyncio.QueueEmpty:
                break
            db.update_track(tid, status="staged", progress=0)
            self._queue.task_done()
            drained += 1
        return drained

    # -------------------------------------------------------------- runner
    async def _runner(self) -> None:
        while True:
            try:
                tid = await asyncio.wait_for(self._queue.get(), timeout=30)
            except TimeoutError:
                return  # idle runner exits; recreated on next batch
            try:
                if self._cancel.is_set():
                    db.update_track(tid, status="staged", progress=0)
                else:
                    self.active_downloads += 1
                    try:
                        await asyncio.to_thread(self._process, tid)
                    finally:
                        self.active_downloads -= 1
            except Exception:
                log.exception("runner crashed on %s", tid)
            finally:
                self._queue.task_done()

    # ----------------------------------------------------- per-track logic
    def _process(self, tid: str) -> None:
        track = db.get_track(tid)
        if not track:
            return
        started = time.monotonic()
        tmpdir = DATA_DIR / "tmp" / tid
        try:
            db.update_track(tid, status="downloading", progress=0, error="")
            tmpdir.mkdir(parents=True, exist_ok=True)

            audio = self._download(track, tmpdir)

            db.update_track(tid, status="tagging", progress=100)
            # Tag first, place second: once the file has its final name,
            # paired computers can fetch it, so it must be complete by then.
            tagger.tag_file(str(audio), {**track, "file_path": str(audio)})
            final = self._place_in_library(track, audio)
            aid = self._index(track, final)
            self._send_later(tid, final)

            elapsed = time.monotonic() - started
            db.update_track(
                tid, status="ingested", progress=100, file_path=str(final),
                audio_id=aid, downloaded_at=now_iso(), download_seconds=elapsed,
            )
            db.bump("total_ingested")
            db.bump("download_seconds_sum", elapsed)
            db.bump("download_seconds_count")
            log.info("ingested %s -> %s (%.1fs)", tid, final.name, elapsed)
        except BatchCancelled:
            db.update_track(tid, status="staged", progress=0)
        except Exception as exc:  # per-track error, batch continues
            msg = ytdl.explain(exc)
            db.update_track(tid, status="error", error=msg)
            db.bump(f"errors_source:{track.get('source') or 'unknown'}")
            log.warning("track %s failed: %s", tid, msg)
        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)

    def _download(self, track: dict, tmpdir: Path) -> Path:
        fmt = settings["output_format"]
        cancel = self._cancel
        tid = track["id"]
        last = {"pct": -5.0}

        def hook(d: dict) -> None:
            if cancel.is_set():
                raise BatchCancelled()
            if d.get("status") == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                done = d.get("downloaded_bytes") or 0
                if total:
                    pct = done * 100.0 / total
                    if pct - last["pct"] >= 2:  # throttle DB writes
                        last["pct"] = pct
                        db.update_track(tid, progress=round(pct, 1))
            elif d.get("status") == "finished":
                db.update_track(tid, status="tagging", progress=100)

        postprocessor = {
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3" if fmt == "mp3" else "flac",
        }
        if fmt == "mp3":
            postprocessor["preferredquality"] = "320"

        with ytdl.ydl({
            "format": "bestaudio/best",
            "outtmpl": str(tmpdir / "%(id)s.%(ext)s"),
            "postprocessors": [postprocessor],
            "progress_hooks": [hook],
            "noplaylist": True,
            "socket_timeout": 30,
            "retries": 3,
        }) as ydl:
            ydl.extract_info(track["url"], download=True)

        ext = ".mp3" if fmt == "mp3" else ".flac"
        produced = sorted(tmpdir.glob(f"*{ext}"))
        if not produced:
            produced = sorted(p for p in tmpdir.iterdir() if p.is_file())
        if not produced:
            raise RuntimeError("Download produced no audio file")
        return produced[0]

    def _place_in_library(self, track: dict, audio: Path) -> Path:
        # Download directly into the configured library root (no inbox folder).
        root = Path(settings["library_root"])
        root.mkdir(parents=True, exist_ok=True)
        stem = render_filename(settings["filename_template"], track)
        with self._place:  # downloads run in threads: two could pick one name
            final, collided = unique_path(root, stem, audio.suffix.lower())
            if collided:
                log.warning("filename collision for %r, saved as %s", stem, final.name)
            # Land under a hidden name and rename: a computer downloading from
            # /api/link never sees half a file, even when the move is a copy.
            with atomic.replacing(final) as part:
                shutil.move(str(audio), part)
        return final

    def _send_later(self, tid: str, final: Path) -> None:
        """Leave the companion a note to send this track to the paired server
        (docs/design/set-requests.md, 3.3). A failure never fails the download."""
        if not settings["outbox"]:
            return
        try:
            rel = final.relative_to(Path(settings["library_root"])).as_posix()
            note = Path(settings["outbox"]) / f"{tid}.json"
            note.parent.mkdir(parents=True, exist_ok=True)
            with atomic.replacing(note) as part:
                part.write_text(json.dumps({"path": rel, "at": now_iso()}), "utf-8")
        except (OSError, ValueError):
            log.exception("could not leave %s for the server", final.name)

    def _index(self, track: dict, final: Path) -> str:
        """Add the file's index row; returns its audio id ("" if unreadable)."""
        # The row is there the moment the file is; the next reconcile would
        # find the file anyway, so a failure here never fails the download.
        lib = library.current()
        try:
            row = lib.file(lib.add_file(final, source_url=track.get("url") or ""))
            return row["audio_id"] if row else ""
        except Exception:
            log.exception("could not add %s to the library index", final.name)
        # Without a row the id is still worth keeping: the reconcile will add
        # one with the same id, computed by the same function.
        try:
            return audiohash.audio_id(final)
        except OSError:
            return ""


worker = Worker()
