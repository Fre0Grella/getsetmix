"""Dialogs, errors and toasts in a real browser (#109): the phone's Back
button closes the top dialog instead of leaving the app, a dialog with
changes not saved asks before it drops them, an error toast stays until it
is dismissed, a download error says what happened and what to do, and every
empty cell of the Downloads list looks the same."""
from __future__ import annotations

import re

import pytest
from playwright.sync_api import expect

from .conftest import MIDNIGHT, PHONE, state
from .test_library_select_ui import edit_tags, go_next, long_press, row, sentence

pytestmark = pytest.mark.ui


# ------------------------------------------------- Back closes the top dialog
def test_back_closes_the_track_sheet_and_stays_in_the_app(open_tab):
    tab = open_tab("/#library", PHONE)
    row(tab, "Midnight Drive").click()
    sheet = tab.page.locator("#libSheet")
    expect(sheet).to_be_visible()
    tab.page.go_back()
    expect(sheet).to_be_hidden()
    expect(tab.page.locator(".lib-row[data-id]").first).to_be_visible()   # still the app
    assert tab.page.url.endswith("#library")
    # opened again, Back closes it again: the entries do not pile up or run out
    row(tab, "Blue Hour").click()
    expect(sheet).to_be_visible()
    tab.page.go_back()
    expect(sheet).to_be_hidden()
    assert tab.errors == []


def test_back_in_the_edit_dialog_goes_to_step_one_then_closes(open_tab, server):
    tab = open_tab("/#library", PHONE)
    long_press(tab, "Midnight Drive")
    edit_tags(tab)
    sentence(tab, 0, "set", "genre", value="Tech House")
    go_next(tab)
    expect(tab.page.locator("#edStep")).to_have_text("2 of 3 · Check")
    tab.page.go_back()
    expect(tab.page.locator("#edStep")).to_have_text("1 of 3 · What")
    expect(tab.page.locator("#edRows .ed-v").first).to_have_value("Tech House")
    tab.page.go_back()
    expect(tab.page.locator("#edModal")).to_be_hidden()
    expect(tab.page.locator(".lib-row[data-id]").first).to_be_visible()
    assert server.item(MIDNIGHT)["genre"] == "House"
    assert tab.errors == []


def test_back_closes_the_filter_sheet_on_a_phone(open_tab):
    tab = open_tab("/#library", PHONE)
    tab.page.locator("#libFiltersBtn").click()
    expect(tab.page.locator("body")).to_have_class(re.compile("lib-filters-open"))
    tab.page.go_back()
    expect(tab.page.locator("body")).not_to_have_class(re.compile("lib-filters-open"))
    expect(tab.page.locator(".lib-row[data-id]").first).to_be_visible()


# ----------------------------------------- C: ask before dropping changes
def test_the_track_sheet_asks_before_dropping_a_change(open_tab, server):
    tab = open_tab("/#library")
    row(tab, "Midnight Drive").click()
    sheet = tab.page.locator("#libSheet")
    expect(tab.page.locator("#libFAlbum")).to_be_visible()
    tab.page.keyboard.press("Escape")          # nothing changed: it just closes
    expect(sheet).to_be_hidden()
    expect(tab.page.locator("#confirmModal")).to_be_hidden()

    row(tab, "Midnight Drive").click()
    tab.page.locator("#libFAlbum").fill("Night Set")
    tab.page.keyboard.press("Escape")
    ask = tab.page.locator("#confirmModal")
    expect(ask).to_be_visible()
    expect(tab.page.locator("#confirmText")).to_have_text("Discard your changes?")
    tab.page.locator("#confirmNo").click()     # Keep editing
    expect(sheet).to_be_visible()
    expect(tab.page.locator("#libFAlbum")).to_have_value("Night Set")
    sheet.locator(".modal-close").click()      # the ✕ asks too
    expect(ask).to_be_visible()
    tab.page.locator("#confirmYes").click()    # Discard
    expect(sheet).to_be_hidden()
    assert server.item(MIDNIGHT)["album"] != "Night Set"
    assert tab.errors == [] and tab.dialogs == []


def test_settings_ask_before_dropping_a_change_and_back_asks_too(open_tab):
    tab = open_tab("/", PHONE)
    tab.page.locator("#btnSettings").click()
    panel = tab.page.locator("#settingsModal")
    template = tab.page.locator("#setTemplate")
    expect(template).not_to_have_value("")
    saved = template.input_value()
    template.fill(saved + " x")
    tab.page.go_back()                         # the phone's Back asks as well
    expect(tab.page.locator("#confirmText")).to_have_text("Discard your changes?")
    tab.page.locator("#confirmNo").click()
    expect(panel).to_be_visible()
    tab.page.go_back()
    tab.page.locator("#confirmYes").click()
    expect(panel).to_be_hidden()
    tab.page.locator("#btnSettings").click()   # opened again: the saved value
    expect(template).to_have_value(saved)
    expect(tab.page.locator("#btnSaveSettings")).to_be_enabled()   # filled in from the server
    tab.page.go_back()                         # unchanged: no question
    expect(panel).to_be_hidden()
    expect(tab.page.locator("#confirmModal")).to_be_hidden()
    assert tab.errors == []


# --------------------------------------------- F: an error toast stays
def test_an_error_toast_stays_until_dismissed_and_a_note_goes_by_itself(open_tab):
    tab = open_tab("/")
    url = tab.page.locator("#urlInput")
    url.fill("not a link")
    url.press("Enter")
    toast = tab.page.locator("#toast")
    expect(toast).to_contain_text("That doesn't look like a link")
    expect(toast).to_have_attribute("role", "alert")
    tab.page.wait_for_timeout(4000)            # a note would be gone by now
    expect(toast).to_be_visible()
    toast.locator(".toast-x").click()
    expect(toast).to_be_hidden()
    assert tab.errors == []


# --------------------------------------- B: download errors in plain words
@pytest.mark.parametrize("raw, short, sentence_", [
    ("ERROR: [youtube] abc: Unable to download webpage: HTTP Error 403: Forbidden",
     "Refused", "The site refused the download: try again later."),
    ("ERROR: [youtube] abc: Video unavailable", "Taken down", "The track is no longer online: check the link."),
    ("something nobody expected", "Failed", "The download failed: the text below says why."),
])
def test_a_download_error_says_what_happened_and_what_to_do(open_tab, server, raw, short, sentence_):
    server.seed_download("d-err", status="error", title="Broken", artist="Seed", error=raw)
    tab = open_tab("/")
    cell = state(tab, "d-err")
    label = cell.locator(".err-why")
    expect(label).to_have_text(short)
    expect(cell.locator('[data-act="retry"]')).to_be_visible()   # Retry beside it
    label.click()
    more = tab.page.locator('.track[data-id="d-err"] .err-more')
    expect(more).to_contain_text(sentence_)
    expect(more.locator(".err-raw")).to_have_text(raw.removeprefix("ERROR: "))
    label.click()
    expect(more).to_be_hidden()
    assert tab.errors == []


def test_download_errors_speak_italian(open_tab, server):
    assert server.http.put("/api/settings", json={"language": "it"}).status_code == 200
    server.seed_download("d-err", status="error", title="Broken", artist="Seed",
                         error="ERROR: HTTP Error 403: Forbidden")
    tab = open_tab("/", PHONE)
    expect(state(tab, "d-err").locator(".err-why")).to_have_text("Rifiutato")


# ---------------------------------------- H: one look for empty cells
def test_every_empty_editable_cell_looks_the_same(open_tab, server):
    server.seed_download("d-new", status="staged", title="Fresh", artist="Seed", album="", genre="")
    tab = open_tab("/")
    row_ = tab.page.locator('.track[data-id="d-new"]')
    looks = [row_.locator(f'input[data-field="{f}"]').evaluate(
        "el => { const s = getComputedStyle(el, '::placeholder'); return [s.color, s.fontWeight]; }")
        for f in ("album", "genre")]
    assert looks[0] == looks[1], looks
