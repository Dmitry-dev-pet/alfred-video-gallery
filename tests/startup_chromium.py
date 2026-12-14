"""Offline startup and isolated launcher recovery with HTTP 200 empty files."""
from standalone_chromium import (
    DOCS, ORIGIN, URL, expect, gallery, logout, open_document, sign_in, sync_playwright,
)

MODULES = {"app.mjs", "config.mjs", "drive.mjs", "atlas.mjs", "gallery-ui.mjs",
           "index-ui.mjs", "standalone.mjs"}
SHELL = "document-frame.html"
GOOGLE = "https://accounts.google.com/gsi/client"


def simulate(browser, empty):
    p, _, _, checks, unexpected, errors, _ = gallery(browser, 390)
    requests = []
    p.on("request", lambda r: requests.append(r.url))

    def local(route):
        req = route.request
        name = req.url.removeprefix(ORIGIN)
        if name not in empty and not name.startswith("recovery/"):
            return route.fallback()
        src = name.removeprefix("recovery/")
        assert src in MODULES | {SHELL, "startup.mjs", "style.css"}
        assert req.method == "GET" and "authorization" not in req.headers and "referer" not in req.headers
        mime = {SHELL: "text/html", "style.css": "text/css"}.get(src, "application/javascript")
        data = b"" if name in empty else (DOCS / src).read_bytes()
        route.fulfill(status=200, content_type=mime, body=data)

    p.route(ORIGIN + "**", local)
    return p, requests, checks, unexpected, errors


def recover(browser, empty, launcher, direct=True):
    p, requests, checks, unexpected, errors = simulate(browser, empty)
    sign_in(p, direct=direct)
    expect(p.locator("#startup")).to_be_hidden()
    assert p.locator("#devConfig").evaluate("el=>el.hidden")
    doc = open_document(p, launcher, direct=direct)
    expect(doc.locator("h1")).to_have_text("Embedded module")
    assert checks == ["archive", "archive"] and requests.count(GOOGLE) == 1
    assert requests.count(ORIGIN + "recovery/app.mjs") == int(bool(empty & MODULES))
    assert requests.count(ORIGIN + launcher) == 1 and not unexpected
    assert requests.count(ORIGIN + "recovery/style.css") == int("style.css" in empty)
    assert p.evaluate("!!getComputedStyle(document.documentElement).getPropertyValue('--bg')")
    if empty & MODULES:
        assert ORIGIN + "app.mjs" in requests
    elif SHELL in empty:
        assert ORIGIN + SHELL in requests
    # Chromium reports the failed static link before the second entry runs.
    assert len(errors) <= 1 and all("does not provide an export" in e for e in errors), errors
    logout(p)
    p.context.close()


def retry(browser):
    empty = {"app.mjs", "recovery/app.mjs"}
    p, requests, checks, unexpected, errors = simulate(browser, empty)
    p.goto(URL, wait_until="networkidle")
    expect(p.locator("#startupRetry")).to_be_visible()
    expect(p.locator("#startupTitle")).to_have_text("Не удалось загрузить галерею")
    for selector in ("#client", "#login", "#setup"):
        expect(p.locator(selector)).to_be_hidden()
    assert p.url == URL and not checks and all(r.startswith(ORIGIN) for r in requests)
    empty.clear()
    p.click("#startupRetry")
    expect(p.locator("#atlasPrompt")).to_be_visible()
    p.wait_for_load_state("networkidle")
    assert p.evaluate("window.fragmentAtSignIn") == ""
    assert p.url == ORIGIN and requests.count(GOOGLE) == 1
    p.click("#openAtlas")
    open_document(p, direct=True)
    assert checks == ["archive", "archive"] and not errors and not unexpected
    logout(p)
    p.context.close()


def cancel(browser):
    p, requests, _, unexpected, errors = simulate(browser, {SHELL})
    p.clock.install(time="2025-01-01T10:00:00Z")
    sign_in(p)
    p.clock.pause_at("2025-01-01T10:01:00Z")
    expect(p.locator("iframe.standalone-frame")).to_be_attached()
    logout(p)
    p.clock.fast_forward(11000)
    assert ORIGIN + "recovery/" + SHELL not in requests
    assert len(p.frames) == 1 and not errors and not unexpected
    p.context.close()


def cached_page(browser):
    p, requests, checks, unexpected, errors = simulate(browser, set())
    # A cached page may still offer only the old generic sign-in button.
    page = (DOCS / "index.html").read_text()
    legacy = "\n".join(line for line in page.splitlines() if 'id="openAtlas"' not in line)
    assert legacy != page
    p.route(ORIGIN, lambda r: r.fulfill(body=legacy, content_type="text/html"))
    p.goto(URL, wait_until="networkidle")
    p.click("#login")
    expect(p.get_by_role("button", name="Открыть интерактивный документ")).to_be_visible()
    assert checks == ["archive"] and len(p.frames) == 1 and ORIGIN + SHELL not in requests
    open_document(p)
    assert checks == ["archive", "archive"] and not errors and not unexpected
    logout(p)
    p.context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            recover(browser, {"drive.mjs", "gallery-ui.mjs", "atlas.mjs", SHELL, "style.css"}, "recovery/" + SHELL)
            recover(browser, {"app.mjs"}, "recovery/" + SHELL, direct=False)
            recover(browser, {"startup.mjs"}, SHELL)
            recover(browser, {SHELL}, "recovery/" + SHELL)
            recover(browser, {"config.mjs", "recovery/" + SHELL}, SHELL)
            print("PASS Chromium", browser.version, "empty modules, direct link, card, both launcher paths")
            retry(browser)
            cancel(browser)
            cached_page(browser)
            print("PASS failed startup, bookmark retry, cancellation on sign-out, cached page opt-in")
        finally:
            browser.close()
