"""Check a locally generated viewer with networking disabled. Requires Playwright."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
    tab = browser.new_page(offline=True, viewport={"width": 1280, "height": 800})
    errors = []
    tab.on("pageerror", lambda err: errors.append(str(err)))
    tab.goto(Path(sys.argv[1]).resolve().as_uri(), timeout=90000)
    assert not errors, errors
    assert tab.locator("canvas").is_visible(), tab.locator("#notice").inner_text()
    assert not tab.locator("#save").is_visible()
    assert not tab.locator("#command").is_visible()
    tab.locator("#clip").evaluate("e => { e.value=60; e.dispatchEvent(new Event('input')) }")
    tab.locator("#all").click()
    tab.locator("#home").click()
    assert not errors, errors
    print("Offline WebGL OK:", tab.locator("#mode").inner_text(),tab.locator("#detail").inner_text())
    browser.close()
