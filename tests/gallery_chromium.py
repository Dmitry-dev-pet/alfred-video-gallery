"""Offline regression for a direct atlas link. Requires Python Playwright and Chromium."""
import json
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

from playwright.sync_api import expect, sync_playwright


DOCS = Path(__file__).resolve().parents[1] / "docs"
ORIGIN = "https://gallery.example.test/"
ROOT, FILE = "folder000001", "example00001"
URL = f"{ORIGIN}#atlas={FILE}&root={ROOT}"
GIS = """window.google={accounts:{oauth2:{
  hasGrantedAllScopes:(resp,scope)=>resp.scope===scope,
  initTokenClient:opts=>({requestAccessToken(){
    if(opts.scope!=='https://www.googleapis.com/auth/drive.readonly'||opts.include_granted_scopes!==false)
      throw Error("Unexpected OAuth request");
    opts.callback({access_token:"fixture-only",scope:opts.scope,expires_in:3600});
  }})
}}};window.fragmentAtSignIn=location.hash;"""
JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=="


def fixture(include_research=False):
    records = [
        dict(id=key, title_ru=label, verification="museum", observation_ru="Observation",
             interpretation_ru="Test", anchor={"u": .5, "v": .5}, delta="new",
             sources=[{"source_id": "ref"}])
        for key, label in [("A-01", "First"), ("A-02", "<img src=oops>")]
    ]
    data = dict(records=records, sources=[dict(id="ref", title="Source", url="https://example.test/")])
    pack = [dict(data=dict(data, painting_ru=name), preview="data:image/jpeg;base64," + JPEG)
            for name in ("One", "Two")]
    html = ("<script>window.untrusted=true</script><img src=https://example.test/unexpected>"
            "<script>const pack=" + json.dumps(pack) + ";let index=0;</script>")
    if include_research:
        ref = dict(painting=1, id="A-02")
        source = dict(id="fixture-source", title="Museum fixture", url="https://example.test/",
                      language="de", type="museum", note="<img src=oops>", records=[ref])
        finding = dict(id="fixture-finding", title="Finding fixture", status="requires_reconciliation",
                       summary="New observation", caveat="Needs checking", works=["Future work"],
                       records=[ref], sources=[source["id"]], locator="p. 7")
        batch = dict(id="fixture-batch", date="2026-01-01", scope="Fixture research",
                     findings=[finding], limitations=["No transcription"])
        link = dict(title="Cross-link fixture", **{"from": ref}, targets=["Future work"], note="Not proof")
        index = dict(schema="alfred.atlas-research/1", sources=[source], batches=[batch], links=[link])
        html += '<script type="application/json" id="alfred-research-data">' + json.dumps(index).replace("<", "\\u003c") + "</script>"
    return html.encode()


def run(browser, denied=False):
    data = fixture(include_research=True)
    calls, unexpected, errors = [], [], []
    context = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
    context.add_init_script("""
        window.images=new Set();
        const make=URL.createObjectURL.bind(URL),release=URL.revokeObjectURL.bind(URL);
        URL.createObjectURL=blob=>{
          if(blob.type!=="image/jpeg")throw Error("Unexpected blob type");
          const u=make(blob);images.add(u);return u;
        };
        URL.revokeObjectURL=u=>{images.delete(u);release(u)};
    """)

    def serve(route):
        req = route.request
        url = urlsplit(req.url)
        assert req.method == "GET" and not url.fragment and "fixture-only" not in req.url
        if url.hostname != "www.googleapis.com":
            assert "authorization" not in req.headers
        if req.url.startswith(ORIGIN):
            name = url.path[1:] or "index.html"
            assert not url.query and name in {
                "index.html", "style.css", "app.mjs", "drive.mjs", "atlas.mjs",
                "config.mjs", "index-ui.mjs", "gallery-ui.mjs", "atlas-research.mjs"
            }
            mime = "application/javascript" if name.endswith(".mjs") else None
            return route.fulfill(path=DOCS / name, content_type=mime)
        if req.url == "https://accounts.google.com/gsi/client":
            return route.fulfill(body=GIS, content_type="application/javascript")
        if url.hostname == "www.googleapis.com":
            assert req.headers.get("authorization") == "Bearer fixture-only"
            assert "cookie" not in req.headers and "referer" not in req.headers
            item = url.path.split("/")[-1]
            assert url.path == "/drive/v3/files/" + item and item in (ROOT, FILE)
            if parse_qs(url.query).get("alt") == ["media"]:
                calls.append("media")
                assert not denied and item == FILE
                return route.fulfill(body=data, content_type="text/html")
            calls.append(item)
            if denied:
                return route.fulfill(status=403)
            if item == ROOT:
                return route.fulfill(json=dict(id=ROOT, mimeType="application/vnd.google-apps.folder"))
            return route.fulfill(json=dict(id=FILE, name="example.html", parents=[ROOT],
                                           mimeType="text/html", size=str(len(data)),
                                           capabilities=dict(canDownload=True)))
        unexpected.append(url.hostname)
        route.abort()

    context.route("**/*", serve)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL, wait_until="networkidle")
    assert page.url == ORIGIN and page.evaluate("fragmentAtSignIn") == "" and not calls
    if page.locator("#client").is_visible():
        page.fill("#client", "example.apps.googleusercontent.com")
    page.click("#login")
    if denied:
        expect(page.locator("#status")).to_contain_text("недоступен")
        assert calls == [FILE] and page.locator("#preview").is_hidden()
        page.click("#cancelAtlas")
    else:
        expect(page.locator(".atlas-pin")).to_have_count(2)
        assert calls == [FILE, ROOT, "media"]
        for title in ["One", "Two"]:
            page.get_by_role("button", name=title, exact=True).click()
            page.locator(".atlas-canvas img").evaluate("img=>img.decode()")
            for n in [0, 1]:
                page.locator(".atlas-pin").nth(n).click(timeout=2500)
                expect(page.locator(".atlas-card.active")).to_have_attribute("data-record", f"A-0{n+1}")
            assert page.evaluate("images.size===1 && window.untrusted===undefined")
        assert page.locator(".atlas-card img, #player script, #player iframe").count() == 0
        expect(page.locator(".atlas-card.active a")).to_have_attribute("rel", "noopener noreferrer")
        page.locator(".atlas-tools input").fill("first")
        expect(page.locator(".atlas-card")).to_have_count(1)
        page.locator(".atlas-tools select").select_option("noanchor")
        expect(page.locator(".atlas-pin")).to_have_count(0)
        nav = page.locator(".atlas-research-nav")
        pane = page.locator(".atlas-research-pane")
        nav.get_by_role("button", name="Источники", exact=True).click()
        pane.get_by_role("searchbox").fill("museum")
        expect(pane.locator(".atlas-card")).to_have_count(1)
        assert pane.locator("img, script, iframe").count() == 0
        pane.get_by_text("Связанные записи · 1", exact=True).click()
        pane.get_by_role("button", name="Two · A-02 · <img src=oops>", exact=True).click()
        expect(page.locator(".atlas-card.active")).to_have_attribute("data-record", "A-02")
        expect(page.get_by_role("button", name="Two", exact=True)).to_have_attribute("aria-pressed", "true")
        nav.get_by_role("button", name="Источники", exact=True).click()
        pane.get_by_text("Находки из источника · 1", exact=True).click()
        pane.get_by_role("button", name="Finding fixture", exact=True).click()
        expect(pane.locator("[data-finding]")).to_contain_text("Needs checking")
        for tab, value in [("Связи", "Cross-link fixture"), ("Проверка", "Finding fixture"), ("История", "Fixture research")]:
            nav.get_by_role("button", name=tab, exact=True).click()
            expect(pane).to_contain_text(value)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth && images.size===1")
        page.click("#logout")
    assert not errors and not unexpected, (errors, unexpected)
    assert page.evaluate("images.size===0 && localStorage.length===0 && sessionStorage.length===0")
    assert page.locator("#player *, #openDrive[href], .atlas-view").count() == 0
    # Following a bookmark from a tab that already has the gallery loaded
    # changes only the fragment. It must not reuse a session or issue a read.
    before = list(calls)
    page.evaluate("target=>{location.hash=target}", urlsplit(URL).fragment)
    expect(page.locator("#atlasPrompt")).to_be_visible(timeout=2000)
    assert page.url == ORIGIN and calls == before
    page.click("#cancelAtlas")
    expect(page.locator("#atlasPrompt")).to_be_hidden()
    context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(headless=True)
        try:
            run(chromium)
            run(chromium, denied=True)
            print("PASS Chromium", chromium.version, "bookmarks, pins, isolation, sign out, denial")
        finally:
            chromium.close()
