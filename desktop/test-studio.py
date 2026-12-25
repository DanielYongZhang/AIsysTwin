"""Drive the packaged interface with a mock native bridge. No Copilot account needed."""
from pathlib import Path
from playwright.sync_api import sync_playwright

page = Path(__file__).resolve().parent / "build/stage/AIsysTwin.app/Contents/Resources/window.html"
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    tab = browser.new_context(offline=True, viewport={"width": 1370, "height": 850}).new_page()
    tab.set_default_timeout(5000)
    errors = []
    tab.on("pageerror", lambda err: errors.append(str(err)))
    # The bridge answers screenshots and syntax checks the way the native host does.
    tab.add_init_script("""window.sent=[];const px='/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z';
      window.webkit={messageHandlers:{host:{postMessage:m=>{sent.push(m);
        if(m.action==='call')setTimeout(()=>receive('reply',m.method==='snapshot'?{rid:m.rid,result:px}:m.method==='syntax'?{rid:m.rid,result:''}:m.method==='fileRead'?{rid:m.rid,result:{size:atob(px).length,data:px}}:m.method==='files'?{rid:m.rid,result:{open:true,root:'P',items:[{token:'/P/图/平面.jpg',name:'平面.jpg',path:'图/平面.jpg',size:9}]}}:{rid:m.rid,error:'no'}));}}}}""")
    tab.goto(page.as_uri())
    assert not errors, errors
    assert tab.locator(".tabs button").count() == 2
    event = lambda body: tab.evaluate("(e)=>receive('ai:event',{requestId:sent.filter(m=>/^ai:(run|catalog|login)$/.test(m.action)).at(-1).requestId,...e})", body)
    tab.wait_for_timeout(500)
    assert tab.evaluate("sent.at(-1).action") == "ai:catalog"
    event({"type": "catalog", "signedIn": True, "models": [{"id": "m", "name": "Mock", "vision": True}]}); event({"type": "closed"})
    runs = lambda: tab.evaluate("sent.filter(m=>m.action==='ai:run').length")

    words = tab.locator("#aiPanel textarea")
    words.fill("第一行"); words.press("Shift+Enter"); words.type("第二行")
    assert words.input_value() == "第一行\n第二行" and runs() == 0
    words.press("Enter")
    assert runs() == 0 and tab.get_by_text("同意并发送").is_visible(), "consent comes first"
    tab.get_by_text("同意并发送").click(); tab.wait_for_timeout(300)
    assert runs() == 1 and words.input_value() == "" and tab.locator(".bubble.me").count() == 1
    assert "第二行" in tab.evaluate("sent.at(-1).text")
    words.fill("排队"); words.press("Enter"); assert runs() == 1 and words.input_value() == "排队"
    event({"type": "delta", "text": "**你好**"}); tab.wait_for_timeout(150)
    assert tab.locator(".bubble.ai b").inner_text() == "你好"
    # a tool call builds an app, returns the check, and leaves a card with a thumbnail
    event({"type": "tool", "callId": "1", "name": "write_app", "args": {"title": "看板", "html": "<!doctype html><html><body><button onclick=\"this.textContent=42\">Test</button></body></html>"}})
    tab.locator(".card img").wait_for(timeout=9000)
    reply = tab.evaluate("sent.filter(m=>m.action==='ai:tool').at(-1)")
    assert reply["result"]["ok"] and reply["result"]["buttons"] == 1 and reply["image"], reply
    frame = tab.frame_locator("#previewApp"); frame.locator("button").click(); assert frame.locator("button").inner_text() == "42"
    # stop
    tab.locator(".send").click(); assert tab.evaluate("sent.at(-1).action") == "ai:stop"
    event({"type": "done", "text": "", "stopped": True}); event({"type": "closed"})
    assert tab.get_by_text("重试").is_visible() and tab.locator(".send").inner_text() == "↑"
    # failure is shown and can be retried
    words.press("Enter"); tab.wait_for_timeout(200); assert runs() == 2
    event({"type": "error", "text": "额度不足"}); event({"type": "closed"})
    assert "额度不足" in tab.locator(".bubble.ai").last.inner_text()
    # drag the sidebar wider, then reset it
    aux = tab.locator("#aux"); grip = tab.locator("[data-grip=aux]").bounding_box(); before = aux.bounding_box()["width"]
    tab.mouse.move(grip["x"] + 2, 400); tab.mouse.down(); tab.mouse.move(grip["x"] - 148, 400, steps=5); tab.mouse.up()
    assert abs(aux.bounding_box()["width"] - before - 150) < 6, aux.bounding_box()
    tab.locator("[data-grip=aux]").dblclick(); assert abs(aux.bounding_box()["width"] - before) < 3
    # manual editing, versions and running
    tab.click("#sourceTab"); tab.fill("#sourceCode", "<h1>Manual</h1>"); tab.click("#compile")
    assert frame.locator("h1").inner_text() == "Manual"
    tab.select_option("#versions", "0"); assert frame.locator("button").inner_text() == "Test"
    tab.click("#play"); assert not aux.is_visible(); tab.keyboard.press("Escape"); assert aux.is_visible()
    # direct page editing with real mouse and keyboard, surviving the page's own re-rendering
    tab.click("#sourceTab"); tab.fill("#sourceCode", """<body><h1>旧标题</h1><main style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><section id="a"><h3>左面板</h3><p>说明 A 很长的一段文字</p></section><section id="b"><h3>右面板</h3><p id="t"></p></section></main>
      <button onclick="twin.scene({highlight:['gate']}).catch(()=>{})">菜单一</button><script>setInterval(()=>{document.querySelector('#a h3').textContent='左面板';document.querySelector('#t').textContent='读数 '+Date.now()%7},200)</script>"""); tab.click("#compile")
    frame.get_by_text("旧标题").wait_for(); tab.click("#editPage"); tab.wait_for_timeout(300)
    for old, new in (("旧标题", "新标题"), ("左面板", "车辆面板")):
        frame.get_by_text(old, exact=True).dblclick(); field = frame.locator("input[data-twin-ui]"); field.fill(new); field.press("Enter"); frame.get_by_text(new, exact=True).wait_for()
    tab.wait_for_timeout(700); assert frame.locator("#a h3").inner_text() == "车辆面板", "the page script must not undo an edit"
    frame.locator("#a p").click(); wide = frame.locator("#a").bounding_box()["width"]
    frame.get_by_text("宽＋").click(); tab.wait_for_timeout(300); assert frame.locator("#a").bounding_box()["width"] > wide * 1.08
    frame.locator("#a p").click(); frame.get_by_text("↓", exact=True).click(); tab.wait_for_timeout(300)
    assert frame.locator("#a").bounding_box()["x"] > frame.locator("#b").bounding_box()["x"], "panels swap places"
    frame.locator("#a p").click(); frame.locator("[data-twin-ui]").get_by_text("隐藏").click(); tab.wait_for_timeout(200); assert not frame.locator("#a").is_visible()
    tab.click("#undoAll"); tab.wait_for_timeout(300); assert frame.locator("#a").is_visible(); tab.click("#redoAll"); tab.wait_for_timeout(300); assert not frame.locator("#a").is_visible(); tab.click("#undoAll")
    frame.get_by_text("菜单一").click(); tab.wait_for_timeout(200); tab.click("#editLink"); assert tab.get_by_text("先打开或生成一个模型").is_visible() and not tab.locator("#linkBox").is_visible(), "no model: say so"
    tab.click("#editPage"); tab.locator("#publish").click(); tab.locator("[data-format=html]").click(); tab.wait_for_timeout(200)
    assert "车辆面板" in tab.evaluate("sent.filter(m=>m.method==='publish').at(-1).studio"), "page edits are published"
    tab.keyboard.press("Escape")
    # project folder: list, preview, add to the conversation, search
    listing = {"token": "root", "root": "/P", "name": "P", "items": [{"token": "/P/图", "folder": True, "name": "图", "size": 0}, {"token": "/P/a.jpg", "folder": False, "name": "a.jpg", "path": "a.jpg", "size": 9}, {"token": "/P/b.dwg", "folder": False, "name": "b.dwg", "path": "b.dwg", "size": 9}, {"token": "/P/c.nwd", "folder": False, "name": "c.nwd", "path": "c.nwd", "size": 9}]}
    tab.evaluate("(m)=>receive('folder',m)", listing); tab.get_by_text("a.jpg", exact=True).click()
    tab.locator("#fileBody img").wait_for(); assert tab.locator("#filePane").is_visible() and not tab.locator("#studio").is_visible()
    tab.locator("#fileBar").get_by_text("加入对话").click(); tab.locator(".chip img").wait_for(); assert "a.jpg" in tab.locator(".chips").inner_text()
    tab.get_by_text("b.dwg", exact=True).click(); assert "PDF" in tab.locator("#fileBody .cannot").inner_text()
    tab.get_by_text("c.nwd", exact=True).click(); assert tab.evaluate("sent.at(-1).action==='file'&&sent.at(-1).token==='/P/c.nwd'")
    tab.fill("#fileFind", "平面"); tab.get_by_text("平面.jpg").wait_for(); tab.fill("#fileFind", ""); tab.click("#fileClose"); assert not tab.locator("#filePane").is_visible()
    tab.locator("#files .file", has_text="a.jpg").drag_to(tab.locator("#transcript")); tab.wait_for_timeout(400); assert tab.locator(".chip img").count() == 2, "drag into the conversation"
    for _ in range(2): tab.locator(".chip button").last.click()
    # self-check: a button that only changes the page is reported, a refused call is shown to the user
    tab.click("#sourceTab"); tab.fill("#sourceCode", "<button onclick=\"document.title=1\">仅页面</button><button onclick=\"twin.device('none').catch(()=>{})\">坏链接</button><button onclick=\"twin.scene({name:'a'})\">场景</button>"); tab.click("#compile")
    frame.get_by_text("坏链接").click(); tab.locator("#linkNotice").wait_for(); assert "none" in tab.locator("#linkNotice").inner_text()
    words.fill("自检"); words.press("Enter"); tab.wait_for_timeout(200)
    event({"type": "tool", "callId": "9", "name": "test_app", "args": {}})
    tab.locator(".card", has_text="联动自检").wait_for(timeout=20000)
    check = tab.evaluate("sent.filter(m=>m.action==='ai:tool').at(-1)")["result"]
    assert check["pageOnly"] == ["仅页面"] and [f["label"] for f in check["failed"]] == ["坏链接"] and check["linked"] == ["场景"], check
    event({"type": "done", "text": "ok"}); event({"type": "closed"})
    # the sandbox cannot reach the host, the network or its parent
    probe = """<body><script>const r=[];try{parent.document.title;r.push('dom')}catch{}try{webkit.messageHandlers.host.postMessage({action:'x'});r.push('host')}catch{}
      fetch('https://example.com').then(()=>r.push('net')).catch(()=>{}).finally(()=>document.body.append('leaks:'+r.join()))</script>"""
    tab.click("#sourceTab"); tab.fill("#sourceCode", probe); tab.click("#compile")
    frame.get_by_text("leaks:").wait_for(); assert "leaks:" == frame.locator("body").inner_text().strip()
    tab.locator("#publish").click(); tab.locator("[data-format=html]").click()
    sent = tab.evaluate("sent.filter(m=>m.method==='publish').at(-1)")
    assert sent["format"] == "html" and "额度不足" not in sent["studio"] and "leaks" in sent["studio"], "chat must stay private"
    assert not errors, errors
    print("Studio: enter, consent, streaming, tools, cards, stop, retry, resize, versions, project files, page editing, undo and redo, link self-check, sandbox and publish OK")
    browser.close()
