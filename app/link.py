"""Direct delivery to the computer that runs Rekordbox.

The companion there downloads finished tracks from here. The one thing it
may send is a track GetSetMix downloaded on that computer, stored at the same
path and never over another file (decision 12); nothing else it does can
change the server's library, which stays the full copy (and the backup).
Each paired computer has its own token, one per line in
DATA_DIR/link-tokens; the setup's server script appends them, and the file
is read on every request, so pairing a computer needs no restart.
"""
from __future__ import annotations

import os
import secrets
from pathlib import Path

from .auth import bearer_token
from .config import DATA_DIR, LINK_TOKEN

# What Rekordbox can import. Ogg and Opus are left out of the library: not
# indexed, never offered (library design, decision 16).
AUDIO_EXTS = {".mp3", ".flac", ".m4a", ".aac", ".aif", ".aiff", ".wav"}
TOKENS_FILE = DATA_DIR / "link-tokens"
UPLOAD_MAX = 2 * 1024**3  # bytes; far above any track, below a full disk


def tokens() -> list[str]:
    """GSM_LINK_TOKEN, if set, and every token in TOKENS_FILE, read now."""
    found = [LINK_TOKEN] if LINK_TOKEN else []
    try:
        lines = TOKENS_FILE.read_text("utf-8").splitlines()
    except OSError:
        lines = []
    # "token  optional label" -> token
    found += [ln.split()[0] for ln in lines if ln.strip() and not ln.startswith("#")]
    return found


def authorized(header: str) -> bool:
    supplied = bearer_token(header)
    if not supplied:
        return False
    # compare against every token, without stopping early
    return any([secrets.compare_digest(supplied, t) for t in tokens()])


def _skip(name: str) -> bool:
    return name.startswith((".", "~")) or name.endswith((".part", ".tmp"))


def served(rel: str) -> bool:
    """Whether the link serves a library-relative, "/"-separated path."""
    parts = rel.split("/")
    return (not any(_skip(part) for part in parts)
            and os.path.splitext(parts[-1])[1].lower() in AUDIO_EXTS)


def list_files(root: Path) -> list[dict]:
    """Every finished audio file under root, as library-relative paths."""
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not _skip(d))
        for name in sorted(filenames):
            if _skip(name) or Path(name).suffix.lower() not in AUDIO_EXTS:
                continue
            path = Path(dirpath) / name
            try:
                st = path.stat()
            except OSError:
                continue
            if st.st_size == 0:
                continue
            out.append({
                "path": path.relative_to(root).as_posix(),
                "size": st.st_size,
                "mtime": int(st.st_mtime),
            })
    return out


def resolve(root: Path, rel: str) -> Path | None:
    """The file `rel` names inside root, or None if it escapes root or isn't served."""
    path = target(root, rel)
    return path if path is not None and path.is_file() else None


def target(root: Path, rel: str) -> Path | None:
    """Where `rel` lives inside root, existing or not; None if it escapes root
    or would not be served."""
    if not rel or "\\" in rel or rel.startswith("/"):
        return None
    root = root.resolve()
    path = (root / rel).resolve()
    if root not in path.parents:
        return None
    if any(_skip(part) for part in path.relative_to(root).parts):
        return None
    if path.suffix.lower() not in AUDIO_EXTS:
        return None
    return path
