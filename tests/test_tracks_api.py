"""The Downloads routes of app/main.py: pasting a link, editing a staged track
and its cover, retrying, settings, the cover search and the folder picker.
yt-dlp and the network are replaced at their seams (`metadata`, `outbound`)."""
import io
import json
import time

import pytest
from conftest import fresh_modules
from fastapi.testclient import TestClient

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'


def _client(tmp_path, monkeypatch, token=""):
    fresh_modules(tmp_path, monkeypatch, "app.link", "app.worker", "app.main", token=token)
    import app.main
    return TestClient(app.main.app)


@pytest.fixture()
def api(tmp_path, monkeypatch):
    with _client(tmp_path, monkeypatch) as c:
        yield c


@pytest.fixture()
def m():
    import app.main
    return app.main


def _wait_for(api, done, timeout=10.0):
    """Poll the track list until `done(tracks)`; the resolve runs in the background."""
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        tracks = api.get("/api/tracks").json()["tracks"]
        if done(tracks):
            return tracks
        time.sleep(0.02)
    raise AssertionError(f"not done in {timeout}s: {tracks}")


# ------------------------------------------------------------ pasting a link
def test_a_pasted_playlist_becomes_one_staged_track_per_video(api, m, monkeypatch):
    def probe(url):
        return {"kind": "playlist", "title": "Set", "entries": [
            {"url": "https://v/1", "title": "Nova - One", "uploader": "", "duration": 60.0,
             "thumbnail": "", "id": "1", "extractor": "Youtube"},
            {"url": "", "title": "deleted", "uploader": "", "duration": 0.0,
             "thumbnail": "", "id": "", "extractor": ""},
            {"url": "https://v/2", "title": "Two", "uploader": "Kito", "duration": 61.0,
             "thumbnail": "", "id": "2", "extractor": "Youtube"},
        ]}

    def fetch_single(url):
        n = url.rsplit("/", 1)[-1]
        return {"title": f"Song {n}", "artist": "Nova", "album": "", "genre": "House",
                "duration": 60.0, "thumbnail": "", "video_id": n, "source": "Youtube",
                "url": url}

    monkeypatch.setattr(m.metadata, "probe", probe)
    monkeypatch.setattr(m.metadata, "fetch_single", fetch_single)

    r = api.post("/api/tracks", json={"url": "https://youtube.com/playlist?list=x"})
    assert r.status_code == 201
    tracks = _wait_for(api, lambda ts: len(ts) == 2 and all(t["status"] == "staged" for t in ts))
    assert sorted((t["url"], t["title"], t["genre"]) for t in tracks) == [
        ("https://v/1", "Song 1", "House"), ("https://v/2", "Song 2", "House")]
    assert api.get("/api/history").json()["history"][0]["url"] == \
        "https://youtube.com/playlist?list=x"


def test_a_link_that_cannot_be_resolved_is_marked_fetch_error(api, m, monkeypatch):
    def probe(url):
        raise RuntimeError("ERROR: Unsupported URL: https://nothing.example/")

    monkeypatch.setattr(m.metadata, "probe", probe)
    tid = api.post("/api/tracks", json={"url": "https://nothing.example/"}).json()["ids"][0]
    [track] = _wait_for(api, lambda ts: ts and ts[0]["status"] != "fetching")
    assert track["id"] == tid and track["status"] == "fetch_error"
    assert "Unsupported URL" in track["error"]


def test_only_http_links_are_taken(api):
    assert api.post("/api/tracks", json={"url": "file:///etc/passwd"}).status_code == 400


# ---------------------------------------------------- editing a staged track
def test_every_track_route_answers_404_for_an_unknown_track(api):
    assert api.patch("/api/tracks/nope", json={"title": "x"}).status_code == 404
    assert api.post("/api/tracks/nope/cover",
                    files={"file": ("c.png", PNG, "image/png")}).status_code == 404
    assert api.get("/api/tracks/nope/cover").status_code == 404
    assert api.post("/api/tracks/nope/retry").status_code == 404
    assert api.delete("/api/tracks/nope").status_code == 204  # deleting is idempotent


def test_a_track_is_locked_while_it_downloads(api, m):
    tid = m.db.create_track("https://v/1", status="downloading", title="T", artist="A")
    assert api.patch(f"/api/tracks/{tid}", json={"title": "x"}).status_code == 409
    assert api.post(f"/api/tracks/{tid}/cover",
                    files={"file": ("c.png", PNG, "image/png")}).status_code == 409
    assert api.delete(f"/api/tracks/{tid}").status_code == 409
    assert m.db.get_track(tid)["title"] == "T"


def test_naming_a_failed_fetch_by_hand_stages_it(api, m):
    tid = m.db.create_track("https://v/1", status="fetch_error", error="Unsupported URL")
    body = api.patch(f"/api/tracks/{tid}", json={"title": "Night Drive", "artist": "Nova"}).json()
    assert (body["status"], body["error"], body["title"]) == ("staged", "", "Night Drive")


def test_only_failed_tracks_can_be_retried(api, m):
    tid = m.db.create_track("https://v/1", status="staged", title="T", artist="A")
    assert api.post(f"/api/tracks/{tid}/retry").status_code == 409


# ------------------------------------------------------- a staged track's cover
def test_a_staged_cover_that_is_not_an_image_is_refused(api, m):
    tid = m.db.create_track("https://v/1", status="staged", title="T", artist="A")
    for name, data, claimed in (("c.svg", SVG, "image/svg+xml"), ("c.png", b"hello", "image/png")):
        r = api.post(f"/api/tracks/{tid}/cover", files={"file": (name, data, claimed)})
        assert r.status_code == 400, name
    assert m.db.get_track(tid)["cover_path"] == ""


def test_a_staged_cover_over_10_mb_is_refused(api, m):
    tid = m.db.create_track("https://v/1", status="staged", title="T", artist="A")
    big = io.BytesIO(PNG + b"\x00" * (10 * 1024 * 1024))
    r = api.post(f"/api/tracks/{tid}/cover", files={"file": ("c.png", big, "image/png")})
    assert r.status_code == 413


def test_a_staged_cover_is_served_as_the_type_its_bytes_say(api, m):
    tid = m.db.create_track("https://v/1", status="staged", title="T", artist="A")
    r = api.post(f"/api/tracks/{tid}/cover", files={"file": ("c.jpg", PNG, "image/jpeg")})
    assert r.status_code == 200 and r.json()["cover_path"]
    got = api.get(f"/api/tracks/{tid}/cover")
    assert got.status_code == 200 and got.content == PNG
    assert got.headers["content-type"] == "image/png"  # not the jpeg the upload claimed
    assert got.headers["x-content-type-options"] == "nosniff"


def test_an_svg_kept_as_a_cover_is_never_served_as_svg(api, m, tmp_path):
    # A cover stored before uploads were checked.
    tid = m.db.create_track("https://v/1", status="staged", title="T", artist="A")
    stored = tmp_path / "data" / "covers" / f"{tid}.img"
    stored.write_bytes(SVG)
    m.db.update_track(tid, cover_path=str(stored))
    r = api.get(f"/api/tracks/{tid}/cover")
    assert r.status_code == 404
    assert "svg" not in r.headers.get("content-type", "")


# ------------------------------------------------------------------ settings
@pytest.mark.parametrize("patch", [
    {"output_format": "ogg"}, {"output_format": "MP3"}, {"language": "de"},
    {"concurrency": 0}, {"concurrency": 9}, {"trash_days": -1}, {"trash_days": 3651},
    {"filename_template": "   "}, {"library_root": "  "},
])
def test_a_settings_value_outside_the_allowed_ones_is_refused(api, patch):
    before = api.get("/api/settings").json()
    r = api.put("/api/settings", json=patch)
    assert r.status_code == 400
    assert next(iter(patch)) in r.json()["detail"]
    assert api.get("/api/settings").json() == before


def test_stored_values_outside_the_allowed_ones_are_coerced_on_load(tmp_path, monkeypatch):
    data = tmp_path / "data"
    data.mkdir()
    (data / "config.json").write_text(json.dumps({
        "output_format": "FLAC", "language": "de", "concurrency": 99, "trash_days": 99999,
        "filename_template": " "}), "utf-8")
    fresh_modules(tmp_path, monkeypatch)
    from app import config
    assert {k: config.settings[k] for k in
            ("output_format", "language", "concurrency", "trash_days", "filename_template")} == {
        "output_format": "flac", "language": "en", "concurrency": config.CONCURRENCY_MAX,
        "trash_days": config.DAYS_MAX, "filename_template": "{artist} - {title}"}


def test_the_undo_window_for_batch_edits_is_saved(api):
    assert api.put("/api/settings", json={"edit_history_days": 0}).status_code == 200
    assert api.get("/api/settings").json()["edit_history_days"] == 0


def test_a_link_still_being_read_at_restart_is_marked_fetch_error(tmp_path, monkeypatch):
    fresh_modules(tmp_path, monkeypatch, "app.link", "app.worker", "app.main")
    import app.main
    tid = app.main.db.create_track("https://v/1", status="fetching")
    with TestClient(app.main.app):  # runs on_startup
        pass
    track = app.main.db.get_track(tid)
    assert track["status"] == "fetch_error"
    assert "restarted" in track["error"]


# ---------------------------------------------------------------------- auth
def test_the_ui_token_is_read_from_a_bearer_header_in_any_case(tmp_path, monkeypatch):
    with _client(tmp_path, monkeypatch, token="sekret") as api:
        assert api.get("/api/tracks", headers={"Authorization": "bearer sekret"}).status_code == 200
        assert api.get("/api/tracks", headers={"Authorization": "Basic sekret"}).status_code == 401
        assert api.get("/api/tracks", headers={"Authorization": "Bearer nope"}).status_code == 401


# --------------------------------------------------------------- cover search
class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_the_cover_search_offers_large_artwork(api, m, monkeypatch):
    asked = []
    payload = {"results": [
        {"artworkUrl100": "https://a/100x100bb.jpg", "artistName": "Nova",
         "trackName": "Night Drive"},
        {"artistName": "No Art"},
    ]}
    monkeypatch.setattr(m.outbound, "open_url", lambda url, timeout=20: (
        asked.append(url), FakeResponse(json.dumps(payload).encode()))[1])
    body = api.get("/api/cover-search", params={"q": "nova night"}).json()
    assert body == {"results": [{"thumb": "https://a/100x100bb.jpg",
                                 "full": "https://a/600x600bb.jpg",
                                 "label": "Nova – Night Drive"}]}
    assert asked and "term=nova+night" in asked[0]


def test_a_failed_cover_search_answers_502(api, m, monkeypatch):
    def down(url, timeout=20):
        raise OSError("no route to host")

    monkeypatch.setattr(m.outbound, "open_url", down)
    r = api.get("/api/cover-search", params={"q": "x"})
    assert r.status_code == 502 and "no route to host" in r.json()["detail"]


# -------------------------------------------------------------- folder picker
def test_the_folder_picker_lists_visible_folders_of_a_pasted_file_path(api, tmp_path):
    base = tmp_path / "pick"
    (base / "House").mkdir(parents=True)
    (base / ".hidden").mkdir()
    (base / "track.mp3").write_bytes(b"x")
    body = api.get("/api/fs/list", params={"path": str(base / "track.mp3")}).json()
    assert body["path"] == str(base.resolve())
    assert [d["name"] for d in body["dirs"]] == ["House"]
    assert body["parent"] == str(base.resolve().parent)


# ------------------------------------------- rules the UI no longer copies
def test_each_track_says_whether_it_can_be_edited_and_whether_it_is_busy(api):
    from app.db import ACTIVE_STATUSES, EDITABLE_STATUSES, db

    for status in ("staged", "queued", "downloading", "ingested", "error"):
        db.create_track(f"https://example.test/{status}", status=status, title=status)
    got = {t["title"]: (t["editable"], t["active"]) for t in api.get("/api/tracks").json()["tracks"]}
    for status, (editable, active) in got.items():
        assert editable == (status in EDITABLE_STATUSES), status
        assert active == (status in ACTIVE_STATUSES), status
    assert got["staged"] == (True, False) and got["downloading"] == (False, True)


def test_the_ui_modules_are_served_as_javascript(api):
    # A browser refuses to run a module served as anything else.
    for name in ("app.js", "library.js", "core.js", "i18n.js", "cover.js"):
        r = api.get(f"/static/{name}")
        assert r.status_code == 200, name
        assert "javascript" in r.headers["content-type"], (name, r.headers["content-type"])


def test_a_library_folder_that_cannot_be_created_is_refused_and_not_saved(api, tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    before = api.get("/api/settings").json()
    r = api.put("/api/settings", json={"library_root": str(blocker / "Music")})
    assert r.status_code == 400
    assert "library_root" in r.json()["detail"]
    assert api.get("/api/settings").json() == before


def test_the_other_settings_save_while_the_library_folder_is_away(api, tmp_path, monkeypatch):
    import app.config as config
    blocker = tmp_path / "file"
    blocker.write_text("x")
    away = str(blocker / "Music")
    monkeypatch.setitem(config.settings.data, "library_root", away)
    r = api.put("/api/settings", json={"library_root": away, "concurrency": 4})
    assert r.status_code == 200 and r.json()["concurrency"] == 4


def test_ensure_dirs_logs_a_library_folder_it_cannot_create(api, tmp_path, monkeypatch, caplog):
    import app.config as config
    blocker = tmp_path / "file"
    blocker.write_text("x")
    monkeypatch.setitem(config.settings.data, "library_root", str(blocker / "Music"))
    config.ensure_dirs()
    assert "library folder" in caplog.text


def test_a_failed_save_leaves_the_old_config_intact(api, monkeypatch):
    import app.atomic
    import app.config as config
    config.settings.save()
    old = config.settings.path.read_text("utf-8")

    def boom(*a):
        raise OSError("disk full")
    monkeypatch.setattr(app.atomic.os, "replace", boom)
    with pytest.raises(OSError):
        config.settings.update({"concurrency": 4})
    assert config.settings.path.read_text("utf-8") == old


def test_a_restart_removes_tmp_leftovers_and_covers_no_row_names(tmp_path, monkeypatch):
    fresh_modules(tmp_path, monkeypatch, "app.link", "app.worker", "app.main")
    import app.main
    from app.config import DATA_DIR, ensure_dirs
    ensure_dirs()
    (DATA_DIR / "tmp" / "job").mkdir()
    (DATA_DIR / "tmp" / "job" / "a.part").write_bytes(b"x")
    (DATA_DIR / "tmp" / "upload-1").write_bytes(b"x")
    (DATA_DIR / "covers" / "orphan.img").write_bytes(PNG)
    tid = app.main.db.create_track("https://v/1")
    kept = DATA_DIR / "covers" / f"{tid}.img"
    kept.write_bytes(PNG)
    app.main.db.update_track(tid, cover_path=str(kept))
    with TestClient(app.main.app):  # runs on_startup
        pass
    assert list((DATA_DIR / "tmp").iterdir()) == []
    assert [f.name for f in (DATA_DIR / "covers").iterdir()] == [kept.name]


def test_the_list_holds_every_unfinished_row_and_only_the_newest_finished_ones(api, m, monkeypatch):
    import app.db
    monkeypatch.setattr(app.db, "LIST_INGESTED_LIMIT", 2)
    ids = [m.db.create_track(f"https://v/{i}", status=s, created_at=f"2026-01-0{i}T00:00:00")
           for i, s in enumerate(["ingested", "staged", "ingested", "error", "ingested"], 1)]
    got = [t["id"] for t in api.get("/api/tracks").json()["tracks"]]
    assert got == [ids[4], ids[3], ids[2], ids[1]]
