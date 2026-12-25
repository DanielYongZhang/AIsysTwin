"""Check a published page and a published site in Chrome. Requires Playwright.
usage: test-published.py page.html [site-folder password-file] [screenshot-folder]"""
import re, subprocess, sys, time, urllib.request, urllib.error
from pathlib import Path
from playwright.sync_api import sync_playwright

page_file = Path(sys.argv[1]).resolve()
site = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else None
shots = Path(sys.argv[4]) if len(sys.argv) > 4 else None

def visit(tab, name):
    """Click through every button of the generated app; no page may raise an error."""
    frame = next(f for f in tab.frames if f.parent_frame)
    frame.wait_for_selector("button")
    clicked = 0
    for label in frame.eval_on_selector_all("button", "l=>l.filter(b=>b.offsetParent).map(b=>b.textContent.trim())"):
        target = frame.get_by_role("button", name=label, exact=True).first
        if target.count() and target.is_visible() and target.is_enabled():
            target.click(timeout=4000); clicked += 1; tab.wait_for_timeout(120)
    if shots: tab.screenshot(path=str(shots / f"{name}.jpg"), type="jpeg", quality=80)
    return clicked

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=["--enable-gpu", "--use-angle=metal"])
    context = browser.new_context(offline=True, viewport={"width": 1440, "height": 860})
    tab = context.new_page(); errors = []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    tab.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    start = time.time(); tab.goto(page_file.as_uri(), timeout=90000)
    tab.wait_for_selector("#stage canvas", state="visible", timeout=60000)
    print("page visible after", round(time.time() - start, 1), "s")
    tab.wait_for_timeout(1500)
    box = tab.locator("#stage").bounding_box(); assert box["width"] > 200 and box["height"] > 120, box
    one = tab.locator("#stage canvas").screenshot(); tab.wait_for_timeout(1500)
    assert one != tab.locator("#stage canvas").screenshot(), "vehicles or values do not move"
    if shots: tab.screenshot(path=str(shots / "page-start.jpg"), type="jpeg", quality=80)
    print("page buttons clicked:", visit(tab, "page-end"))
    text = page_file.read_text(encoding="utf-8")
    assert "127.0.0.1" not in text and "Users/" not in text, "address or path leaked"
    assert not errors, errors
    context.close()

    if site:
        password = re.search(r"密码 (\S+)", Path(sys.argv[3]).read_text()).group(1)
        server = subprocess.Popen(["node", "server.mjs"], cwd=site, env={"PATH": "/usr/bin:/bin:" + str(Path(subprocess.check_output(["which", "node"], text=True).strip()).parent), "PORT": "18188"})
        try:
            base = "http://127.0.0.1:18188/"; time.sleep(1.2)
            for path in ("data/scene.json", "data/overview.bin", "live", "../config.json", "%2e%2e/config.json"):
                try: urllib.request.urlopen(base + path); raise AssertionError("served without login: " + path)
                except urllib.error.HTTPError as e: assert e.code in (400, 401, 403, 404), (path, e.code)
            context = browser.new_context(viewport={"width": 1440, "height": 860}); tab = context.new_page(); errors = []
            tab.on("pageerror", lambda e: errors.append(str(e)))
            tiles = []; tab.on("response", lambda r: tiles.append(r.url) if "/tile-" in r.url else None)
            tab.goto(base); tab.fill("[name=user]", "admin"); tab.fill("[name=password]", "wrong-password"); tab.click("button")
            assert "不正确" in tab.inner_text("body")
            tab.fill("[name=user]", "admin"); tab.fill("[name=password]", password)
            start = time.time(); tab.click("button"); tab.wait_for_selector("#stage canvas", state="visible", timeout=60000)
            print("site visible after", round(time.time() - start, 1), "s, tiles at first:", len(tiles))
            assert context.request.get(base + "%2e%2e/config.json").status in (403, 404)
            assert "18090" not in context.request.get(base + "data/scene.json").text(), "gateway address leaked"
            stage = tab.locator("#stage").bounding_box()
            tab.mouse.move(stage["x"] + stage["width"] * .5, stage["y"] + stage["height"] * .5)
            for _ in range(14): tab.mouse.wheel(0, -240); tab.wait_for_timeout(60)
            tab.wait_for_timeout(6000); print("tiles after zooming in:", len(tiles)); assert tiles or not any(site.rglob("tile-*")), "detail must load when the site has any"
            if shots: tab.screenshot(path=str(shots / "site-zoom.jpg"), type="jpeg", quality=80)
            print("site buttons clicked:", visit(tab, "site-end")); assert not errors, errors
            live = tab.evaluate("()=>new Promise(r=>{const e=new EventSource('live');e.onmessage=m=>{const d=JSON.parse(m.data);if(d.length){e.close();r(d)}};setTimeout(()=>r([]),6000)})")
            print("live values:", [(d["key"], d["value"]) for d in live][:3])
        finally: server.terminate()
    browser.close()
print("Published pages OK")
