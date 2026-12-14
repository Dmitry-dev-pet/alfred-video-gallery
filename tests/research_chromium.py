"""Offline catalog, research, reload, wrong-root and logout checks for Chromium."""
import hashlib
import json
from urllib.parse import parse_qs, urlsplit

from gallery_chromium import DOCS, FILE, GIS, ORIGIN, ROOT, URL, expect, fixture, sync_playwright

INDEX = "research0001"
CATALOG = "catalog00001"
FOLDER = "subfolder001"
FOLDER_MIME = "application/vnd.google-apps.folder"
ENTRY = dict(title="Example", filename="latest.html", drive_id=FILE, description="<img src=oops>")
DATA = fixture()
RESEARCH = json.dumps(dict(schema="alfred.research-index/1", atlases=[ENTRY])).encode()
VIDEO = json.dumps(dict(schema="alfred.reel-catalog/1", projects=[])).encode()


def run(browser, width):
    ctx = browser.new_context(viewport={"width": width, "height": 900}, service_workers="block")
    bodies = {INDEX: RESEARCH, CATALOG: VIDEO, FILE: DATA}
    info = {
        ROOT: dict(id=ROOT, mimeType=FOLDER_MIME),
        FOLDER: dict(id=FOLDER, mimeType=FOLDER_MIME, parents=[ROOT]),
    }
    for key, name in [(INDEX, "research.json"), (CATALOG, "catalog.json"), (FILE, ENTRY['filename'])]:
        info[key] = dict(id=key, name=name, mimeType="text/html" if key == FILE else "application/json",
                         size=str(len(bodies[key])), parents=[FOLDER if key == FILE else ROOT],
                         sha256Checksum=hashlib.sha256(bodies[key]).hexdigest(), capabilities={"canDownload": True})
    calls, errors, stalled = [], [], []
    mode = "normal"

    def serve(route):
        req = route.request
        u = urlsplit(req.url)
        assert req.method == "GET" and not u.fragment and "fixture-only" not in req.url
        if u.hostname != "www.googleapis.com":
            assert "authorization" not in req.headers
        if req.url.startswith(ORIGIN):
            assert not u.query and u.path[1:] in ("", "app.mjs", "style.css", "drive.mjs", "atlas.mjs", "standalone.mjs",
                                                  "index-ui.mjs", "gallery-ui.mjs", "config.mjs", "startup.mjs")
            return route.fulfill(path=DOCS / (u.path[1:] or "index.html"),
                                 content_type="application/javascript" if u.path.endswith(".mjs") else None)
        if req.url == "https://accounts.google.com/gsi/client":
            return route.fulfill(body=GIS, content_type="application/javascript")
        assert u.hostname == "www.googleapis.com"
        assert req.headers.get("authorization") == "Bearer fixture-only" and "referer" not in req.headers
        item = u.path.split("/")[-1]
        q = parse_qs(u.query)
        if item == "files":
            prefix = f"'{ROOT}' in parents and trashed = false and name = "
            key = {prefix + "'catalog.json'": CATALOG, prefix + "'research.json'": INDEX}[q["q"][0]]
            calls.append(("list", key))
            if key == INDEX:
                if mode == "missing":
                    return route.fulfill(json={"files": []})
                if mode == "duplicate":
                    return route.fulfill(json={"files": [info[INDEX], dict(info[INDEX], id="research0002")]})
            return route.fulfill(json={"files": [info[key]]})
        if q.get("alt") == ["media"]:
            calls.append(("media", item))
            if item == FILE and mode == "stall":
                stalled.append(route)
                return
            return route.fulfill(body=bodies[item], content_type=info[item]["mimeType"])
        calls.append(("metadata", item))
        if mode == "outside" and item == FOLDER:
            return route.fulfill(json=dict(info[FOLDER], parents=[]))
        if mode == "denied" and item == FILE:
            return route.fulfill(status=403)
        if mode == "renamed" and item == FILE:
            return route.fulfill(json=dict(info[FILE], name="renamed.html"))
        if item not in info:
            return route.fulfill(status=404)
        return route.fulfill(json=info[item])

    ctx.route("**/*", serve)
    p = ctx.new_page()
    p.set_default_timeout(5000)
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(ORIGIN, wait_until="networkidle")
    assert not calls and p.locator("#researchSection").is_hidden()
    p.fill("#root", ROOT)
    p.check("#rememberFolder")
    p.click("#login")
    card = p.locator(".research-card")
    expect(card).to_have_count(1)
    expect(card.locator("strong")).to_have_text(ENTRY["title"])
    assert not p.locator(".research-card img").count()
    assert not any(item == FILE for _, item in calls)
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    card.click()
    expect(p.locator(".atlas-view")).to_be_visible()
    assert p.url == ORIGIN and p.evaluate("!window.untrusted")
    assert calls.count(("media", FILE)) == 1
    state = p.evaluate("JSON.stringify([history.state, localStorage, sessionStorage])")
    assert all(v not in state for v in (FILE, ENTRY["title"], ENTRY["filename"], "fixture-only"))
    assert p.evaluate("history.state.research.length===64 && sessionStorage.length===0")
    count = len(calls)
    p.reload(wait_until="networkidle")
    assert len(calls) == count and p.url == ORIGIN
    expect(p.locator("#returnNotice")).to_be_visible()
    p.click("#login")
    expect(p.locator(".atlas-view")).to_be_visible()
    assert calls.count(("media", FILE)) == 2
    p.click("#closePreview")
    expect(card).to_be_visible()
    expect(card).to_be_focused()
    assert p.evaluate("history.state===null")
    p.reload(wait_until="networkidle")
    p.click("#login")
    expect(card).to_be_visible()
    assert p.locator("#preview").is_hidden()
    for mode in ("outside", "denied", "renamed"):
        card.click()
        expect(p.locator("#player")).to_contain_text("недоступен")
        assert not p.locator("#openDrive[href]").count()
        p.click("#closePreview")
    assert calls.count(("media", FILE)) == 2
    for mode in ("duplicate", "missing", "null", "normal"):
        # Keep the metadata valid so a JSON null reaches the parser.
        bodies[INDEX] = b"null" if mode == "null" else RESEARCH
        info[INDEX].update(size=str(len(bodies[INDEX])),
                           sha256Checksum=hashlib.sha256(bodies[INDEX]).hexdigest())
        p.click("#catalogRefresh")
        p.wait_for_load_state("networkidle")
        if mode in ("duplicate", "null"):
            expect(p.locator("#researchNotice")).to_be_visible()
            expect(p.locator("#researchNotice")).to_contain_text("Не удалось")
            expect(card).to_have_count(0)
        elif mode == "missing":
            expect(p.locator("#researchSection")).to_be_hidden()
        else:
            expect(card).to_be_visible()
            expect(p.locator("#researchNotice")).to_be_empty()
        assert p.locator("#catalogView").is_visible()
    assert calls.count(("media", FILE)) == 2
    # A previous selection must not locate a file if it left the index.
    card.click()
    expect(p.locator(".atlas-view")).to_be_visible()
    p.reload(wait_until="networkidle")
    mode = "missing"
    old_requests = [c for c in calls if c[1] == FILE]
    p.click("#login")
    expect(p.locator("#status")).to_contain_text("недоступен")
    assert old_requests == [c for c in calls if c[1] == FILE]
    assert p.evaluate("!history.state")
    assert p.locator("#preview").is_hidden()
    mode = "stall"
    p.click("#catalogRefresh")
    expect(card).to_be_visible()
    with p.expect_request(lambda r: FILE in r.url and "alt=media" in r.url):
        card.click()
    p.click("#logout")
    assert stalled
    stalled[0].fulfill(body=DATA, content_type="text/html")
    p.wait_for_load_state("networkidle")
    assert p.locator("#player *, .research-card, #openDrive[href]").count() == 0
    assert p.evaluate("!history.state && !localStorage.length && !sessionStorage.length")
    mode = "normal"
    p.fill("#root", ROOT)
    p.check("#rememberFolder")
    p.click("#login")
    expect(card).to_be_visible()
    p.goto(URL)
    expect(p.locator("#atlasPrompt")).to_be_visible()
    p.click("#openAtlas")
    expect(p.locator(".atlas-view")).to_be_visible()
    p.reload(wait_until="networkidle")
    p.click("#login")
    expect(p.locator(".atlas-view")).to_be_visible()
    p.click("#logout")
    assert p.evaluate("!history.state && !localStorage.length && !sessionStorage.length")
    assert not errors, errors
    ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            for width in (1440, 390):
                run(browser, width)
                print("PASS Chromium", browser.version, width, "catalog, research, reload, isolation and logout")
        finally:
            browser.close()
