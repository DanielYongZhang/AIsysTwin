#if ACCEPTANCE
import Cocoa
import WebKit

// Test builds only: AIsysTwin MODEL SCRIPT.js OUTPUT [attachment...]
// The script drives the real interface; panels are replaced by OUTPUT.
final class Driver {
    let output = URL(fileURLWithPath:args.count>3 ? args[3] : NSTemporaryDirectory(),isDirectory:true)
    func start(_ host: Host) {
        guard args.count>3 else { return }
        try? fm.createDirectory(at:output,withIntermediateDirectories:true)
        var files = [Dict]()
        for path in args.dropFirst(4) {
            let url = URL(fileURLWithPath:path)
            if let data = try? Data(contentsOf:url) { files.append(["name":url.lastPathComponent,"data":data.base64EncodedString()]) }
        }
        host.web.configuration.userContentController.add(Sink(output),name:"driver")
        let script = (try? String(contentsOfFile:args[2],encoding:.utf8)) ?? "throw Error('no script')"
        let body = """
        const log=(...a)=>webkit.messageHandlers.driver.postMessage({log:a.map(x=>typeof x==='string'?x:JSON.stringify(x)).join(' ')});
        const write=(name,data)=>webkit.messageHandlers.driver.postMessage({name,data});
        const sleep=ms=>new Promise(r=>setTimeout(r,ms));
        const until=async(f,ms,what)=>{const end=Date.now()+ms;for(;;){const v=await f();if(v)return v;if(Date.now()>end)throw Error('timeout: '+what);await sleep(150);}};
        try{\(script)\nwebkit.messageHandlers.driver.postMessage({done:0});}
        catch(e){log('FAILED',e.message,e.stack||'');webkit.messageHandlers.driver.postMessage({done:1});}
        """
        if args[1] != "-" { DispatchQueue.main.asyncAfter(deadline:.now()+0.5) { host.load(URL(fileURLWithPath:args[1])) } }
        host.web.callAsyncJavaScript(body,arguments:["files":files],in:nil,in:.page) { result in
            if case .failure(let error) = result { print("FAILED",error); exit(1) }
        }
    }
    final class Sink: NSObject, WKScriptMessageHandler {
        let output: URL
        init(_ output: URL) { self.output = output }
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let msg = message.body as? Dict else { return }
            if let text = msg["log"] as? String { print(text); fflush(stdout) }
            if let name = msg["name"] as? String, let text = msg["data"] as? String, let data = Data(base64Encoded:text) {
                try? data.write(to:output.appendingPathComponent(name))
            }
            if let text = msg["docx"] as? String {
                let content = wordText(text)
                try? content.data(from:NSRange(location:0,length:content.length),documentAttributes:[.documentType:NSAttributedString.DocumentType.officeOpenXML]).write(to:output.appendingPathComponent("report.docx"))
            }
            if let path = msg["open"] as? String { host.load(URL(fileURLWithPath:path)) }
            if let name = msg["window"] as? String, let image = windowImage(.null,8,UInt32(host.window.windowNumber),1)?.takeRetainedValue() {
                try? NSBitmapImageRep(cgImage:image).representation(using:.jpeg,properties:[.compressionFactor:0.7])?.write(to:output.appendingPathComponent(name))
            }
            if let path = msg["folder"] as? String { host.workspace.openRoot(URL(fileURLWithPath:path)) { host.emit($0,$1) } }
            if let code = msg["done"] as? Int { stopCopilot(); host.store?.close(); exit(Int32(code)) }
        }
    }
}
// Whole window including native previews; capturing one's own window needs no permission.
@_silgen_name("CGWindowListCreateImage") func windowImage(_ r: CGRect,_ option: UInt32,_ id: UInt32,_ image: UInt32) -> Unmanaged<CGImage>?
let driver = Driver()
#endif
