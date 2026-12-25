import Cocoa
import UniformTypeIdentifiers
import CryptoKit

final class Workspace {
    var root: URL?
    var files = [String:URL]()
    var stream: FSEventStreamRef?
    var changed: (()->Void)?
    func choose(window:NSWindow,create:Bool,reply:@escaping (String,Any)->Void){
        if create{
            let panel=NSSavePanel()
            panel.title="新建项目文件夹";panel.nameFieldStringValue="未命名项目"
            panel.beginSheetModal(for:window){result in
                guard result == .OK,let url=panel.url else{return}
                do{
                    try fm.createDirectory(at:url,withIntermediateDirectories:false)
                    self.openRoot(url,reply:reply)
                }catch{reply("notice","未创建：请选择未占用的项目名称。")}
            }
        }else{
            let panel=NSOpenPanel()
            panel.canChooseDirectories=true;panel.canChooseFiles=false
            panel.title="打开项目文件夹"
            panel.beginSheetModal(for:window){result in
                if result == .OK,let url=panel.url{self.openRoot(url,reply:reply)}
            }
        }
    }
    func openRoot(_ url:URL,reply:@escaping (String,Any)->Void){
        root=url.resolvingSymlinksInPath()
        files=["root":root!]
        list("root",reply:reply)
        changed={reply("filesChanged",true)};watch()
    }
    func resolve(_ token:String)->URL?{
        guard let root,let url=files[token] else{return nil}
        let real=url.resolvingSymlinksInPath()
        guard real==root || real.path.hasPrefix(root.path+"/") else{return nil}
        return real
    }
    func list(_ token:String,reply:(String,Any)->Void){
        guard let url=resolve(token) else{return}
        do{
            var entries=[Dict]()
            let keys:[URLResourceKey]=[.isDirectoryKey,.isSymbolicLinkKey,.isRegularFileKey,.fileSizeKey]
            let urls=try fm.contentsOfDirectory(at:url,includingPropertiesForKeys:keys,options:.skipsHiddenFiles)
            for child in urls.sorted(by:{$0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending}){
                guard let info=try? child.resourceValues(forKeys:Set(keys)),info.isSymbolicLink != true else{continue}
                let folder=info.isDirectory==true
                guard folder || info.isRegularFile==true else{continue}
                entries.append(entry(child,folder:folder,size:info.fileSize ?? 0))
                if entries.count>=2000{break}
            }
            reply("folder",["token":token,"name":url.lastPathComponent,"root":root?.path ?? "","items":entries,"truncated":urls.count>2000])
        }catch{reply("notice","无法列出文件夹，请检查读取权限")}
    }
    var directory:URL?{root}
}

// Published pages never include source paths, Copilot, chat or CSV history.
private func pageHead(changes:String,selected:Int,title:String) throws -> String{
    guard let states=try JSONSerialization.jsonObject(with:Data(changes.utf8)) as? [String:Dict] else{throw Failure("无法生成独立页面")}
    let visual=states.mapValues{$0.filter{["color","hidden","x","y","z","scale","angle"].contains($0.key)}}
    let meta:Dict=["source":"","changes":String(decoding:try JSONSerialization.data(withJSONObject:visual),as:UTF8.self),
                   "selected":selected,"name":title,"standalone":true]
    return try JSONSerialization.data(withJSONObject:meta).base64EncodedString()
}
private func page(_ script:String) throws -> String{
    guard let template=Bundle.main.url(forResource:"window",withExtension:"html") else{throw Failure("缺少网页模板")}
    let html=try String(contentsOf:template,encoding:.utf8)
    guard let start=html.range(of:"<script>") else{throw Failure("无效模板")}
    var result=String(html[..<start.lowerBound])+"<script>"+script+"</script>"+html[start.lowerBound...]
    if let license=Bundle.main.url(forResource:"Three-LICENSE",withExtension:"txt"){
        result+="\n<!--"+(try String(contentsOf:license,encoding:.utf8))+"-->"
    }
    return result
}
// Raw deflate; browsers unpack it with DecompressionStream.
private func packed(_ data:Data) throws -> Data{try (data as NSData).compressed(using:.zlib) as Data}

func publish(_ doc:Model?,changes:String,selected:Int,url:URL,studio:String="",title:String="AIsysTwin · 离线浏览") throws{
    guard url.pathExtension.lowercased()=="html" else{throw Failure("只能发布为 HTML")}
    let head=try pageHead(changes:changes,selected:selected,title:title)
    let mesh=try doc.map{try packed($0.mesh).base64EncodedString()} ?? ""
    let script="window.offline={head:'\(head)',mesh:'\(mesh)',studio:'\(Data(studio.utf8).base64EncodedString())'}"
    try page(script).write(to:url,atomically:true,encoding:.utf8)
}

// A folder for any web server: overview first, detail tiles on demand.
func publishSite(_ doc:Model?,store:SourceStore?,changes:String,studio:String,title:String,selected:Int,url:URL) throws -> Dict{
    guard !fm.fileExists(atPath:url.path) else{throw Failure("目标已存在，请换一个名称")}
    let root=url.appendingPathComponent("public"),data=root.appendingPathComponent("data")
    try fm.createDirectory(at:data,withIntermediateDirectories:true)
    var manifest:Dict=["tiles":[Dict]()],tiles=[Dict](),triangles=0
    let overview=try store?.read(page:0,focus:-1).mesh ?? doc?.mesh
    if let overview{
        try packed(overview).write(to:data.appendingPathComponent("overview.bin"))
        manifest["overview"]="overview.bin"
    }
    if let store,store.core.count==6{
        let c=store.core,side=10
        // Slightly enlarge the outer cells so that border fragments are kept.
        let w=(c[3]-c[0])/Double(side),h=(c[4]-c[1])/Double(side)
        for i in 0..<side{for j in 0..<side{
            let x=c[0]+Double(i)*w,y=c[1]+Double(j)*h
            guard let mesh=try store.tile(x,y,x+w*1.000001,y+h*1.000001,budget:600000) else{continue}
            let count=mesh.withUnsafeBytes{Int($0.loadUnaligned(fromByteOffset:20,as:UInt32.self))}
            let name="tile-\(i)-\(j).bin"
            try packed(mesh).write(to:data.appendingPathComponent(name))
            tiles.append(["file":name,"box":[x,y,x+w,y+h],"triangles":count]);triangles+=count
        }}
        manifest["tiles"]=tiles
    }
    try JSONSerialization.data(withJSONObject:manifest).write(to:data.appendingPathComponent("manifest.json"))
    let head=try pageHead(changes:changes,selected:selected,title:title)
    var public_=(try JSONSerialization.jsonObject(with:Data((studio.isEmpty ? "{}" : studio).utf8)) as? Dict) ?? [:]
    // The gateway address stays on the server; browsers only see its readings.
    let feed=public_["feed"] as? Dict
    if feed != nil{public_["feed"]=["kind":"server"]}
    try JSONSerialization.data(withJSONObject:["head":head,"studio":public_]).write(to:data.appendingPathComponent("scene.json"))
    try page("window.offline={site:true}").replacingOccurrences(of:"connect-src 'none'",with:"connect-src 'self'").write(to:root.appendingPathComponent("index.html"),atomically:true,encoding:.utf8)
    for name in ["site-server.mjs","site-readme.md"]{
        guard let file=Bundle.main.url(forResource:name,withExtension:nil) else{throw Failure("缺少网站服务文件")}
        try fm.copyItem(at:file,to:url.appendingPathComponent(name=="site-readme.md" ? "部署说明.md" : "server.mjs"))
    }
    let password=(0..<4).map{_ in String(format:"%04x",UInt16.random(in:.min ... .max,using:&random))}.joined(separator:"-")
    let salt=(0..<16).map{_ in String(format:"%02x",UInt8.random(in:.min ... .max,using:&random))}.joined()
    let config:Dict=["title":title,"port":8088,"host":"127.0.0.1","users":["admin":["salt":salt,"pbkdf2":rounds(password,salt)]],
                     "feed":feed ?? NSNull()]
    let secret=url.appendingPathComponent("config.json")
    try JSONSerialization.data(withJSONObject:config,options:[.prettyPrinted,.sortedKeys,.withoutEscapingSlashes]).write(to:secret)
    try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:secret.path)
    let start=url.appendingPathComponent("启动网站.command")
    try "#!/bin/zsh\ncd \"$(dirname \"$0\")\"\nexport PATH=\"$PATH:/opt/homebrew/bin:/usr/local/bin:$(ls -d $HOME/.nvm/versions/node/*/bin 2>/dev/null | tail -1)\"\nexec node server.mjs --open\n"
        .write(to:start,atomically:true,encoding:.utf8)
    try fm.setAttributes([.posixPermissions:0o755],ofItemAtPath:start.path)
    return ["tiles":tiles.count,"tileTriangles":triangles,"user":"admin","password":password]
}
private var random=SystemRandomNumberGenerator()
private func rounds(_ password:String,_ salt:String)->String{
    // PBKDF2-HMAC-SHA256; verified by server.mjs with the same parameters.
    let key=SymmetricKey(data:Data(password.utf8))
    var block=Data(HMAC<SHA256>.authenticationCode(for:Data(salt.utf8)+Data([0,0,0,1]),using:key)),sum=block
    for _ in 1..<210000{
        block=Data(HMAC<SHA256>.authenticationCode(for:block,using:key))
        for i in 0..<sum.count{sum[i]^=block[i]}
    }
    return sum.map{String(format:"%02x",$0)}.joined()
}
