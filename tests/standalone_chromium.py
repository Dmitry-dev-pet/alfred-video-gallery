"""Offline release checks. All account, API and publication responses are synthetic."""
from research_chromium import (
    CATALOG, DOCS, ENTRY, FILE, FOLDER, FOLDER_MIME, GIS, INDEX, ORIGIN,
    ROOT, URL, VIDEO, expect, hashlib, json, parse_qs, sync_playwright, urlsplit,
)

NAME = "sample_latest.html"
COPY = "sample_v02.html"
DATA = b"""<!doctype html>
<!-- alfred-document:standalone/1 -->
<!-- alfred-release:v02 -->
<h1>Local document</h1>
<script type="module">
const url=URL.createObjectURL(new Blob(["export const text='Embedded module'"],{type:"text/javascript"}));
document.querySelector("h1").textContent=(await import(url)).text;
URL.revokeObjectURL(url);
</script>"""


def gallery(browser, width, data=DATA, pack=None):
    ctx = browser.new_context(viewport={"width": width, "height": 900}, service_workers="block")
    index = json.dumps(dict(schema="alfred.research-index/1", atlases=[dict(ENTRY, filename=NAME)])).encode()
    bodies = {INDEX: index, CATALOG: VIDEO, FILE: data}
    owner = dict(ownedByMe=True, shared=False, trashed=False)
    directory = dict(owner, mimeType=FOLDER_MIME, capabilities=dict(canListChildren=True))
    info = {ROOT: dict(directory, id=ROOT), FOLDER: dict(directory, id=FOLDER, parents=[ROOT])}
    for key, name in [(INDEX, "research.json"), (CATALOG, "catalog.json"), (FILE, NAME)]:
        info[key] = dict(owner, id=key, name=name, mimeType="text/html" if key == FILE else "application/json",
                         size=str(len(bodies[key])), parents=[FOLDER if key == FILE else ROOT],
                         sha256Checksum=hashlib.sha256(bodies[key]).hexdigest(), capabilities={"canDownload": True})
    archive = dict(info[FILE], id="archive00001", name=COPY)
    checks, unexpected, errors, stalled = [], [], [], []
    mode = {"state": "ok", "second": None}

    def serve(route):
        req = route.request
        u = urlsplit(req.url)
        assert req.method == "GET" and not u.fragment and "fixture-only" not in req.url
        if u.hostname != "www.googleapis.com":
            assert "authorization" not in req.headers
        if req.url.startswith(ORIGIN):
            assert not u.query and u.path[1:] in ("", "app.mjs", "style.css", "drive.mjs", "atlas.mjs",
                                                  "standalone.mjs", "document-frame.html", "index-ui.mjs",
                                                  "gallery-ui.mjs", "config.mjs", "startup.mjs",
                                                  "recovery/document-frame.html")
            if u.path in ("/document-frame.html", "/recovery/document-frame.html"):
                assert "referer" not in req.headers
                if mode["state"] == "timeout":
                    return route.fulfill(body="<!doctype html>", content_type="text/html")
            return route.fulfill(path=DOCS / (u.path[1:].removeprefix("recovery/") or "index.html"),
                                 content_type="application/javascript" if u.path.endswith(".mjs") else None)
        if req.url == "https://accounts.google.com/gsi/client":
            return route.fulfill(body=GIS, content_type="application/javascript")
        if u.hostname != "www.googleapis.com":
            unexpected.append(u.hostname)
            return route.abort()
        assert req.frame == p.main_frame and req.headers.get("authorization") == "Bearer fixture-only"
        assert "referer" not in req.headers and "cookie" not in req.headers
        item = u.path.split("/")[-1]
        q = parse_qs(u.query)
        if item == "files":
            query = q["q"][0]
            if pack and query == f"'{FOLDER}' in parents and trashed = false and name = 'tiles-{pack['sha']}.bin'":
                checks.append("pack")
                return route.fulfill(json={"files": [dict(owner, id="tilepack0001", parents=[FOLDER],
                    name=f"tiles-{pack['sha']}.bin", mimeType="image/jpeg", sha256Checksum=pack['sha'],
                    size=str(len(pack["blob"])), capabilities={"canDownload": True})]})
            if query == f"'{FOLDER}' in parents and trashed = false and name = '{COPY}'":
                checks.append("archive")
                if mode["second"] and checks.count("archive") == 2:
                    mode["state"] = mode["second"]
                if mode["state"] == "replaced":
                    return route.fulfill(json={"files": [dict(archive, id="archive00002")]})
                if mode["state"] == "stall":
                    stalled.append(route)
                    return
                if mode["state"] == "expired":
                    return route.fulfill(status=401)
                return route.fulfill(json={"files": [archive]})
            key = {f"'{ROOT}' in parents and trashed = false and name = '{n}'": k
                   for k, n in [(INDEX, "research.json"), (CATALOG, "catalog.json")]}[query]
            return route.fulfill(json={"files": [info[key]]})
        if q.get("alt") == ["media"]:
            if pack and item == "tilepack0001":
                checks.append(req.headers["range"])
                if mode["state"] == "expired":
                    return route.fulfill(status=401)
                return route.fulfill(body=pack["blob"][5:], status=206, content_type="image/jpeg")
            assert item in bodies
            return route.fulfill(body=bodies[item], content_type=info[item]["mimeType"])
        return route.fulfill(json=info[item])

    ctx.route("**/*", serve)
    p = ctx.new_page()
    p.set_default_timeout(6000)
    p.on("pageerror", lambda e: errors.append(str(e)))
    return p, mode, archive, checks, unexpected, errors, stalled


def sign_in(p, direct=True):
    if p.url != "about:blank":
        p.goto("about:blank")
    p.goto(URL if direct else ORIGIN, wait_until="networkidle")
    assert p.url == ORIGIN and p.evaluate("fragmentAtSignIn") == ""
    if not direct:
        if p.is_visible("#root"):
            p.fill("#root", ROOT)
            p.check("#rememberFolder")
        else:
            expect(p.locator("#root")).to_have_value(ROOT)
    p.click("#openAtlas" if direct else "#login")
    if not direct:
        p.locator(".research-card").click()


def open_document(p, launcher="document-frame.html", *, direct=False):
    button = p.get_by_role("button", name="Открыть интерактивный документ")
    if not direct:
        expect(button).to_be_enabled()
        assert p.locator("#player iframe, #player script").count() == 0
        button.evaluate("button=>button.click()")
        assert button.is_enabled()
        button.click()
    expect(p.locator("#player [role=status]")).to_contain_text("Изолированный просмотр")
    expect(button).to_have_count(0)
    shell = p.frame_locator("iframe.standalone-frame")
    for frame in [p.locator("iframe.standalone-frame"), shell.locator("iframe")]:
        expect(frame).to_have_attribute("sandbox", "allow-scripts")
        expect(frame).to_have_attribute("referrerpolicy", "no-referrer")
    assert len(p.frames) == 3
    assert p.frames[1].url == ORIGIN + launcher and p.frames[2].url == "about:srcdoc"
    for frame in p.frames[1:]:
        assert frame.evaluate("""() => {
          const denied=fn=>{try{fn();return false}catch(e){return e.name==='SecurityError'}};
          return self.origin==='null' && !document.referrer && !window.google &&
            denied(()=>top.document) && denied(()=>localStorage.length) && denied(()=>sessionStorage.length);
        }""")
    return shell.frame_locator("iframe")


def logout(p):
    p.click("#logout")
    assert len(p.frames) == 1
    assert not p.locator("#player *, #openDrive[href], .research-card").count()
    assert p.evaluate("!history.state && !localStorage.length && !sessionStorage.length && !document.fullscreenElement")
    assert p.locator("header #logout").count() == 1 and not p.locator("[inert]").count()


def check_viewport(p):
    assert p.locator("iframe.standalone-frame").evaluate("""f=>{
      const box=f.getBoundingClientRect();
      const controls=[...document.querySelectorAll('.document-tools button')];
      return box.left===0 && box.top<=55 && box.right===innerWidth && box.bottom===innerHeight &&
        controls.every(b=>{const r=b.getBoundingClientRect();
          return r.bottom<=box.top && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b});
    }""")
    assert p.frames[-1].evaluate("!document.fullscreenEnabled")
    assert p.evaluate("document.fullscreenElement === null")
    toggle = p.get_by_role("button", name="На весь экран")
    toggle.evaluate("el=>el.click()")
    assert p.evaluate("document.fullscreenElement === null")
    toggle.click()
    expect(p.locator(".standalone-view:fullscreen")).to_have_count(1)
    p.get_by_role("button", name="В окно").click()
    expect(p.locator(".standalone-view:fullscreen")).to_have_count(0)


def run(browser, width):
    p, mode, _, checks, unexpected, errors, _ = gallery(browser, width)
    # Inspect the one-shot channel in the test browser. Only document bytes go down.
    p.add_init_script("""if(self===top){
        window.sent=[];
        const post=MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage=function(data,...other){
          sent.push(data);return post.call(this,data,...other);
        };
    }""")
    sign_in(p, direct=False)
    doc = open_document(p)
    expect(doc.locator("h1")).to_have_text("Embedded module")
    check_viewport(p)
    expect(doc.locator("h1")).to_have_text("Embedded module")
    assert p.evaluate("sent") == [{"type": "alfred-document/1", "html": DATA.decode()}]
    assert len(checks) == 2
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    inner = p.frames[-1]
    assert inner.evaluate("""async()=>{
      try{await fetch("https://blocked.example.test/data");return false}catch{return true}
    }""")
    assert inner.evaluate("""()=>new Promise(resolve=>{
      const img=new Image();img.onerror=()=>resolve(true);img.onload=()=>resolve(false);
      img.src="https://blocked.example.test/image";
    })""")
    assert not unexpected
    p.reload(wait_until="networkidle")
    expect(p.locator("#returnNotice")).to_be_visible()
    p.click("#login")
    expect(p.locator(".standalone-view")).to_be_visible()
    assert len(p.frames) == 1
    open_document(p)
    p.get_by_role("button", name="На весь экран").click()
    expect(p.locator(".standalone-view:fullscreen")).to_have_count(1)
    p.click("#closePreview")
    expect(p.locator(".standalone-view:fullscreen")).to_have_count(0)
    expect(p.locator(".research-card")).to_be_visible()
    assert len(p.frames) == 1 and p.evaluate("!history.state")
    logout(p)
    sign_in(p)
    doc = open_document(p, direct=True)
    expect(doc.locator("h1")).to_have_text("Embedded module")
    check_viewport(p)
    logout(p)
    assert not errors and not unexpected, (errors, unexpected)
    p.context.close()


def tiles(browser):
    a, b = bytes([255, 216, 1, 255, 217]), bytes([255, 216, 2, 255, 217])
    sha = hashlib.sha256(a + b).hexdigest()
    index = dict(schema="alfred.tiles/1", edge=1024, packs=[[sha, 10]],
                 tiles=[[0, i * 5, 5, hashlib.sha256(t).hexdigest()] for i, t in enumerate([a, b])])
    data = DATA + b'<script type="application/json" id="alfred-tiles">' + json.dumps(index).encode() + b'''</script>
    <button disabled>Detail</button><output></output><script>
    const channel=new MessageChannel(),button=document.querySelector("button");
    let serial=0;
    channel.port1.onmessage=e=>{
      if(e.data!=="alfred-tiles/1"||e.ports.length!==1)throw Error();
      const port=e.ports[0];
      button.onclick=()=>port.postMessage([++serial,1]);
      port.onmessage=({data})=>{
        if(data.length!==2||data[0]!==serial||!(data[1] instanceof ArrayBuffer))throw Error();
        document.querySelector("output").textContent=new Uint8Array(data[1]).join(",");
      };
      button.disabled=false;
    };
    parent.postMessage("alfred-tiles-ready/1","*",[channel.port2]);
    </script>'''
    p, mode, _, checks, unexpected, errors, _ = gallery(browser, 1200, data, dict(blob=a+b, sha=sha))
    sign_in(p)
    doc = open_document(p, direct=True)
    button = doc.get_by_role("button", name="Detail")
    expect(button).to_be_enabled()
    assert checks == ["archive", "archive"]
    button.click()
    expect(doc.locator("output")).to_have_text("255,216,2,255,217")
    assert checks[-2:] == ["pack", "bytes=5-9"]
    mode["state"] = "expired"
    button.click()
    expect(p.locator("#setup")).to_be_visible()
    assert len(p.frames) == 1 and not errors and not unexpected
    p.context.close()


def reject(browser):
    p, mode, archive, _, unexpected, errors, stalled = gallery(browser, 1200)
    archive["shared"] = True
    sign_in(p)
    expect(p.locator("#player")).to_contain_text("Запуск заблокирован")
    assert not p.locator(".standalone-view, #player iframe").count()
    logout(p)
    archive["shared"] = False
    for case in ("changed", "expired", "stall", "timeout"):
        mode["state"] = "ok"
        sign_in(p, direct=False)
        launch = p.locator(".standalone-view button").first
        expect(launch).to_be_enabled()
        mode["state"] = case
        archive["shared"] = case == "changed"
        if case == "timeout":
            p.clock.install()
        launch.click()
        if case == "changed":
            expect(p.locator("#player")).to_contain_text("изменились")
            archive["shared"] = False
        elif case == "expired":
            expect(p.locator("#setup")).to_be_visible()
            assert not p.locator("#player *").count()
            continue
        elif case == "stall":
            for _ in range(100):
                if stalled:
                    break
                p.wait_for_timeout(20)
            assert stalled
        else:
            expect(p.locator("iframe.standalone-frame")).to_be_attached()
            p.clock.fast_forward(11000)
            expect(p.locator("#player")).to_contain_text("Не удалось открыть документ")
        assert len(p.frames) == 1
        logout(p)
        if stalled:
            stalled.pop().abort()
            p.wait_for_load_state("networkidle")
            assert not p.locator("#player *").count()
    assert not errors and not unexpected, (errors, unexpected)
    p.context.close()


def bookmark(browser):
    p, mode, _, checks, unexpected, errors, stalled = gallery(browser, 390)
    # Hold the Google response to exercise cancellation and duplicate callbacks.
    p.route("https://accounts.google.com/gsi/client", lambda r: r.fulfill(
        body=GIS.replace("opts.callback(", "window.finishLogin=()=>opts.callback("),
        content_type="application/javascript"))
    p.goto(URL, wait_until="networkidle")
    launch = p.get_by_role("button", name="Войти через Google и открыть атлас", exact=True)
    expect(launch).to_be_visible()
    expect(p.locator("#setupTitle")).to_have_text("Вход в атлас")
    expect(p.locator("#atlasPrompt")).to_contain_text("JavaScript")
    expect(p.locator("#login")).to_be_hidden()
    p.evaluate("document.getElementById('login').click()")
    launch.evaluate("b=>b.click()")
    assert p.evaluate("!window.finishLogin") and not checks
    launch.click()
    expect(launch).to_be_disabled()
    p.click("#cancelAtlas")
    p.evaluate("finishLogin()")
    expect(p.locator("#login")).to_be_visible()
    expect(p.locator("#setupTitle")).to_have_text("Вход в галерею")
    assert not checks and len(p.frames) == 1
    sign_in(p)
    p.evaluate("() => {window.oldLogin=finishLogin}")
    assert not checks and launch.is_disabled()
    p.evaluate("location.hash='#atlas=otherFile0001&root=folder000001'")
    expect(launch).to_be_enabled()
    p.evaluate("oldLogin()")
    assert not checks and len(p.frames) == 1
    sign_in(p)
    p.evaluate("finishLogin();finishLogin()")
    open_document(p, direct=True)
    assert checks == ["archive", "archive"]
    assert p.evaluate("!localStorage.length && !sessionStorage.length && !location.hash")
    p.click("#closePreview")
    expect(p.locator("#setup")).to_be_visible()
    p.evaluate("finishLogin()")
    assert not p.locator("#player *").count() and not p.evaluate("history.state")
    for failure in ("replaced", "expired", "stall"):
        checks.clear()
        mode.update(state="ok", second=failure)
        sign_in(p)
        p.evaluate("() => {void finishLogin()}")
        if failure == "replaced":
            expect(p.locator("#player")).to_contain_text("изменились")
        elif failure == "expired":
            expect(p.locator("#status")).to_contain_text("expired")
        else:
            expect(p.locator("#player")).to_contain_text("Повторная проверка")
            for _ in range(100):
                if stalled:
                    break
                p.wait_for_timeout(20)
            assert stalled
        assert checks == ["archive", "archive"] and len(p.frames) == 1
        if failure != "expired":
            logout(p)
        if stalled:
            stalled.pop().abort()
            p.wait_for_load_state("networkidle")
            assert len(p.frames) == 1 and not p.locator("#player *").count()
    assert not errors and not unexpected, (errors, unexpected)
    p.context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            for width in (1440, 390, 320):
                run(browser, width)
                print("PASS Chromium", browser.version, width, "opt-in, isolation, fullscreen, direct, card, reload, logout")
            reject(browser)
            print("PASS private archive, access change, token expiry, interrupted check, timeout")
            bookmark(browser)
            print("PASS explicit bookmark login, cancellation, stale response, second verification and sign-out")
            tiles(browser)
            print("PASS private tile channel, lazy range and expiry")
        finally:
            browser.close()
