"""The library index: one row per audio file under the library root.

The disk is the truth; the index is a cache of it that a reconcile pass
brings back in line (docs/design/library.md, 4.1). A pass walks the root with
the link's skip rules, leaves files changed in the last 10 seconds alone,
reads nothing for a file whose size and mtime match its row, hashes the rest
in batches committed as they go (so a first index resumes after a restart),
follows files moved outside GetSetMix by their audio id, marks vanished
files missing and, after 24 hours, gone. If a pass would mark more than 20%
of the library, and more than 10 files, as missing, it marks none and sets
`unavailable` instead.

A delete moves the file to `<root>/.trash/<UTC time>-<id>/<path>` and makes
its row a `trashed` tombstone; a restore moves it back; a daily purge deletes
trash older than `trash_days` and turns those rows `gone` (design 4.4).

Time comes from an injectable clock, so the settle and grace times are
testable without waiting.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import sqlite3
import stat
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import mutagen
from mutagen.id3 import ID3
from mutagen.mp4 import MP4Tags

from . import atomic, audiohash, config, matching, rules, tagger, thumbs
from . import db as dbmod
from .link import AUDIO_EXTS, served
from .link import _skip as skipped  # the link's skip rules, shared on purpose

log = logging.getLogger("getsetmix.library")

SETTLE_SECONDS = 10
GRACE_SECONDS = 24 * 3600
GUARD_SHARE = 0.20
GUARD_MIN = 10
BATCH = 50                  # files hashed per committed batch
INTERVAL_SECONDS = 5 * 60   # the periodic pass
LINK_MAX_AGE = 60           # /api/link/files reconciles when the last pass is older
LINK_WAIT = 10              # ...and waits this long for it, once the library is indexed
LIVE =("present", "missing")
SORTS = {"added": "added_at", "artist": "artist COLLATE NOCASE",
         "title": "title COLLATE NOCASE", "genre": "genre COLLATE NOCASE"}
SORT_COLUMNS = {"added": "added_at", "artist": "artist", "title": "title", "genre": "genre"}
STATES = ("present", "trashed")
# Which row speaks for a download when several share its audio id or path:
# one the DJ can play, then one they can restore, then the tombstones.
WHEREABOUTS = {"present": 0, "trashed": 1, "missing": 2, "gone": 3}
TAG_FIELDS = ("title", "artist", "album", "genre", "comment")
BULK_ACTIONS = ("delete", "restore", "set_genre")
ARTIST_MARK = "\x1f"        # between the names in the `artists` column
MAX_SELECTION = 10_000      # tracks one bulk request or one batch edit may name
HELD_SHOWN = 5              # values of a field the *Now:* hint of the edit dialog lists
TRASH_DIR = ".trash"      # inside the root; the dot keeps it out of the walk and the link
DAY = 24 * 3600


class LibraryError(Exception):
    """A request the library refuses, with the HTTP status that says why."""

    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _trash_folder(root: Path, trash_rel: str | None) -> Path | None:
    """The `<UTC time>-<id>` folder a trash path lives in, or None if it is not one."""
    parts = (trash_rel or "").split("/")
    if len(parts) < 3 or parts[0] != TRASH_DIR or parts[1] in ("", ".", ".."):
        return None
    return root / TRASH_DIR / parts[1]


YEAR_RANGE = (1000, 9999)


@dataclass
class WriteResult:
    """What write_tags did: the updated item, or the fields whose values differ.
    When the cover was written, `previous_cover` is the image it replaced."""
    item: dict | None = None
    differs: dict | None = None
    previous_cover: tagger.Cover | None = None

    @property
    def written(self) -> bool:
        return self.differs is None


def check_image(data: bytes) -> tuple[bytes, str]:
    """An image taken as a cover, with its mime type read from its bytes.
    Raises LibraryError: 413 over 10 MB, 400 not a JPEG, PNG or WebP image."""
    if len(data) > tagger.MAX_COVER:
        raise LibraryError(413, "the image is larger than 10 MB")
    mime = tagger.image_type(data)
    if mime is None:
        raise LibraryError(400, "the cover must be a JPEG, PNG or WebP image")
    return data, mime


def cover_digest(cover: tagger.Cover | bytes | None) -> str | None:
    """What a precondition on a cover compares: a hash of its bytes, or None."""
    if cover is None:
        return None
    return hashlib.sha256(cover[0] if isinstance(cover, tuple) else cover).hexdigest()


def check_ids(ids) -> list[int]:
    """A selection of track ids, each once, in the order given. Raises
    LibraryError: 400 not a non-empty list of integers, 413 more than
    MAX_SELECTION."""
    if (not isinstance(ids, list) or not ids
            or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
        raise LibraryError(400, "ids must be a list of track ids")
    ids = list(dict.fromkeys(ids))
    if len(ids) > MAX_SELECTION:
        raise LibraryError(413, f"at most {MAX_SELECTION} tracks at once")
    return ids


def check_fields(values: dict, what: str = "changes") -> dict:
    """The six editable fields with valid values; a 400 names what is wrong.

    The year's range applies to what is written. `expect` holds what a file
    may already contain, so there any integer year is a value to compare.
    """
    if not isinstance(values, dict):
        raise LibraryError(400, f"{what} must be an object")
    out = {}
    for field, value in values.items():
        if field not in tagger.EDIT_FIELDS:
            raise LibraryError(400, f"{field} is not an editable field")
        if field == "year":
            valid = value is None or (isinstance(value, int) and not isinstance(value, bool)
                                      and (what == "expect"
                                           or YEAR_RANGE[0] <= value <= YEAR_RANGE[1]))
            if not valid:
                raise LibraryError(400, f"year must be an integer from {YEAR_RANGE[0]} to "
                                        f"{YEAR_RANGE[1]}, or null")
        elif not isinstance(value, str):
            raise LibraryError(400, f"{field} must be text")
        out[field] = value
    return out


def _link_file(r) -> dict:
    """A present row as the link lists it (design 3.5)."""
    return {"path": r["path"], "size": r["size"], "mtime": r["mtime_ns"] // 1_000_000_000,
            "id": r["audio_id"], "rev": r["content_rev"]}


def _ts(iso: str) -> float:
    return datetime.fromisoformat(iso).timestamp()


# ------------------------------------------------------------------ tags
def _joined(values) -> tuple[str, bool]:
    values = [str(v) for v in (values or [])]
    return "; ".join(values), len(values) > 1


def _year(text: str) -> int | None:
    m = re.match(r"\s*(\d{4})", text or "")
    return int(m.group(1)) if m else None


def read_tags(path: Path) -> dict:
    """Tags and stream info as the file holds them. Never raises.

    Several values in one field are joined with "; " in file order and the
    field is named in `multi` (design 3.2, proposal 17).
    """
    out: dict[str, Any] = {f: "" for f in TAG_FIELDS}
    out.update(year=None, has_cover=0, multi="", duration=None, bitrate=None, sample_rate=None)
    try:
        audio = mutagen.File(path)  # pyright: ignore[reportPrivateImportUsage]
    except Exception:
        return out
    if audio is None:
        return out
    out.update(_stream_info(audio))
    values: dict[str, list] = {}
    year_text = ""
    try:
        year_text, out["has_cover"] = _tag_values(audio, values)
    except Exception:
        log.warning("could not read the tags of %s", path, exc_info=True)
    multi = []
    for field, found in values.items():
        out[field], several = _joined(found)
        if several:
            multi.append(field)
    out["multi"] = ",".join(f for f in TAG_FIELDS if f in multi)
    out["year"] = _year(year_text)
    return out


def _stream_info(audio) -> dict[str, Any]:
    """Duration (s), bitrate (kbps) and sample rate, each None when unknown."""
    info = getattr(audio, "info", None)
    if info is None:
        return {}
    length = getattr(info, "length", None)
    bitrate = getattr(info, "bitrate", None)
    return {"duration": round(float(length), 3) if length else None,
            "bitrate": int(bitrate) // 1000 if bitrate else None,
            "sample_rate": getattr(info, "sample_rate", None) or None}


def _tag_values(audio, values: dict[str, list]) -> tuple[str, int]:
    """Fill `values` with each tag field's values, in file order; returns the
    year as written and whether a cover is embedded (1 or 0)."""
    tags = audio.tags
    if isinstance(tags, ID3):
        return _id3_values(tags, values)
    if isinstance(tags, MP4Tags):
        return _mp4_values(tags, values)
    if tags is not None and hasattr(tags, "get"):  # Vorbis comments
        return _vorbis_values(audio, tags, values)
    return "", 0


def _id3_values(tags: ID3, values: dict[str, list]) -> tuple[str, int]:
    for field, frame in (("title", "TIT2"), ("artist", "TPE1"),
                         ("album", "TALB"), ("genre", "TCON")):
        if frame in tags:
            values[field] = list(tags[frame].text)
    # the comment the tagger writes: no description, English first
    comments = [c for c in tags.getall("COMM") if c.desc == ""]
    comments.sort(key=lambda c: c.lang != "eng")
    if comments:
        values["comment"] = list(comments[0].text)
    year_text = str(tags["TDRC"].text[0]) if "TDRC" in tags and tags["TDRC"].text else ""
    return year_text, int(bool(tags.getall("APIC")))


def _mp4_values(tags: MP4Tags, values: dict[str, list]) -> tuple[str, int]:
    for field, atom in (("title", "\xa9nam"), ("artist", "\xa9ART"), ("album", "\xa9alb"),
                        ("genre", "\xa9gen"), ("comment", "\xa9cmt")):
        if atom in tags:
            values[field] = list(tags[atom])
    return str((tags.get("\xa9day") or [""])[0]), int(bool(tags.get("covr")))


def _vorbis_values(audio, tags, values: dict[str, list]) -> tuple[str, int]:
    for field in TAG_FIELDS:
        found = tags.get(field)
        if found:
            values[field] = list(found)
    pictures = getattr(audio, "pictures", None)
    return (str((tags.get("date") or [""])[0]),
            int(bool(pictures) or bool(tags.get("metadata_block_picture"))))


def _finding(tags: dict) -> dict:
    """The columns behind the artist and problem filters (design 4.5.2): the
    folded names between ARTIST_MARK, the problems between commas."""
    names = [matching.fold(a) for a in rules.artists_of(tags.get("artist") or "",
                                                         tags.get("title") or "")]
    problems = rules.problems_of(tags, bool(tags.get("has_cover")))
    return {"artists": ARTIST_MARK + ARTIST_MARK.join(names) + ARTIST_MARK if names else "",
            "problems": "," + ",".join(problems) + "," if problems else ""}


def _search(rel: str, tags: dict) -> str:
    name = rel.rsplit("/", 1)[-1]
    return matching.fold(" ".join([tags["title"], tags["artist"], tags["album"], tags["genre"],
                                   name]))


# ------------------------------------------------------------------ walk
def _walk(root: Path) -> list[tuple[str, int, int]]:
    """(relative path, size, mtime_ns) of every audio file the link would serve."""
    found: list[tuple[str, int, int]] = []
    stack = [(root, "")]
    while stack:
        folder, prefix = stack.pop()
        try:
            entries = list(os.scandir(folder))
        except OSError:
            continue
        for entry in entries:
            if skipped(entry.name):
                continue
            try:
                if entry.is_dir(follow_symlinks=False):
                    stack.append((Path(entry.path), prefix + entry.name + "/"))
                    continue
                if os.path.splitext(entry.name)[1].lower() not in AUDIO_EXTS:
                    continue
                st = entry.stat()
            except OSError:
                continue
            if st.st_size:
                found.append((prefix + entry.name, st.st_size, st.st_mtime_ns))
    return found


def _settled(root: Path, now: float) -> tuple[dict[str, tuple[int, int]], set[str]]:
    """The walk split in two: {path: (size, mtime_ns)} of the files that have
    settled, and the paths changed in the last SETTLE_SECONDS, left alone."""
    settle_ns = int((now - SETTLE_SECONDS) * 1e9)
    on_disk: dict[str, tuple[int, int]] = {}
    settling: set[str] = set()
    for rel, size, mtime_ns in _walk(root):
        if mtime_ns > settle_ns:
            settling.add(rel)
        else:
            on_disk[rel] = (size, mtime_ns)
    return on_disk, settling


# --------------------------------------------------------------- the index
class Library:
    def __init__(self, database, root: Callable[[], Path] | None = None,
                 clock: Callable[[], float] = time.time,
                 trash_days: Callable[[], int] | None = None) -> None:
        self.db = database
        self.root = root or (lambda: Path(config.settings["library_root"]))
        self.clock = clock
        self.trash_days = trash_days or (lambda: int(config.settings["trash_days"]))
        self._pass = threading.Lock()
        self._idle = threading.Event()
        self._idle.set()
        self._writing = threading.Lock()  # one tag write, delete or restore at a time
        self.progress = {"running": False, "done": 0, "total": 0}

    # -------------------------------------------------------------- meta
    def _meta(self, conn: sqlite3.Connection, key: str) -> str | None:
        row = conn.execute("SELECT value FROM library_meta WHERE key = ?", (key,)).fetchone()
        return row[0] if row else None

    def _set_meta(self, conn: sqlite3.Connection, key: str, value: str) -> None:
        conn.execute("INSERT INTO library_meta (key, value) VALUES (?, ?) "
                     "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))

    def _next_rev(self, conn: sqlite3.Connection) -> int:
        rev = int(self._meta(conn, "rev") or 0) + 1
        self._set_meta(conn, "rev", str(rev))
        return rev

    # ------------------------------------------------------------ passes
    def trigger(self, accept_missing: bool = False) -> bool:
        """Start a pass in the background; False if one is running (dropped)."""
        if not self._pass.acquire(blocking=False):
            return False
        self._idle.clear()

        def run() -> None:
            try:
                self._reconcile(accept_missing)
            except Exception:
                log.exception("library reconcile failed")
            finally:
                self._idle.set()
                self._pass.release()

        threading.Thread(target=run, name="library-reconcile", daemon=True).start()
        return True

    def wait(self, timeout: float | None = None) -> bool:
        """Until no background pass runs; False on timeout."""
        return self._idle.wait(timeout)

    def reconcile(self, accept_missing: bool = False) -> dict | None:
        """One pass, now, in this thread; None if another pass is running."""
        if not self._pass.acquire(blocking=False):
            return None
        try:
            return self._reconcile(accept_missing)
        finally:
            self._pass.release()

    def _backfill(self) -> int:
        """Fill the finding columns of rows indexed before they existed, from
        the rows' own values; no file is read and no `rev` is taken."""
        with self.db.transaction() as conn:
            rows = [dict(r) for r in conn.execute(
                "SELECT * FROM library_files WHERE problems IS NULL")]
            for r in rows:
                cols = _finding(r)
                conn.execute("UPDATE library_files SET artists = ?, problems = ? WHERE id = ?",
                             (cols["artists"], cols["problems"], r["id"]))
        return len(rows)

    def _reconcile(self, accept_missing: bool) -> dict:
        """`accept_missing`: someone said the vanished files are really gone,
        so the guard lets a mass delete pass. Without the folder itself it never does."""
        self._backfill()
        root = self.root()
        now = self.clock()
        on_disk, settling = _settled(root, now)

        with self.db.transaction() as conn:
            rows = {r["path"]: dict(r) for r in conn.execute(
                "SELECT * FROM library_files WHERE state IN ('present', 'missing')")}
            # The first index of an existing library: a file is dated by its own
            # time, so sorting by "added" means something. Later, by when it is seen.
            first = self._meta(conn, "indexed") is None
        # Rows of a format the library no longer takes (Ogg, Opus: decision 16)
        # go at once, outside the guard: they did not vanish from the disk.
        dropped = [r for r in rows.values() if not served(r["path"])]
        for r in dropped:
            del rows[r["path"]]
        library_size = sum(1 for r in rows.values() if r["state"] == "present")

        work: list[tuple[str, int, int]] = []
        back: list[dict] = []
        for rel, (size, mtime_ns) in on_disk.items():
            row = rows.get(rel)
            if row and row["size"] == size and row["mtime_ns"] == mtime_ns:
                if row["state"] == "missing":
                    back.append(row)
                continue
            work.append((rel, size, mtime_ns))
        work.sort()

        # Rows whose file is not where it was: what a new file may have moved from.
        away = [r for path, r in rows.items() if path not in on_disk and path not in settling]
        candidates: dict[str, list[dict]] = {}
        for row in sorted(away, key=lambda r: r["id"]):
            candidates.setdefault(row["audio_id"], []).append(row)
        moved: set[int] = set()
        summary = {"new": 0, "changed": 0, "replaced": 0, "moved": 0, "back": 0, "missing": 0,
                   "gone": 0}

        self._read_and_apply(root, now, work, rows, candidates, moved, first, summary)

        with self.db.transaction() as conn:
            for row in dropped:
                conn.execute(
                    "UPDATE library_files SET state = 'gone', state_changed_at = ?, rev = ? "
                    "WHERE id = ?", (dbmod.iso(now), self._next_rev(conn), row["id"]))
                summary["gone"] += 1
            for row in back:
                conn.execute(
                    "UPDATE library_files SET state = 'present', state_changed_at = ?, rev = ? "
                    "WHERE id = ? AND state = 'missing'",
                    (dbmod.iso(now), self._next_rev(conn), row["id"]))
                summary["back"] += 1
            vanished = [r for r in away if r["state"] == "present" and r["id"] not in moved
                        and not (root / r["path"]).exists()]
            mass = len(vanished) > GUARD_SHARE * library_size and len(vanished) > GUARD_MIN
            too_many = bool(vanished) and (
                not root.is_dir() or (mass and not accept_missing))
            if too_many:
                log.warning("library: %d of %d files vanished at once; marking none missing "
                            "until the library is available again", len(vanished), library_size)
            else:
                self._mark_absent(conn, now, vanished, moved, summary)
            self._set_meta(conn, "unavailable", "1" if too_many else "0")
            self._set_meta(conn, "last_reconcile", dbmod.iso(now))
            self._set_meta(conn, "indexed", "1")
        if any(summary.values()):
            log.info("library reconcile: %s", summary)
        return summary

    def _read_and_apply(self, root: Path, now: float, work: list[tuple[str, int, int]],
                        rows: dict[str, dict], candidates: dict[str, list[dict]],
                        moved: set[int], first: bool, summary: dict[str, int]) -> None:
        """Hash and read the new and changed files, BATCH at a time outside any
        lock, and commit each batch's rows as one transaction."""
        self.progress = {"running": True, "done": 0, "total": len(work)}
        try:
            for start in range(0, len(work), BATCH):
                batch = []
                for rel, size, mtime_ns in work[start:start + BATCH]:
                    read = self._read(root, rel)
                    self.progress["done"] += 1
                    if read is not None:
                        batch.append((rel, size, mtime_ns, *read))
                with self.db.transaction() as conn:
                    for rel, size, mtime_ns, aid, tags in batch:
                        was = rows.get(rel)
                        if was is not None and tuple(conn.execute(
                                "SELECT size, mtime_ns FROM library_files WHERE id = ?",
                                (was["id"],)).fetchone()) != (was["size"], was["mtime_ns"]):
                            continue  # a tag write got here during this pass
                        kind = self._apply(conn, rel, size, mtime_ns, aid, tags, now,
                                           candidates, moved,
                                           added=min(mtime_ns / 1e9, now) if first else now)
                        summary[kind] += 1
        finally:
            self.progress = {"running": False, "done": 0, "total": 0}

    def _mark_absent(self, conn: sqlite3.Connection, now: float, vanished: list[dict],
                     moved: set[int], summary: dict[str, int]) -> None:
        """Vanished files become `missing`; files missing for GRACE_SECONDS, `gone`."""
        for row in vanished:
            conn.execute(
                "UPDATE library_files SET state = 'missing', state_changed_at = ?, rev = ? "
                "WHERE id = ? AND state = 'present'",
                (dbmod.iso(now), self._next_rev(conn), row["id"]))
            summary["missing"] += 1
        for row in conn.execute(
                "SELECT id, state_changed_at FROM library_files WHERE state = 'missing'"
        ).fetchall():
            if row[0] in moved or not row[1] or now - _ts(row[1]) < GRACE_SECONDS:
                continue
            conn.execute(
                "UPDATE library_files SET state = 'gone', state_changed_at = ?, rev = ? "
                "WHERE id = ?", (dbmod.iso(now), self._next_rev(conn), row[0]))
            summary["gone"] += 1

    def _read(self, root: Path, rel: str) -> tuple[str, dict] | None:
        """The audio id and tags of a file, outside any lock; None if it vanished."""
        path = root / rel
        try:
            aid = audiohash.audio_id(path)
        except OSError:
            return None
        return aid, read_tags(path)

    def _apply(self, conn: sqlite3.Connection, rel: str, size: int, mtime_ns: int, aid: str,
               tags: dict, now: float, candidates: dict[str, list[dict]], moved: set[int],
               added: float) -> str:
        """Bring one row in line with a file that is new or changed. Returns what it was."""
        current = conn.execute(
            "SELECT * FROM library_files WHERE path = ? AND state IN ('present', 'missing')",
            (rel,)).fetchone()
        if current is not None:
            if current["audio_id"] == aid:
                self._update(conn, current["id"], rel, size, mtime_ns, aid, tags, now,
                             back=current["state"] != "present")
                return "changed"
            # Same path, other audio: the old track is gone and this is a new one.
            conn.execute("UPDATE library_files SET state = 'gone', state_changed_at = ?, rev = ? "
                         "WHERE id = ?", (dbmod.iso(now), self._next_rev(conn), current["id"]))
            self._insert(conn, rel, size, mtime_ns, aid, tags, dbmod.iso(added), "")
            return "replaced"
        # A row whose file is not where it was, with this audio: moved outside GetSetMix.
        for row in candidates.get(aid, []):
            if row["id"] in moved:
                continue
            still = conn.execute("SELECT state, path FROM library_files WHERE id = ?",
                                 (row["id"],)).fetchone()
            if still and still["state"] in LIVE and still["path"] == row["path"]:
                moved.add(row["id"])
                self._update(conn, row["id"], rel, size, mtime_ns, aid, tags, now, back=True)
                return "moved"
        self._insert(conn, rel, size, mtime_ns, aid, tags, dbmod.iso(added), "")
        return "new"

    def _update(self, conn: sqlite3.Connection, fid: int, rel: str, size: int, mtime_ns: int,
                aid: str, tags: dict, now: float, back: bool) -> None:
        was = conn.execute("SELECT size, mtime_ns FROM library_files WHERE id = ?",
                           (fid,)).fetchone()
        rev = self._next_rev(conn)
        fields = {**self._columns(rel, size, mtime_ns, aid, tags), "state": "present",
                  "rev": rev}
        # The bytes changed (a tag edit) when the size or time did; a move or a
        # file coming back as it was keeps its content_rev, so a paired computer
        # does not download it again (link protocol 2, files[].rev).
        if was is None or (was["size"], was["mtime_ns"]) != (size, mtime_ns):
            fields["content_rev"] = rev
        if back:
            fields["state_changed_at"] = dbmod.iso(now)
        sets = ", ".join(f"{k} = ?" for k in fields)
        conn.execute(f"UPDATE library_files SET {sets} WHERE id = ?", (*fields.values(), fid))

    def _insert(self, conn: sqlite3.Connection, rel: str, size: int, mtime_ns: int, aid: str,
                tags: dict, added_at: str, source_url: str) -> int:
        rev = self._next_rev(conn)
        fields = {**self._columns(rel, size, mtime_ns, aid, tags), "source_url": source_url,
                  "added_at": added_at, "state": "present", "state_changed_at": added_at,
                  "rev": rev, "content_rev": rev}
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        cur = conn.execute(f"INSERT INTO library_files ({cols}) VALUES ({marks})",
                           tuple(fields.values()))
        if cur.lastrowid is None:  # never after an INSERT on a rowid table
            raise sqlite3.DatabaseError("the new library row has no id")
        return cur.lastrowid

    @staticmethod
    def _columns(rel: str, size: int, mtime_ns: int, aid: str, tags: dict) -> dict:
        return {
            "path": rel, "audio_id": aid, "size": size, "mtime_ns": mtime_ns,
            "format": os.path.splitext(rel)[1].lower().lstrip("."),
            **{k: tags[k] for k in (*TAG_FIELDS, "year", "has_cover", "multi", "duration",
                                    "bitrate", "sample_rate")},
            "search": _search(rel, tags),
            **_finding(tags),
        }

    # --------------------------------------------------------- the worker
    def add_file(self, path: Path, source_url: str = "") -> int:
        """Index a file the worker just placed, without a walk. Returns its row id."""
        root = self.root()
        rel = Path(path).resolve().relative_to(Path(root).resolve()).as_posix()
        st = Path(path).stat()
        aid, tags = audiohash.audio_id(path), read_tags(Path(path))
        now = self.clock()
        with self.db.transaction() as conn:
            current = conn.execute(
                "SELECT id, audio_id FROM library_files "
                "WHERE path = ? AND state IN ('present', 'missing')", (rel,)).fetchone()
            if current is not None and current["audio_id"] == aid:
                self._update(conn, current["id"], rel, st.st_size, st.st_mtime_ns, aid, tags,
                             now, back=True)
                if source_url:
                    conn.execute("UPDATE library_files SET source_url = ? WHERE id = ?",
                                 (source_url, current["id"]))
                return int(current["id"])
            if current is not None:
                conn.execute("UPDATE library_files SET state = 'gone', state_changed_at = ?, "
                             "rev = ? WHERE id = ?",
                             (dbmod.iso(now), self._next_rev(conn), current["id"]))
            return self._insert(conn, rel, st.st_size, st.st_mtime_ns, aid, tags, dbmod.iso(now),
                                source_url)

    # ------------------------------------------------------------ the trash
    def trash(self, fid: int) -> dict:
        """Move a file to `<root>/.trash/<UTC time>-<id>/<path>` (design 4.4).

        The row becomes `trashed`, keeps its path and takes the next rev. Raises
        LibraryError: 404 unknown id, 410 already in the trash or gone, 409 the
        file is not on disk (missing).
        """
        with self._writing:  # never while a tag write holds a copy of the file
            return self._trash(fid)

    def _trash(self, fid: int) -> dict:
        root = Path(self.root())
        now = self.clock()
        with self.db.transaction() as conn:
            row = conn.execute("SELECT * FROM library_files WHERE id = ?", (fid,)).fetchone()
            if row is None:
                raise LibraryError(404, "no such track")
            if row["state"] in ("trashed", "gone"):
                raise LibraryError(410, "the track is already deleted")
            src = root / row["path"]
            if row["state"] != "present" or not src.is_file():
                raise LibraryError(409, "the file is not on disk")
            stamp = datetime.fromtimestamp(now, UTC).strftime("%Y%m%dT%H%M%SZ")
            trash_rel = f"{TRASH_DIR}/{stamp}-{fid}/{row['path']}"
            rev = self._next_rev(conn)
            conn.execute(
                "UPDATE library_files SET state = 'trashed', state_changed_at = ?, "
                "trash_path = ?, rev = ? WHERE id = ?", (dbmod.iso(now), trash_rel, rev, fid))
            # Moved inside the transaction: if the move fails, the row rolls back.
            dest = root / trash_rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest))
        log.info("library: moved %s to the trash", row["path"])
        return {"id": fid, "state": "trashed", "rev": rev}

    def restore(self, fid: int) -> dict:
        """Move a trashed file back to its path; the row is `present` again.

        Raises LibraryError: 404 unknown id, 409 not in the trash or its path is
        taken (nothing is renamed to make room), 410 purged, or the trashed file
        itself has vanished (the row is then `gone`).
        """
        with self._writing:
            return self._restore(fid)

    def _restore(self, fid: int) -> dict:
        root = Path(self.root())
        now = self.clock()
        rev: int | None = None  # stays None when the trashed file has vanished
        with self.db.transaction() as conn:
            row = conn.execute("SELECT * FROM library_files WHERE id = ?", (fid,)).fetchone()
            if row is None:
                raise LibraryError(404, "no such track")
            if row["state"] == "gone":
                raise LibraryError(410, "the track was purged from the trash")
            if row["state"] != "trashed" or not row["trash_path"]:
                raise LibraryError(409, "the track is not in the trash")
            src = root / row["trash_path"]
            dest = root / row["path"]
            if not src.is_file():
                conn.execute("UPDATE library_files SET state = 'gone', state_changed_at = ?, "
                             "rev = ? WHERE id = ?", (dbmod.iso(now), self._next_rev(conn), fid))
            else:
                taken = conn.execute(
                    "SELECT 1 FROM library_files WHERE path = ? AND state IN ('present', 'missing')",
                    (row["path"],)).fetchone()
                if taken or dest.exists():
                    raise LibraryError(409, "another file has taken this track's place: "
                                            + row["path"])
                rev = self._next_rev(conn)
                conn.execute("UPDATE library_files SET state = 'present', state_changed_at = ?, "
                             "trash_path = NULL, rev = ? WHERE id = ?", (dbmod.iso(now), rev, fid))
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(dest))
        if rev is None:
            raise LibraryError(410, "the file is no longer in the trash")
        self._tidy_trash(root, row["trash_path"])
        log.info("library: restored %s", row["path"])
        return {"id": fid, "state": "present", "rev": rev}

    # ------------------------------------------------------------- in bulk
    def bulk(self, ids: list, action: str) -> dict:
        """Delete or restore many files (design 3.3); `set_genre`, the third
        bulk action, is a batch edit (app/edits.py).

        Each id is handled alone, as its single-file request would be, so one
        failure never hides the rest: the answer is `{"done": [ids], "failed":
        [{"id", "status", "detail"}]}`. Raises LibraryError 400 for a request
        that is not valid as a whole, 413 for more than MAX_SELECTION ids.
        """
        if action not in ("delete", "restore"):
            raise LibraryError(400, f"action must be one of {', '.join(BULK_ACTIONS)}")
        ids = check_ids(ids)
        done, failed = [], []
        for fid in ids:
            try:
                if action == "delete":
                    self.trash(fid)
                else:
                    self.restore(fid)
            except LibraryError as exc:
                failed.append({"id": fid, "status": exc.status, "detail": exc.detail})
            else:
                done.append(fid)
        return {"done": done, "failed": failed}

    def purge(self, everything: bool = False) -> int:
        """Delete trash older than `trash_days` (all of it with `everything`).

        Each purged row becomes `gone` and keeps its trash path, so its
        tombstone still says it was deleted in GetSetMix. `trash_days` 0 keeps
        the trash until it is emptied by hand. Returns how many were purged.
        """
        days = self.trash_days()
        if not everything and days <= 0:
            return 0
        root = Path(self.root())
        now = self.clock()
        with self.db.transaction() as conn:
            rows = [dict(r) for r in conn.execute(
                "SELECT id, path, trash_path, state_changed_at FROM library_files "
                "WHERE state = 'trashed' ORDER BY id")]
        purged = 0
        for row in rows:
            if not everything and (not row["state_changed_at"]
                                   or now - _ts(row["state_changed_at"]) < days * DAY):
                continue
            folder = _trash_folder(root, row["trash_path"])
            try:
                if folder is not None and folder.exists():
                    shutil.rmtree(folder)
            except OSError:
                log.warning("library: could not purge %s from the trash", row["path"],
                            exc_info=True)
                continue
            with self.db.transaction() as conn:
                conn.execute("UPDATE library_files SET state = 'gone', state_changed_at = ?, "
                             "rev = ? WHERE id = ? AND state = 'trashed'",
                             (dbmod.iso(now), self._next_rev(conn), row["id"]))
            thumbs.drop(row["id"])  # its cover can no longer be asked for
            purged += 1
        if purged:
            log.info("library: purged %d file(s) from the trash", purged)
        return purged

    def purge_due(self) -> int:
        """The daily purge: runs when the last one is a day old or more."""
        with self.db.transaction() as conn:
            last = self._meta(conn, "last_purge")
        now = self.clock()
        if last is not None and now - _ts(last) < DAY:
            return 0
        purged = self.purge()
        with self.db.transaction() as conn:
            self._set_meta(conn, "last_purge", dbmod.iso(now))
        return purged

    @staticmethod
    def _tidy_trash(root: Path, trash_rel: str) -> None:
        """Remove the empty folders a restore leaves in the trash."""
        folder = _trash_folder(root, trash_rel)
        if folder is None:
            return
        for path in sorted((p for p in folder.rglob("*") if p.is_dir()), reverse=True):
            with contextlib.suppress(OSError):
                path.rmdir()
        with contextlib.suppress(OSError):
            folder.rmdir()

    # ------------------------------------------------------------- reads
    def status(self) -> dict:
        with self.db.transaction() as conn:
            counts = {r[0]: r[1] for r in conn.execute(
                "SELECT state, COUNT(*) FROM library_files GROUP BY state")}
            meta = {r[0]: r[1] for r in conn.execute("SELECT key, value FROM library_meta")}
        return {
            "rev": int(meta.get("rev") or 0),
            "counts": counts,
            "last_reconcile": meta.get("last_reconcile"),
            "unavailable": meta.get("unavailable") == "1",
            "indexed": meta.get("indexed") == "1",
            "indexing": dict(self.progress),
        }

    def rev(self) -> int:
        """The change number alone: cheap enough to ask on every poll."""
        with self.db.transaction() as conn:
            return int(self._meta(conn, "rev") or 0)

    def indexed(self) -> bool:
        with self.db.transaction() as conn:
            return self._meta(conn, "indexed") is not None

    # ------------------------------------------------- the downloads view
    def locate(self, wanted: list[tuple[str, str]]) -> list[dict | None]:
        """Where each finished download is now (issue #71): for every (audio
        id, absolute file path) the row that speaks for it, or None.

        By audio id first, which follows a move or a tag edit; by path when
        the download has no audio id (one from before #71) or no row has it.
        Of several rows, the one in WHEREABOUTS order wins: present, then
        trashed (the latest), then missing, then gone.
        """
        root = os.path.abspath(self.root())
        rels = {path: self._relative(root, path) for _, path in wanted if path}
        with self.db.transaction() as conn:
            by_id = self._best(conn, "audio_id", {aid for aid, _ in wanted if aid})
            by_path = self._best(conn, "path", {r for r in rels.values() if r})
        out: list[dict | None] = []
        for aid, path in wanted:
            row = by_id.get(aid) if aid else None
            out.append(row or by_path.get(rels.get(path) or ""))
        return out

    @staticmethod
    def _relative(root: str, path: str) -> str:
        """A file's path in the index, without touching the disk; "" if outside the root."""
        try:
            rel = os.path.relpath(os.path.abspath(path), root)
        except ValueError:  # another drive on Windows
            return ""
        rel = Path(rel).as_posix()
        return "" if rel == "." or rel.startswith("../") or rel == ".." else rel

    @staticmethod
    def _best(conn: sqlite3.Connection, column: str, keys: set[str]) -> dict[str, dict]:
        best: dict[str, dict] = {}
        keys_list = sorted(keys)
        for start in range(0, len(keys_list), 500):
            chunk = keys_list[start:start + 500]
            marks = ", ".join("?" for _ in chunk)
            for r in conn.execute(f"SELECT id, state, {column} AS k FROM library_files "
                                  f"WHERE {column} IN ({marks})", chunk):
                row = {"id": r["id"], "state": r["state"]}
                was = best.get(r["k"])
                rank = (WHEREABOUTS.get(r["state"], 9), -r["id"])
                if was is None or rank < (WHEREABOUTS.get(was["state"], 9), -was["id"]):
                    best[r["k"]] = row
        return best

    def same_song(self, meta: dict) -> dict | None:
        """The present Library file that is the song a staged download
        describes (its title, artist and url), or None (issue #71).

        The source URL wins: the worker records it on the row, and the tagger
        writes it into the comment as "Source: <url>". Otherwise title and
        artist match as token sets (app/matching.py). SQL narrows the index to
        the rows that hold the URL or share a word with the title (and the
        artist, when there is one); the rules decide among those.
        """
        cand = {"name": meta.get("title") or "", "artist": meta.get("artist") or "",
                "url": matching.norm_url(meta.get("url") or "")}
        title, artist = matching.tokens(cand["name"]), matching.tokens(cand["artist"])
        if not cand["url"] and not title:
            return None
        rows = self._song_candidates(cand["url"], title, artist)
        if cand["url"]:
            for row in rows:
                if cand["url"] in self._urls(row):
                    return row
        for row in rows:
            if matching.same_song({**cand, "url": ""},
                                  {"name": row["title"], "artist": row["artist"], "url": ""}):
                return row
        return None

    @staticmethod
    def _urls(row: dict) -> set[str]:
        found = {matching.norm_url(row["source_url"]),
                 matching.norm_url(matching.comment_source(row["comment"]))}
        return found - {""}

    def _song_candidates(self, url: str, title: frozenset[str],
                         artist: frozenset[str]) -> list[dict]:
        """Present rows that may be the song: a superset of the matches.

        Every match holds the URL, or shares a title word (one token set
        contains the other) and, when the download names an artist, an artist
        word. Tokens are lowercase ASCII words, so each is a substring of the
        folded `search` text and needs no LIKE escaping.
        """
        either, params = [], []
        if url:
            either.append("instr(lower(source_url), ?) > 0 OR instr(lower(comment), ?) > 0")
            params += [url, url]
        if title:
            words = [" OR ".join("search LIKE ?" for _ in title)]
            params += [f"%{t}%" for t in sorted(title)]
            if artist:
                words.append(" OR ".join("search LIKE ?" for _ in artist))
                params += [f"%{t}%" for t in sorted(artist)]
            either.append(" AND ".join(f"({w})" for w in words))
        where = " OR ".join(f"({e})" for e in either)
        with self.db.transaction() as conn:
            return [dict(r) for r in conn.execute(
                "SELECT id, path, title, artist, source_url, comment FROM library_files "
                f"WHERE state = 'present' AND ({where}) ORDER BY id", params)]

    # -------------------------------------------------------------- link
    def link_listing(self, refresh: bool = False) -> dict | None:
        """What paired computers read, as link protocol 2 (design 3.5).

        None until the first index is complete: the link then answers as
        protocol 1, from a disk walk. With `refresh`, a pass is started when the
        last one is older than LINK_MAX_AGE, and waited for (up to LINK_WAIT)
        only once the library is indexed, so a computer never waits for a first
        index.

        Each audio id is listed once, from its oldest row (decision 5). A
        file's `rev` is the last change of its bytes, not of its row, so a move
        outside GetSetMix is not downloaded again. `removed` holds one entry per
        tombstoned audio id that no listed file has.
        """
        if refresh:
            with self.db.transaction() as conn:
                last = self._meta(conn, "last_reconcile")
                indexed = self._meta(conn, "indexed") is not None
            if last is None or self.clock() - _ts(last) > LINK_MAX_AGE:
                self.trigger()
            if indexed:
                self.wait(LINK_WAIT)
        with self.db.transaction() as conn:
            if self._meta(conn, "indexed") is None:
                return None
            rev = int(self._meta(conn, "rev") or 0)
            rows = conn.execute(
                "SELECT path, size, mtime_ns, audio_id, content_rev FROM library_files "
                "WHERE state = 'present' ORDER BY id").fetchall()
            tombstones = conn.execute(
                "SELECT path, audio_id, state, state_changed_at, trash_path FROM library_files "
                "WHERE state IN ('trashed', 'gone') ORDER BY rev, id").fetchall()
        files: dict[str, dict] = {}
        for r in rows:
            if r["audio_id"] in files or r["size"] <= 0 or not served(r["path"]):
                continue
            files[r["audio_id"]] = _link_file(r)
        removed: dict[str, dict] = {}
        for r in tombstones:
            if r["audio_id"] in files or not served(r["path"]):
                continue
            removed.pop(r["audio_id"], None)  # the latest tombstone of an id counts
            deleted = r["state"] == "trashed" or r["trash_path"]
            removed[r["audio_id"]] = {"id": r["audio_id"], "path": r["path"],
                                      "at": r["state_changed_at"],
                                      "reason": "deleted" if deleted else "missing"}
        return {"protocol": 2, "rev": rev,
                "files": sorted(files.values(), key=lambda f: f["path"]),
                "removed": list(removed.values())}

    def link_entry(self, aid: str) -> dict | None:
        """The link listing's entry for an audio id (its oldest present file), or None."""
        with self.db.transaction() as conn:
            r = conn.execute(
                "SELECT path, size, mtime_ns, audio_id, content_rev FROM library_files "
                "WHERE state = 'present' AND audio_id = ? ORDER BY id LIMIT 1", (aid,)).fetchone()
        return _link_file(r) if r is not None and served(r["path"]) else None

    def receive(self, src: Path, target: Path) -> dict:
        """Place a track a paired computer downloaded itself (decision 12) at
        `target`, index it, and return its link entry. When the library has its
        audio already, nothing is placed and that file's entry is returned.
        Raises FileExistsError when `target` is taken: never over another file."""
        aid = audiohash.audio_id(src)
        held = self.link_entry(aid)
        if held is not None:
            return held
        target.parent.mkdir(parents=True, exist_ok=True)
        with atomic.replacing(target) as part:
            shutil.move(str(src), part)
            # shortcut: a file landing at target this instant is replaced; the
            # worker names its files unique_path, so only a hand copy could race.
            if target.exists():
                raise FileExistsError(target)
        self.add_file(target)
        return self.link_entry(aid) or {}

    def file(self, fid: int) -> dict | None:
        """One row, all fields."""
        with self.db.transaction() as conn:
            row = conn.execute("SELECT * FROM library_files WHERE id = ?", (fid,)).fetchone()
        return dict(row) if row else None

    def item(self, fid: int) -> dict | None:
        """One file as `GET /api/library/{id}` shows it: the list item plus
        comment, bitrate, sample rate and source URL."""
        with self.db.transaction() as conn:
            row = conn.execute("SELECT * FROM library_files WHERE id = ?", (fid,)).fetchone()
            if row is None:
                return None
            row = dict(row)
            same = self._same_audio(conn, [row])
        return {**self._item(row, same), "comment": row["comment"], "bitrate": row["bitrate"],
                "sample_rate": row["sample_rate"], "source_url": row["source_url"]}

    # ------------------------------------------------------------ writes
    def write_tags(self, file_id: int, changes: dict, expect: dict | None = None,
                   cover=tagger.KEEP, expect_cover=tagger.KEEP) -> WriteResult:
        """Write any of the six tag fields, and the cover, into one file, in
        one atomic write that takes one `rev` (docs/design/library.md, 4.3).

        With `expect`, the named fields are read from the file itself first; if
        one differs, nothing is written and the result's `differs` holds the
        file's values of the fields that differ. `cover` is an image (bytes and
        a mime type, which is replaced by what the bytes are), None to remove
        it, or KEEP; `expect_cover` is the `cover_digest` the file's cover must
        have, None for no cover, or KEEP not to look. The result holds the
        cover the file had when the cover was written.

        Raises LibraryError: 400 a field or value that is not valid, 413 an
        image over 10 MB, 404 unknown id, 409 read-only format or fallback id,
        410 trashed, gone or not on disk, 423 another program holds the file.
        """
        changes = check_fields(changes)
        expect = check_fields(expect, "expect") if expect is not None else {}
        if cover is not tagger.KEEP and cover is not None:
            cover = check_image(cover[0])
        with self._writing:
            row, path = self._writable(file_id)
            differs = {}
            if expect:
                now_in_file = read_tags(path)
                differs = {f: now_in_file[f] for f, v in expect.items() if now_in_file[f] != v}
            if expect_cover is not tagger.KEEP:
                held = cover_digest(tagger.read_cover(path))
                if held != expect_cover:
                    differs["cover"] = held
            if differs:
                return WriteResult(differs=differs)
            previous = None if cover is tagger.KEEP else tagger.read_cover(path)
            if changes or cover is not tagger.KEEP:
                what = [*changes, *(() if cover is tagger.KEEP else ("cover",))]
                self._edit(row, path, changes, ", ".join(what), cover=cover)
        return WriteResult(item=self.item(file_id), previous_cover=previous)

    def write_cover(self, file_id: int, image: tuple[bytes, str] | None) -> WriteResult:
        """Replace the embedded cover of one file with `image` (JPEG, PNG or WebP
        bytes and a mime type, which is checked against the bytes and replaced
        by what they are), or remove it with None (design 4.3).

        The cover goes through the same atomic write as the tags and takes one
        `rev`; the audio id does not change. The result holds the image the
        file had before, or None, so a caller that keeps a journal can put it
        back. Raises LibraryError like write_tags, and 400 or 413 for an image
        that is not valid.
        """
        return self.write_tags(file_id, {}, cover=image)

    def _writable(self, file_id: int) -> tuple[dict, Path]:
        """The row and path of a file a write may change; LibraryError if not."""
        row = self.file(file_id)
        if row is None:
            raise LibraryError(404, "no such track")
        if row["state"] != "present":
            raise LibraryError(410, "the file is in the trash" if row["state"] == "trashed"
                               else "the file is no longer in the library")
        if not self.editable(row["format"], row["audio_id"]):
            raise LibraryError(409, "a damaged file cannot be edited"
                               if audiohash.is_fallback(row["audio_id"]) else
                               f"{row['format'] or 'this format'} is read-only in this version")
        path = self.root() / row["path"]
        if not path.is_file():
            raise LibraryError(410, "the file is not on disk")
        return row, path

    def _edit(self, row: dict, path: Path, changes: dict, what: str, cover=tagger.KEEP) -> None:
        """One atomic write, then the row: new tags, size and time, one `rev`."""
        # Marked read-only by its owner (the read-only attribute on Windows): left
        # alone. A file owned by someone else, in a folder this app may write, is
        # still edited, as before.
        if not path.stat().st_mode & stat.S_IWUSR:
            raise LibraryError(409, "the file is marked read-only on disk")
        try:
            tagger.edit_file(path, changes, cover=cover)
        except PermissionError as exc:
            raise LibraryError(423, "the file is in use by another program: close it "
                                    "there (or unload it from the deck) and try "
                                    "again") from exc
        st = path.stat()
        tags = read_tags(path)
        with self.db.transaction() as conn:
            rev = self._next_rev(conn)
            fields = {**self._columns(row["path"], st.st_size, st.st_mtime_ns,
                                      row["audio_id"], tags),
                      "rev": rev, "content_rev": rev}
            sets = ", ".join(f"{k} = ?" for k in fields)
            conn.execute(f"UPDATE library_files SET {sets} WHERE id = ?",
                         (*fields.values(), row["id"]))
        log.info("library: edited %s (%s)", row["path"], what)

    # ------------------------------------------------------- media (reads)
    def media(self, fid: int) -> tuple[dict, Path]:
        """The row and the file behind it, for the audio and the cover.

        A present row is served from its path, a trashed one from the trash. The
        file is always inside the library root, whatever the row says (a path
        with `..`, an absolute one, a link that leaves the root): anything else
        is a 404. Raises LibraryError: 404 unknown id or a path that is not the
        library's; 410 a purged (`gone`) track, a `missing` one, or a file that
        is not on disk.
        """
        row = self.file(fid)
        if row is None:
            raise LibraryError(404, "no such track")
        state = row["state"]
        if state == "gone":
            raise LibraryError(410, "the track was removed from the library")
        if state == "missing":
            raise LibraryError(410, "the file is not on disk")
        rel = (row["path"] if state == "present" else row["trash_path"]) or ""
        parts = rel.split("/")
        root = Path(self.root()).resolve()
        if (not rel or "\\" in rel or rel.startswith("/") or ".." in parts
                or (state == "present" and not served(rel))
                or (state == "trashed" and _trash_folder(root, rel) is None)):
            raise LibraryError(404, "no such file")
        path = (root / rel).resolve()
        if root not in path.parents:
            raise LibraryError(404, "no such file")
        if not path.is_file():
            raise LibraryError(410, "the file is not on disk")
        return row, path

    def facets(self, state: str = "present") -> dict:
        """The genres and the folders of a state with their counts, for the
        filters. A folder counts the files directly in it, as the `folder` filter
        matches them; files in the library root belong to no folder."""
        if state not in STATES:
            raise ValueError(f"state must be one of {', '.join(STATES)}")
        with self.db.transaction() as conn:
            genres = [{"name": r[0], "count": r[1]} for r in conn.execute(
                "SELECT genre, COUNT(*) AS n FROM library_files WHERE state = ? AND genre <> '' "
                "GROUP BY genre ORDER BY n DESC, genre COLLATE NOCASE", (state,))]
            counts: dict[str, int] = {}
            for (path,) in conn.execute("SELECT path FROM library_files WHERE state = ?",
                                        (state,)):
                if "/" in path:
                    folder = path.rsplit("/", 1)[0]
                    counts[folder] = counts.get(folder, 0) + 1
            rev = int(self._meta(conn, "rev") or 0)
            # artists as written, counted once per track; the commonest spelling names them
            names: dict[str, dict[str, int]] = {}
            for r in conn.execute("SELECT artist, title FROM library_files WHERE state = ?",
                                  (state,)):
                for a in rules.artists_of(r["artist"], r["title"]):
                    spellings = names.setdefault(matching.fold(a), {})
                    spellings[a] = spellings.get(a, 0) + 1
            problems = {p: conn.execute(
                f"SELECT COUNT(*) FROM library_files WHERE {' AND '.join(w)}", ps).fetchone()[0]
                for p in rules.PROBLEMS for w, ps in [self._where(None, None, None, state, None, p)]}
        folders = [{"path": p, "count": n} for p, n in
                   sorted(counts.items(), key=lambda kv: kv[0].casefold())]
        # the commonest spelling names an artist; on a tie, one in mixed case ("Kito")
        def spelled(s: dict[str, int]) -> str:
            return max(s, key=lambda k: (s[k], k not in (k.lower(), k.upper()), k))
        artists = sorted(({"name": spelled(s), "count": sum(s.values())}
                          for s in names.values()), key=lambda a: (-a["count"], a["name"].casefold()))
        return {"rev": rev, "genres": genres, "folders": folders, "artists": artists,
                "problems": [{"id": p, "count": n} for p, n in problems.items()]}

    def held(self, ids: list[int] | None = None, **view) -> dict:
        """What the present tracks of a selection hold now, per editable field
        (batch-editing design 4.10, the *Now:* hint): the commonest values
        with their counts, how many are empty, how many values differ. The
        tracks are the ids given, or those a filter of the list matches."""
        if ids is not None:
            ids = check_ids(ids)
        found: list[dict] = []
        with self.db.transaction() as conn:
            if ids is None:
                where, params = self._where(view.get("q"), view.get("genre"), view.get("folder"),
                                            "present", view.get("artist"), view.get("problem"))
                found = [dict(r) for r in conn.execute(
                    f"SELECT {', '.join(tagger.EDIT_FIELDS)} FROM library_files "
                    f"WHERE {' AND '.join(where)}", params)]
            else:
                for start in range(0, len(ids), 500):
                    chunk = ids[start:start + 500]
                    found += [dict(r) for r in conn.execute(
                        f"SELECT {', '.join(tagger.EDIT_FIELDS)} FROM library_files "
                        f"WHERE state = 'present' AND id IN ({', '.join('?' for _ in chunk)})",
                        chunk)]
        fields = {}
        for f in tagger.EDIT_FIELDS:
            counts: dict = {}
            for r in found:
                if r[f] not in (None, ""):
                    counts[r[f]] = counts.get(r[f], 0) + 1
            top = sorted(counts.items(), key=lambda kv: (-kv[1], str(kv[0]).casefold()))
            fields[f] = {"values": [{"value": v, "count": n} for v, n in top[:HELD_SHOWN]],
                         "empty": len(found) - sum(counts.values()), "distinct": len(counts)}
        return {"tracks": len(found), "fields": fields}

    @staticmethod
    def _where(q: str | None, genre: str | None, folder: str | None, state: str,
               artist: str | None = None, problem: str | None = None) -> tuple[list[str], list]:
        if state not in STATES:
            raise ValueError(f"state must be one of {', '.join(STATES)}")
        where, params = ["state = ?"], [state]
        if artist:   # one of the track's artists, main, collaborator or featured
            where.append("instr(artists, ?) > 0")
            params.append(ARTIST_MARK + matching.fold(artist.strip()) + ARTIST_MARK)
        if problem == "same_audio":
            where.append("audio_id IN (SELECT audio_id FROM library_files WHERE state = 'present' "
                         "GROUP BY audio_id HAVING COUNT(*) > 1)")
        elif problem:
            if problem not in rules.PROBLEMS:
                raise ValueError(f"problem must be one of {', '.join(rules.PROBLEMS)}")
            where.append("instr(problems, ?) > 0")
            params.append(f",{problem},")
        for word in matching.fold(q or "").split():
            escaped = word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            where.append("search LIKE ? ESCAPE '\\'")
            params.append(f"%{escaped}%")
        if genre:
            where.append("genre = ?")
            params.append(genre)
        if folder:
            prefix = folder.strip("/") + "/"
            where.append("substr(path, 1, ?) = ? AND instr(substr(path, ?), '/') = 0")
            params += [len(prefix), prefix, len(prefix) + 1]
        return where, params

    @staticmethod
    def editable(fmt: str, aid: str) -> bool:
        return fmt in tagger.EDITABLE_FORMATS and not audiohash.is_fallback(aid)

    def select(self, q: str | None = None, genre: str | None = None, folder: str | None = None,
               state: str = "present", artist: str | None = None,
               problem: str | None = None) -> list[dict]:
        """Every id matching a filter, with its editable flag, without paging."""
        where, params = self._where(q, genre, folder, state, artist, problem)
        with self.db.transaction() as conn:
            rows = conn.execute(
                f"SELECT id, format, audio_id FROM library_files WHERE {' AND '.join(where)} "
                "ORDER BY id", params).fetchall()
        return [{"id": r["id"], "editable": self.editable(r["format"], r["audio_id"])}
                for r in rows]

    def list(self, q: str | None = None, genre: str | None = None, folder: str | None = None,
             state: str = "present", sort: str = "added", order: str | None = None,
             limit: int = 200, cursor: str | None = None, artist: str | None = None,
             problem: str | None = None) -> dict:
        """One page of the list (design 3.3). Raises ValueError for a bad argument."""
        if sort not in SORTS:
            raise ValueError(f"sort must be one of {', '.join(SORTS)}")
        order = order or ("desc" if sort == "added" else "asc")
        if order not in ("asc", "desc"):
            raise ValueError("order must be asc or desc")
        if not 1 <= limit <= 500:
            raise ValueError("limit must be between 1 and 500")
        where, params = self._where(q, genre, folder, state, artist, problem)
        expr = SORTS[sort]
        page_where, page_params = list(where), list(params)
        if cursor:
            try:
                key = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
                value, last_id = key["k"]
                if key.get("s") != f"{sort}:{order}":
                    raise ValueError
            except Exception:
                raise ValueError("cursor does not belong to this list") from None
            op = "<" if order == "desc" else ">"
            page_where.append(f"({expr} {op} ? OR ({expr} = ? AND id {op} ?))")
            page_params += [value, value, last_id]
        direction = order.upper()
        with self.db.transaction() as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM library_files WHERE {' AND '.join(where)}",
                                 params).fetchone()[0]
            rows = [dict(r) for r in conn.execute(
                f"SELECT * FROM library_files WHERE {' AND '.join(page_where)} "
                f"ORDER BY {expr} {direction}, id {direction} LIMIT ?",
                (*page_params, limit + 1))]
            more = len(rows) > limit
            rows = rows[:limit]
            same = self._same_audio(conn, rows)
            rev = int(self._meta(conn, "rev") or 0)
        nxt = None
        if more:
            last = rows[-1]
            raw = json.dumps({"k": [last[SORT_COLUMNS[sort]], last["id"]], "s": f"{sort}:{order}"},
                             separators=(",", ":"), ensure_ascii=False)
            nxt = base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")
        return {"rev": rev, "total": total, "next": nxt, "order": order,
                "items": [self._item(r, same) for r in rows]}

    @staticmethod
    def _same_audio(conn: sqlite3.Connection, rows: list[dict]) -> dict[str, list[int]]:
        ids = sorted({r["audio_id"] for r in rows})
        out: dict[str, list[int]] = {}
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            marks = ", ".join("?" for _ in chunk)
            for r in conn.execute(
                    f"SELECT id, audio_id FROM library_files WHERE state = 'present' "
                    f"AND audio_id IN ({marks}) ORDER BY id", chunk):
                out.setdefault(r["audio_id"], []).append(r["id"])
        return out

    def _item(self, row: dict, same: dict[str, list[int]]) -> dict:
        return {
            "id": row["id"], "audio_id": row["audio_id"], "path": row["path"],
            "format": row["format"], "title": row["title"], "artist": row["artist"],
            "album": row["album"], "genre": row["genre"], "year": row["year"],
            "duration": row["duration"], "has_cover": bool(row["has_cover"]),
            "size": row["size"], "added_at": row["added_at"],
            "content_rev": row["content_rev"],
            "editable": self.editable(row["format"], row["audio_id"]),
            # the reasons, so the UI never re-derives them from the id or the text
            "damaged": audiohash.is_fallback(row["audio_id"]),
            "source": matching.comment_source(row["comment"]),
            "multi": [f for f in row["multi"].split(",") if f],
            "same_audio": [i for i in same.get(row["audio_id"], []) if i != row["id"]],
        }


# ------------------------------------------------------------ the app's one
_current: Library | None = None
_current_lock = threading.Lock()
_periodic: asyncio.Task | None = None


def current() -> Library:
    """The Library over the app's database (rebuilt if the database is)."""
    global _current
    with _current_lock:
        if _current is None or _current.db is not dbmod.db:
            _current = Library(dbmod.db)
        return _current


async def _every_interval() -> None:
    while True:
        current().trigger()
        try:
            await asyncio.to_thread(current().purge_due)
        except Exception:
            log.exception("library: the daily purge of the trash failed")
        await asyncio.sleep(INTERVAL_SECONDS)


def start() -> None:
    """At app start: a pass now (the first index, in the background), then every 5
    minutes; the trash is purged of what is older than `trash_days` once a day."""
    global _periodic
    _periodic = asyncio.get_running_loop().create_task(_every_interval())


def stop() -> None:
    if _periodic is not None:
        _periodic.cancel()
