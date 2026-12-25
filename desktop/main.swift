import Cocoa
import WebKit
import CryptoKit
import JavaScriptCore
import PDFKit
import UniformTypeIdentifiers

typealias Dict = [String:Any]
let fm = FileManager.default
let args = CommandLine.arguments
let checking = args.count == 4 && args[1] == "--verify"
let output = checking ? URL(fileURLWithPath:args[3],isDirectory:true) : fm.temporaryDirectory
let magic = Data("AISTWIN1".utf8)
struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message:String){errorDescription=message}
}
func digest(_ url:URL) throws -> String {
    let file = try FileHandle(forReadingFrom:url)
    defer {try? file.close()}
    var hash = SHA256()
    while let bytes = try file.read(upToCount: 1024*1024), !bytes.isEmpty {hash.update(data:bytes)}
    return hash.finalize().map{String(format:"%02x",$0)}.joined()
}
struct Model {
    let mesh:Data
    var meta:Dict
    func save(_ url:URL, _ changes:String, _ selected:Int, _ studio:String="") throws {
        guard url.pathExtension.lowercased()=="aistwin" else {throw Failure("只能保存 .aistwin 文件")}
        let header = try JSONSerialization.data(withJSONObject:[
            "source":meta["source"] as? String ?? "", "selected":selected, "changes":changes, "studio":studio
        ])
        guard header.count <= 32<<20 else {throw Failure("修改记录超过 32 MB")}
        var blob=magic
        var len=UInt32(header.count).littleEndian
        blob.append(Data(bytes:&len,count:4));blob.append(header);blob.append(mesh)
        try blob.write(to:url,options:.atomic)
    }
    static func project(_ url:URL) throws -> Model {
        let ext=url.pathExtension.lowercased()
        let info=try url.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey])
        guard info.isRegularFile==true else {throw Failure("请选择本地文件")}
        if ext=="aistwin" {
            guard (info.fileSize ?? 0)<=96<<20 else {throw Failure("项目超过读取限制")}
            let bytes=try Data(contentsOf:url)
            guard bytes.count>12, bytes.starts(with:magic) else {throw Failure("项目格式不正确")}
            let n=Int(bytes.withUnsafeBytes{$0.loadUnaligned(fromByteOffset:8,as:UInt32.self)})
            guard n<=32<<20,12+n<bytes.count,
                  let meta=try JSONSerialization.jsonObject(with:bytes.subdata(in:12..<12+n)) as? Dict,
                  meta["changes"] is String,meta["source"] is String,meta["selected"] is Int
            else {throw Failure("项目头无效")}
            return Model(mesh:bytes.subdata(in:12+n..<bytes.count),meta:meta)
        }
        throw Failure("请选择 NWD 或 .aistwin")
    }
}

// Headings, lists, bold text and simple tables from the model's Markdown.
func wordText(_ markdown:String)->NSAttributedString{
    let out=NSMutableAttributedString()
    func font(_ size:CGFloat,_ bold:Bool)->NSFont{
        let base=NSFont(name:"PingFang SC",size:size) ?? .systemFont(ofSize:size)
        return bold ? NSFont(name:"PingFangSC-Semibold",size:size) ?? NSFontManager.shared.convert(base,toHaveTrait:.boldFontMask) : base
    }
    for raw in markdown.components(separatedBy:"\n"){
        var line=raw.trimmingCharacters(in:.whitespaces),size:CGFloat=11.5,bold=false
        let style=NSMutableParagraphStyle();style.lineSpacing=4;style.paragraphSpacing=6
        if line.hasPrefix("|"),line.allSatisfy({"|-: ".contains($0)}){continue}
        if let mark=line.range(of:"^#{1,4} +",options:.regularExpression){
            size=[20,15,13,12][min(3,line[mark].filter{$0=="#"}.count-1)];bold=true
            line.removeSubrange(mark);style.paragraphSpacingBefore=8
        }else if let mark=line.range(of:"^[-*] +",options:.regularExpression){
            line.replaceSubrange(mark,with:"•  ");style.headIndent=16
        }else if line.hasPrefix("|"){
            line=line.trimmingCharacters(in:CharacterSet(charactersIn:"|")).components(separatedBy:"|").map{$0.trimmingCharacters(in:.whitespaces)}.joined(separator:"\t")
        }
        for (i,piece) in line.components(separatedBy:"**").enumerated() where !piece.isEmpty{
            out.append(NSAttributedString(string:piece.replacingOccurrences(of:"`",with:""),attributes:[.font:font(size,bold || i%2==1),.paragraphStyle:style]))
        }
        out.append(NSAttributedString(string:"\n",attributes:[.font:font(size,bold),.paragraphStyle:style]))
    }
    return out
}
final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for:window){result in completionHandler(result == .OK ? panel.urls : nil)}
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.targetFrame?.isMainFrame == true {
            decisionHandler(url == Bundle.main.url(forResource:"window",withExtension:"html") ? .allow : .cancel)
        } else {
            decisionHandler(url?.scheme == "about" ? .allow : .cancel)
        }
    }
    var window:NSWindow!
    var web:WKWebView!
    var ready=false,loading=false,dirty=false,studioDirty=false
    var published:URL?
    var exporting:(FileHandle,URL,URL)?
    var pending:URL?
    var model:Model?
    var original:URL?
    var originalHash:String?
    var verifiedOverview:Dict?
    var store:SourceStore?
    let workspace=Workspace()
    let desk=FileDesk()
    var exportRoot:URL?
    let lookup=DispatchQueue(label:"AIsysTwin.properties",qos:.userInitiated)
    @objc func shortcut(_ sender:NSMenuItem){
        if let button=sender.representedObject as? String{emit("shortcut",button)}
    }
    func applicationDidFinishLaunching(_ notification:Notification) {
        let menu=NSMenu(),app=NSMenu(),edit=NSMenu()
        menu.addItem(withTitle:"AIsysTwin",action:nil,keyEquivalent:"").submenu=app
        app.addItem(withTitle:"退出 AIsysTwin",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        for (title,items) in [("项目",[("新建项目","newProject","n"),("打开文件夹","folder",""),("打开模型","open","o"),("另存项目","save","s"),("发布独立应用","publish","")]),("视图",[("切换主侧栏","leftToggle","b"),("切换辅助侧栏","rightToggle","b"),("厂区视角","home",""),("全景","all","")])] {
            let sub=NSMenu(title:title);menu.addItem(withTitle:title,action:nil,keyEquivalent:"").submenu=sub
            for (name,key,shortcutKey) in items{
                let item=sub.addItem(withTitle:name,action:#selector(shortcut(_:)),keyEquivalent:shortcutKey)
                item.target=self;item.representedObject=key
                if key=="rightToggle"{item.keyEquivalentModifierMask=[.command,.option]}
            }
        }
        menu.addItem(withTitle:"编辑",action:nil,keyEquivalent:"").submenu=edit
        for (s,key,op) in [("拷贝","c","copy:"),("粘贴","v","paste:"),("剪切","x","cut:"),("全选","a","selectAll:")] {
            edit.addItem(withTitle:s,action:NSSelectorFromString(op),keyEquivalent:key)
        }
        NSApp.mainMenu=menu
        let config=WKWebViewConfiguration()
        config.userContentController.add(self,name:"host")
        web=WKWebView(frame:.zero,configuration:config);web.navigationDelegate=self;web.uiDelegate=self
        window=NSWindow(contentRect:NSRect(x:0,y:0,width:1370,height:850),
            styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        window.appearance=NSAppearance(named:.darkAqua)
        window.delegate=self;window.title="AIsysTwin";window.minSize=NSSize(width:960,height:650)
        window.contentView=web;window.center();window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        if checking {
            pending=URL(fileURLWithPath:args[2])
            DispatchQueue.main.asyncAfter(deadline:.now()+160){self.stop("验证超时")}
        } else if args.count==2 && !args[1].hasPrefix("-"){pending=URL(fileURLWithPath:args[1])}
        let html=Bundle.main.url(forResource:"window",withExtension:"html")!
        web.loadFileURL(html,allowingReadAccessTo:html)
    }
    func applicationWillTerminate(_ notification:Notification){stopCopilot();store?.close()}
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func canDiscard(closing:Bool=false)->Bool{
        if checking || (!dirty && !(closing && studioDirty)){return true}
        let alert=NSAlert()
        alert.messageText="当前修改尚未另存，要放弃这些修改吗？"
        alert.addButton(withTitle:"取消");alert.addButton(withTitle:"放弃修改")
        return alert.runModal() == .alertSecondButtonReturn
    }
    func windowShouldClose(_ sender:NSWindow)->Bool{
        guard canDiscard(closing:true) else{return false}
        dirty=false;studioDirty=false;return true
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply{
        canDiscard(closing:true) ? .terminateNow : .terminateCancel
    }
    func application(_ application:NSApplication,open urls:[URL]){
        if let url=urls.first,canDiscard() {
            if ready {load(url)} else {pending=url}
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView){stop("渲染进程意外结束")}
    func stop(_ message:String){
        if checking {store?.close();FileHandle.standardError.write(Data((message+"\n").utf8));exit(1)}
        loading=false
        emit("error",message)
    }
    func emit(_ action:String,_ value:Any,then:(()->Void)?=nil) {
        web.callAsyncJavaScript("window.receive(action, msg)",arguments:["action":action,"msg":value],
                                in:nil,in:.page){result in
            switch result {
            case .failure(let err):
                if checking {self.stop(err.localizedDescription)}
                else {NSLog("%@",err.localizedDescription)}
            case .success: then?()
            }
        }
    }
    func transfer(_ doc:Model,_ offset:Int){
        if offset>=doc.mesh.count {
            model=doc;loading=false;dirty=false;emit("done",doc.meta);return
        }
        let end=min(offset+2*1024*1024,doc.mesh.count)
        emit("chunk",["offset":offset,"text":doc.mesh.subdata(in:offset..<end).base64EncodedString()]){
            self.transfer(doc,end)
        }
    }
    func load(_ url:URL,focus:Int = -1,expected:String? = nil,page:Int=0,target:Int = -1,carry:String?=nil){
        guard !loading else{return}
        loading=true
        let current=store
        emit("busy","正在读取本机模型、校验曲面并生成轻量层…")
        DispatchQueue.global(qos:.userInitiated).async {
            do {
                var doc:Model
                let session:SourceStore?
                if ["nwd","ifc"].contains(url.pathExtension.lowercased()){
                    let active:SourceStore
                    if let current,expected==current.hash,current.url==url {active=current}
                    else {active=try SourceStore(url,expected:expected)}
                    session=active
                    let chunk=target>=0 ? active.pageFor(target) : page
                    if target>=0 && chunk==0{throw Failure("该片段没有可显示曲面")}
                    doc=try active.read(page:chunk,focus:focus)
                    if target>=0{doc.meta["selected"]=target}
                    if let carry{doc.meta["changes"]=carry;doc.meta["carry"]=true}
                }else{
                    doc=try Model.project(url)
                    session=(doc.meta["source"] as? String)==current?.hash ? current : nil
                }
                doc.meta["pages"]=session?.pages ?? 0
                doc.meta["nodes"]=session?.attributes ?? 0
                doc.meta["warning"]=session?.warning ?? ""
                doc.meta["name"]=url.lastPathComponent
                doc.meta["focus"]=focus
                doc.meta["reopen"]=url.pathExtension.lowercased()=="aistwin"
                let loaded=doc
                DispatchQueue.main.async {
                    self.store=session
                    self.original=session?.url;self.originalHash=session?.hash
                    if ["nwd","ifc"].contains(url.pathExtension.lowercased()) {
                        self.original=url;self.originalHash=loaded.meta["source"] as? String
                    }
                    self.emit("begin",["length":loaded.mesh.count,"check":checking]){self.transfer(loaded,0)}
                }
            }catch{DispatchQueue.main.async{self.stop(error.localizedDescription)}}
        }
    }
    func reloadLayer(_ msg:Dict){
        guard !loading,let hash=model?.meta["source"] as? String,let focus=msg["focus"] as? Int else{return}
        let page=msg["page"] as? Int ?? 0,target=msg["target"] as? Int ?? -1
        let carry=msg["changes"] as? String
        if hash==originalHash,let url=original{load(url,focus:focus,expected:hash,page:page,target:target,carry:carry);return}
        let panel=NSOpenPanel()
        panel.message="请选择对应的原始 NWD 或 IFC 以加载细节；将校验原件指纹。"
        panel.allowedContentTypes=["nwd","ifc"].compactMap{UTType(filenameExtension:$0)}
        panel.beginSheetModal(for:window){result in
            if result == .OK,let url=panel.url{self.load(url,focus:focus,expected:hash,page:page,target:target,carry:carry)}
        }
    }
    func choose(csv:Bool){
        let panel=NSOpenPanel()
        panel.allowedContentTypes=(csv ? ["csv"]:["nwd","ifc","aistwin"]).compactMap{UTType(filenameExtension:$0)}
        panel.beginSheetModal(for:window){result in
            guard result == .OK,let url=panel.url else{return}
            if csv {
                do{
                    guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0)<=2<<20 else {throw Failure("CSV 不能超过 2 MB")}
                    self.emit("csv",try String(contentsOf:url,encoding:.utf8))
                }catch{self.stop(error.localizedDescription)}
            }else{self.load(url)}
        }
    }
    func save(_ msg:Dict){
        guard let doc=model,let edits=msg["changes"] as? String,let id=msg["selected"] as? Int else{return}
        func write(_ url:URL){
            do{
                try doc.save(url,edits,id,msg["studio"] as? String ?? "")
                if checking {load(url)} else {dirty=false;emit("saved",url.lastPathComponent)}
            }catch{stop(error.localizedDescription)}
        }
        if checking {write(output.appendingPathComponent("验收副本.aistwin"));return}
        #if ACCEPTANCE
        write(driver.output.appendingPathComponent("project.aistwin"));return
        #else
        let panel=NSSavePanel();panel.nameFieldStringValue="空间模型.aistwin";panel.directoryURL=workspace.directory
        panel.allowedContentTypes=[UTType(filenameExtension:"aistwin")!]
        panel.beginSheetModal(for:window){if $0 == .OK,let url=panel.url{write(url)}}
        #endif
    }
    // Request / reply bridge for the viewer. Paths are always chosen by the user.
    func call(_ msg:Dict){
        guard let rid=msg["rid"] as? Int,let method=msg["method"] as? String else{return}
        let store=self.store
        func finish(_ value:Any){DispatchQueue.main.async{self.emit("reply",["rid":rid,"result":value])}}
        func refuse(_ text:String){DispatchQueue.main.async{self.emit("reply",["rid":rid,"error":text])}}
        if desk.handle(method,msg,host:self,finish:finish,refuse:refuse){return}
        switch method {
        case "snapshot":
            let config=WKSnapshotConfiguration()
            if let x=msg["x"] as? Double,let y=msg["y"] as? Double,let w=msg["w"] as? Double,let h=msg["h"] as? Double,w>1,h>1{
                config.rect=CGRect(x:x,y:y,width:w,height:h)
            }
            config.snapshotWidth=NSNumber(value:min(msg["width"] as? Double ?? 1280,1600))
            web.takeSnapshot(with:config){image,error in
                guard let data=image?.tiffRepresentation,let map=NSBitmapImageRep(data:data),
                      let jpeg=map.representation(using:.jpeg,properties:[.compressionFactor:0.72])
                else{refuse(error?.localizedDescription ?? "无法截取画面");return}
                finish(jpeg.base64EncodedString())
            }
        case "syntax":
            // Parse only. WebKit hides script errors raised inside an opaque-origin sandbox.
            let context=JSContext()!,source=JSStringCreateWithUTF8CString(msg["source"] as? String ?? "")
            defer{JSStringRelease(source)}
            var problem:JSValueRef?
            if JSCheckScriptSyntax(context.jsGlobalContextRef,source,nil,1,&problem){finish("")}
            else{
                let value=problem.flatMap{JSValue(jsValueRef:$0,in:context)}
                finish("\(value?.toString() ?? "语法错误") · 脚本第 \(value?.objectForKeyedSubscript("line")?.toInt32() ?? 0) 行")
            }
        case "blank":
            // A project without a source file: the mesh is an empty placeholder.
            guard !loading,let data=Data(base64Encoded:msg["mesh"] as? String ?? ""),data.count>72 else{refuse("无法新建项目");return}
            if msg["discard"] as? Bool != true,!canDiscard(){refuse("已取消");return}
            self.store=nil;self.original=nil;self.originalHash=nil
            let doc=Model(mesh:data,meta:["changes":"{}","selected":-1,"source":"","page":0,"pages":0,"nodes":0,"warning":"","focus":-1,"reopen":false,"name":msg["name"] as? String ?? "新项目","studio":msg["studio"] as? String ?? ""])
            loading=true;emit("busy","正在新建项目…");finish(true)
            emit("begin",["length":doc.mesh.count,"check":false]){self.transfer(doc,0)}
        case "pdf":
            lookup.async{
                guard let data=Data(base64Encoded:msg["data"] as? String ?? ""),let pdf=PDFDocument(data:data) else{refuse("无法读取这个 PDF");return}
                if pdf.isLocked{refuse("PDF 有密码，请先解除");return}
                var pages=[String](),text=""
                for i in 0..<pdf.pageCount{
                    guard let page=pdf.page(at:i) else{continue}
                    if text.utf16.count<12000{text+=(page.string ?? "")+"\n"}
                    if i<4{
                        let box=page.bounds(for:.cropBox),turned=page.rotation%180 != 0,w=turned ? box.height : box.width,h=turned ? box.width : box.height,k=1900/max(w,h,1)
                        let image=page.thumbnail(of:CGSize(width:w*k,height:h*k),for:.cropBox)
                        if let tiff=image.tiffRepresentation,let map=NSBitmapImageRep(data:tiff),let jpeg=map.representation(using:.jpeg,properties:[.compressionFactor:0.8]){pages.append(jpeg.base64EncodedString())}
                    }
                }
                finish(["pages":pages,"count":pdf.pageCount,"text":String(text.prefix(12000))])
            }
        case "exportBegin":
            let ext=msg["ext"] as? String ?? "",name=(msg["name"] as? String ?? "模型").replacingOccurrences(of:"/",with:"-")
            let inside=msg["folder"] as? Bool==true
            guard ["ifc","glb"].contains(ext) || (inside && ["bat","ps1","txt"].contains(ext)) else{refuse("不支持的格式");return}
            func begin(_ url:URL){
                let temp=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString+"."+ext)
                fm.createFile(atPath:temp.path,contents:nil)
                guard let file=try? FileHandle(forWritingTo:temp) else{refuse("无法写入文件");return}
                exporting=(file,temp,url);finish(url.lastPathComponent)
            }
            if inside{
                guard let exportRoot else{refuse("导出已中断");return}
                begin(exportRoot.appendingPathComponent(name+"."+ext));return
            }
            #if ACCEPTANCE
            begin(driver.output.appendingPathComponent(name+"."+ext))
            #else
            let panel=NSSavePanel();panel.directoryURL=workspace.directory;panel.nameFieldStringValue=name+"."+ext
            if let type=UTType(filenameExtension:ext){panel.allowedContentTypes=[type]}
            panel.beginSheetModal(for:window){result in if result == .OK,let url=panel.url{begin(url)}else{refuse("已取消导出")}}
            #endif
        case "exportChunk":
            guard let (file,_,_)=exporting else{refuse("导出已中断");return}
            let data=(msg["text"] as? String).map{Data($0.utf8)} ?? Data(base64Encoded:msg["data"] as? String ?? "") ?? Data()
            do{try file.write(contentsOf:data);finish(true)}catch{refuse(error.localizedDescription)}
        case "exportEnd":
            guard let (file,temp,url)=exporting else{refuse("导出已中断");return}
            exporting=nil
            do{
                try file.close()
                if msg["cancel"] as? Bool==true{try? fm.removeItem(at:temp);finish(0);return}
                if fm.fileExists(atPath:url.path){try fm.removeItem(at:url)}
                try fm.moveItem(at:temp,to:url);published=exportRoot ?? url
                finish(try fm.attributesOfItem(atPath:url.path)[.size] as? Int ?? 0)
            }catch{refuse(error.localizedDescription)}
        case "exportFolder":
            let name=(msg["name"] as? String ?? "模型").replacingOccurrences(of:"/",with:"-")
            func make(_ url:URL){
                do{
                    guard !fm.fileExists(atPath:url.path) else{throw Failure("已有同名文件夹，请换一个名称")}
                    try fm.createDirectory(at:url,withIntermediateDirectories:false);exportRoot=url
                    let free=try? url.resourceValues(forKeys:[.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage
                    finish(["name":url.lastPathComponent,"free":Int(free ?? 0)])
                }catch{refuse(error.localizedDescription)}
            }
            #if ACCEPTANCE
            make(driver.output.appendingPathComponent(name))
            #else
            let panel=NSSavePanel();panel.directoryURL=workspace.directory;panel.nameFieldStringValue=name;panel.message="将新建一个文件夹存放导出的文件"
            panel.beginSheetModal(for:window){result in if result == .OK,let url=panel.url{make(url)}else{refuse("已取消导出")}}
            #endif
        case "exportFolderEnd":
            guard let made=exportRoot else{finish(false);return}
            exportRoot=nil
            // Only the folder created a moment ago is removed.
            if msg["cancel"] as? Bool==true{try? fm.removeItem(at:made)}else{published=made}
            finish(true)
        case "publish":publishPage(msg,finish,refuse)
        case "reveal":
            if let published{NSWorkspace.shared.activateFileViewerSelecting([published])}
            finish(true)
        case "browse":
            if let published{NSWorkspace.shared.open(published.hasDirectoryPath || fm.fileExists(atPath:published.appendingPathComponent("启动网站.command").path) ? published.appendingPathComponent("启动网站.command") : published)}
            finish(true)
        default:
            guard let store else{refuse("当前打开的是项目副本，没有完整索引。请先打开原始 NWD 或 IFC，再查询构件。");return}
            lookup.async{
                do{
                    switch method {
                    case "find":finish(store.find(msg["query"] as? String ?? "",limit:min(msg["limit"] as? Int ?? 20,40)))
                    case "node":
                        let node=msg["node"] as? Int ?? -1
                        var item=store.brief(node)
                        guard !item.isEmpty else{refuse("节点不存在");return}
                        item["children"]=store.children(node,limit:40)
                        item["fragments"]=store.fragments(node,limit:min(msg["limit"] as? Int ?? 5000,40000))
                        item["place"]=try store.bounds(node:node)
                        finish(item)
                    case "names":
                        // Names and facts for many nodes at once, used by export.
                        finish((msg["nodes"] as? [Int] ?? []).map{node->Dict in
                            let row=store.fields(node);guard row.count>=5 else{return [:]}
                            return ["node":node,"name":row[2],"kind":row[3],"facts":row[4],"parent":store.fields(Int(row[1]) ?? -1).dropFirst(2).first ?? ""]
                        })
                    case "instances":
                        // Every separate object that carries exactly this name, with its position.
                        let items=try store.instances(msg["name"] as? String ?? "",limit:150).map{node->Dict in
                            var item=store.brief(node);item["place"]=try store.bounds(node:node);return item
                        }
                        finish(items)
                    case "fragment":finish(try store.bounds(node:0,fragment:msg["id"] as? Int ?? -1))
                    default:refuse("未知请求")
                    }
                }catch{refuse(error.localizedDescription)}
            }
        }
    }
    func publishPage(_ msg:Dict,_ finish:@escaping (Any)->Void,_ refuse:@escaping (String)->Void){
        guard let edits=msg["changes"] as? String,let studio=msg["studio"] as? String else{refuse("发布内容无效");return}
        let site=msg["format"] as? String=="site",id=msg["selected"] as? Int ?? -1
        let title=msg["title"] as? String ?? "AIsysTwin",doc=model,store=self.store
        func write(_ url:URL){
            emit("notice",site ? "正在切分模型并生成网站…" : "正在生成网页…")
            lookup.async{
                do{
                    var result:Dict=["name":url.lastPathComponent]
                    if site{result.merge(try publishSite(doc,store:store,changes:edits,studio:studio,title:title,selected:id,url:url)){$1}}
                    else{try publish(doc,changes:edits,selected:id,url:url,studio:studio,title:title)}
                    let bytes=try fm.subpathsOfDirectory(atPath:url.path).reduce(0){
                        $0+((try? fm.attributesOfItem(atPath:url.appendingPathComponent($1).path)[.size] as? Int) ?? 0)
                    }
                    result["bytes"]=site ? bytes : try fm.attributesOfItem(atPath:url.path)[.size] as? Int ?? 0
                    let value=result
                    DispatchQueue.main.async{self.published=url;finish(value)}
                }catch{refuse(error.localizedDescription)}
            }
        }
        #if ACCEPTANCE
        write(driver.output.appendingPathComponent(site ? "site" : "published.html"))
        #else
        let panel=NSSavePanel()
        panel.directoryURL=workspace.directory
        if !site{panel.allowedContentTypes=[.html]}
        panel.nameFieldStringValue=title.replacingOccurrences(of:"/",with:"-")+(site ? "-网站" : ".html")
        panel.message="将包含真实模型几何、传感器和应用，不含对话记录。分享前请确认允许公开。"
        panel.beginSheetModal(for:window){result in
            if result == .OK,let url=panel.url{write(url)}else{refuse("已取消发布")}
        }
        #endif
    }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage){
        guard message.frameInfo.isMainFrame,let msg=message.body as? Dict,let action=msg["action"] as? String else{return}
        let reply:(String,Any)->Void={self.emit($0,$1)}
        if action.hasPrefix("ai:"){handleCopilot(msg,emit:reply);return}
        if action.hasPrefix("feed:"){handleFeed(msg,emit:reply);return}
        if action.hasPrefix("twin:"){handleTwin(msg,emit:reply);return}
        switch action {
        case "call":call(msg)
        case "studio:dirty":studioDirty=msg["dirty"] as? Bool == true
        case "studio:export":
            guard let kind=msg["kind"] as? String,["html","json","txt","docx","csv","md"].contains(kind),
                  let type=UTType(filenameExtension:kind),
                  let text=msg["text"] as? String,!text.isEmpty,text.utf8.count<=12000000
            else {reply("notice","导出内容为空、过大或格式无效。");return}
            let panel=NSSavePanel()
            panel.directoryURL=workspace.directory
            panel.allowedContentTypes=[type]
            panel.nameFieldStringValue=(msg["name"] as? String).map{$0.replacingOccurrences(of:"/",with:"-")+"."+kind} ?? "AIsysTwin-Studio."+kind
            panel.message=kind=="html" ? "仅发布当前应用，可能含生成的脚本与数据。分享前请核对源码。" : "请妥善保管，内容未加密。"
            panel.beginSheetModal(for:window){result in
                if result == .OK,let url=panel.url{
                    do{
                        if kind=="docx" {
                            let content=wordText(text)
                            let data=try content.data(from:NSRange(location:0,length:content.length),
                                documentAttributes:[.documentType:NSAttributedString.DocumentType.officeOpenXML])
                            try data.write(to:url,options:.atomic)
                        }else{try text.write(to:url,atomically:true,encoding:.utf8)}
                        if kind=="json"{self.studioDirty=false}
                        reply("notice","已导出："+url.lastPathComponent)
                    }
                    catch{self.stop(error.localizedDescription)}
                }
            }
        case "ready":
            #if ACCEPTANCE
            driver.start(self)
            #endif
            if checking{workspace.openRoot(output,reply:reply)}
            ready=true;if let url=pending {pending=nil;load(url)}
        case "open":if canDiscard(){choose(csv:false)}
        case "dirty":dirty=true
        case "save": if !loading{save(msg)}
        case "layer":reloadLayer(msg)
        case "folder","newProject":workspace.choose(window:window,create:action=="newProject",reply:reply)
        case "list":workspace.list(msg["token"] as? String ?? "root",reply:reply)
        case "file":
            if let url=workspace.resolve(msg["token"] as? String ?? ""),["nwd","ifc","aistwin"].contains(url.pathExtension.lowercased()),canDiscard(){load(url)}
        case "info":
            if let store,let seq=msg["seq"] as? Int{
                var info=store.info(seq)
                info["page"]=store.pageFor(msg["id"] as? Int ?? -1)
                emit("info",info)
            }
        case "search":
            if let store,let query=msg["query"] as? String{
                let from=msg["from"] as? Int ?? 0
                lookup.async {
                    var results=store.search(query,from:from);results["query"]=query
                    let payload=results
                    DispatchQueue.main.async{if self.store===store{self.emit("results",payload)}}
                }
            }
        case "csv":choose(csv:true)
        case "failed":if checking{stop(msg["message"] as? String ?? "验证失败")}
        case "verified":
            guard checking,let original=original,let doc=model,let png=Data(base64Encoded:msg["png"] as? String ?? "") else{return}
            do{
                var report=msg;report.removeValue(forKey:"png")
                let hash=try digest(original)
                guard hash==doc.meta["source"] as? String else {throw Failure("原件校验失败")}
                report["sha256"]=hash;report["app"]=Bundle.main.bundlePath;report["source"]=original.lastPathComponent
                report["previewBytes"]=doc.mesh.count;report["processOptimization"]="not verified: no operating history"
                report["pages"]=store?.pages ?? 0;report["nodes"]=store?.attributes ?? 0
                if verifiedOverview == nil,let focus=msg["selected"] as? Int {
                    if let seq=msg["seq"] as? Int,let store{
                        report["properties"]=store.info(seq)
                        report["selectedPage"]=store.pageFor(focus)
                        guard store.pageFor(focus)==msg["checkedPage"] as? Int else{throw Failure("分块复核失败")}
                        if let name=store.info(seq)["name"] as? String,!name.isEmpty{
                            let matches=store.search(name,from:seq)["items"] as? [Dict]
                            guard matches?.first?["seq"] as? Int == seq else{throw Failure("属性检索复核失败")}
                            report["searchVerified"]=true
                        }
                    }
                    try publish(doc,changes:doc.meta["changes"] as? String ?? "{}",selected:focus,url:output.appendingPathComponent("厂区浏览.html"))
                    if let section=Data(base64Encoded:msg["section"] as? String ?? ""){
                        try section.write(to:output.appendingPathComponent("厂区剖切.png"),options:.atomic)
                        report.removeValue(forKey:"section")
                    }
                    try png.write(to:output.appendingPathComponent("三维验收.png"),options:.atomic)
                    workspace.openRoot(output,reply:reply)
                    verifiedOverview=report
                    web.takeSnapshot(with:nil){image,_ in
                        if let data=image?.tiffRepresentation,let png=NSBitmapImageRep(data:data)?.representation(using:.png,properties:[:]){
                            try? png.write(to:output.appendingPathComponent("工作台.png"))
                        }
                        self.load(original,focus:focus,expected:hash)
                    }
                    return
                }
                try png.write(to:output.appendingPathComponent("局部剖切.png"),options:.atomic)
                try doc.save(output.appendingPathComponent("局部精细层.aistwin"),"{}",msg["selected"] as? Int ?? -1)
                let detail=report
                report=verifiedOverview ?? [:]
                report["localDetail"]=detail
                let result=try JSONSerialization.data(withJSONObject:report,options:[.prettyPrinted,.sortedKeys])
                try result.write(to:output.appendingPathComponent("验收.json"),options:.atomic)
                store?.close();print("AIsysTwin verified");exit(0)
            }catch{stop(error.localizedDescription)}
        default:break
        }
    }
}
signal(SIGPIPE,SIG_IGN)
let host=Host()
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.delegate=host
NSApplication.shared.run()
