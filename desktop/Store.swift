import Foundation

// A session retains decoded geometry in a helper. Only one GPU page crosses
// the WebKit boundary. The cache is scoped to the current process and file.
final class SourceStore {
    let url:URL
    let hash:String
    let dir:URL
    let mesh:URL
    let process=Process(),input=Pipe(),output=Pipe()
    var map=Data(),table=Data(),offsets=[Int](),first=[Int32](),next=[Int32]()
    var pages=0
    var warning=""
    var page=0,focus = -1
    var core=[Double]()
    let ifc:Bool
    private var boxes=Data()
    var parents=[Int32]()
    private let lock=NSRecursiveLock()
    private lazy var lower:Data={
        var copy=Data(table)
        copy.withUnsafeMutableBytes{bytes in
            for i in 0..<bytes.count where bytes[i]>=65 && bytes[i]<=90{bytes[i]+=32}
        }
        return copy
    }()
    var attributes:Int {max(0,offsets.count-1)}
    init(_ url:URL,expected:String?) throws{
        self.url=url;hash=try digest(url)
        if let expected=expected,hash != expected {throw Failure("所选文件与项目原件指纹不一致")}
        dir=fm.temporaryDirectory.appendingPathComponent("AIsysTwin-"+UUID().uuidString,isDirectory:true)
        mesh=dir.appendingPathComponent("current.atmesh")
        try fm.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        ifc=url.pathExtension.lowercased()=="ifc"
        let bin=Bundle.main.executableURL!.deletingLastPathComponent()
        let tsv=dir.appendingPathComponent("properties.tsv")
        func readTable() throws{
            table=try Data(contentsOf:tsv,options:.mappedIfSafe)
            var starts=[0]
            table.withUnsafeBytes{(ptr:UnsafeRawBufferPointer) in
                for i in 0..<ptr.count where ptr[i]==10{starts.append(i+1)}
            }
            offsets=starts
        }
        if ifc{
            let result=try readIFC(url,mesh:mesh,table:tsv)
            try readTable();pages=1;core=result["core"] as? [Double] ?? []
            boxes=try Data(contentsOf:URL(fileURLWithPath:mesh.path+".bounds"))
            if let total=result["total"] as? Int,let shown=result["triangles"] as? Int,shown<total{warning="IFC 较大，当前显示 \(shown) / \(total) 个三角面，搜索和属性包含全部构件"}
        }else{
        let props=Process()
        props.executableURL=bin.appendingPathComponent("properties")
        props.arguments=[url.path,tsv.path]
        try props.run();props.waitUntilExit()
        if props.terminationStatus==0 {
            try readTable()
        }else {warning="属性布局不支持，仅显示几何信息"}
        process.executableURL=bin.appendingPathComponent("convert")
        process.arguments=[url.path,mesh.path,"--serve"]
        process.standardInput=input;process.standardOutput=output
        try process.run()
        try waitForPage()
        }
        guard try digest(url)==hash else{throw Failure("读取过程中源文件发生变化")}
        map=try Data(contentsOf:URL(fileURLWithPath:mesh.path+".index"))
        let rows=map.count/8
        parents=Array(repeating:-1,count:attributes)
        table.withUnsafeBytes{(ptr:UnsafeRawBufferPointer) in
            for seq in 0..<attributes{
                var i=offsets[seq]
                while i<ptr.count && ptr[i] != 9{i+=1}
                i+=1
                var value:Int32=0,negative=false
                if i<ptr.count && ptr[i]==45{negative=true;i+=1}
                while i<ptr.count,ptr[i]>=48,ptr[i]<=57{value=value*10+Int32(ptr[i]-48);i+=1}
                parents[seq]=negative ? -value : value
            }
        }
        first=Array(repeating:-1,count:attributes)
        next=Array(repeating:-1,count:rows)
        map.withUnsafeBytes{(bytes:UnsafeRawBufferPointer) in
            for id in (0..<rows).reversed(){
                let seq=Int(bytes.loadUnaligned(fromByteOffset:id*8,as:UInt32.self))
                let page=bytes.loadUnaligned(fromByteOffset:id*8+4,as:UInt32.self)
                if seq<first.count && page>0 {next[id]=first[seq];first[seq]=Int32(id)}
            }
        }
    }
    @discardableResult func waitForPage() throws -> Dict{
        var line=Data()
        while line.count<8192{
            guard let b=try output.fileHandleForReading.read(upToCount:1)?.first else{
                throw Failure("NWD 读取器已停止，请确认文件为普通 448 格式并重新打开。")
            }
            if b==10{break}
            line.append(b)
        }
        guard let msg=try JSONSerialization.jsonObject(with:line) as? Dict,let n=msg["pages"] as? Int else{throw Failure("读取器未返回页数")}
        pages=n
        if let values=msg["core"] as? [Double],values.count==6{core=values}
        return msg
    }
    func pageFor(_ id:Int)->Int{
        guard id>=0 && id<map.count/8 else{return 0}
        return map.withUnsafeBytes{Int($0.loadUnaligned(fromByteOffset:id*8+4,as:UInt32.self))}
    }
    @discardableResult private func ask(_ line:String) throws -> Dict{
        lock.lock();defer{lock.unlock()}
        guard process.isRunning else{throw Failure("请重新打开模型")}
        try input.fileHandleForWriting.write(contentsOf:Data((line+"\n").utf8))
        return try waitForPage()
    }
    // Source-coordinate bounds, independent of the layer currently on the GPU.
    func bounds(node:Int,fragment:Int = -1) throws -> Dict{
        if ifc{
            var lo=[Double](repeating:.infinity,count:3),hi=[Double](repeating:-.infinity,count:3),count=0,first = -1
            let ids=fragment>=0 ? [fragment] : fragments(node,limit:.max)
            boxes.withUnsafeBytes{bytes in
                for id in ids where id>=0 && (id+1)*48<=bytes.count{
                    for k in 0..<3{
                        lo[k]=min(lo[k],bytes.loadUnaligned(fromByteOffset:id*48+k*8,as:Double.self))
                        hi[k]=max(hi[k],bytes.loadUnaligned(fromByteOffset:id*48+24+k*8,as:Double.self))
                    }
                    if count==0{first=id};count+=1
                }
            }
            return count>0 ? ["count":count,"first":first,"bounds":lo+hi] : ["count":0,"first":-1]
        }
        return try ask("-2 \(node) \(fragment>=0 ? 0 : end(node)) \(fragment)")
    }
    func tile(_ x0:Double,_ y0:Double,_ x1:Double,_ y1:Double,budget:Int) throws -> Data?{
        if ifc{return nil}
        lock.lock();defer{lock.unlock()}
        page = -3
        let result=try ask("-3 0 \(x0) \(y0) \(x1) \(y1) \(budget)")
        return (result["triangles"] as? Int ?? 0)>0 ? try Data(contentsOf:mesh) : nil
    }
    // Rows are preorder: a subtree is the contiguous run whose parents are >= its root.
    func end(_ seq:Int)->Int{
        var i=seq+1
        while i<parents.count && Int(parents[i])>=seq{i+=1}
        return i
    }
    func fragments(_ seq:Int,limit:Int)->[Int]{
        var ids=[Int]()
        for node in seq..<max(seq,min(end(seq),first.count)){
            var id=Int(first[node])
            while id>=0{ids.append(id);if ids.count>=limit{return ids};id=Int(next[id])}
        }
        return ids
    }
    func brief(_ seq:Int)->Dict{
        let row=fields(seq)
        guard row.count>=5 else{return [:]}
        var chain=[Dict](),parent=Int(row[1]) ?? -1
        while parent>0 && chain.count<12{
            let item=fields(parent);if item.count<5{break}
            chain.append(["node":parent,"name":item[2]]);parent=Int(item[1]) ?? -1
        }
        return ["node":seq,"name":row[2],"kind":row[3],"properties":String(row[4].prefix(600)),"ancestors":chain]
    }
    func children(_ seq:Int,limit:Int)->[Dict]{
        var list=[Dict](),i=seq+1
        let stop=end(seq)
        while i<stop && list.count<limit{
            let row=fields(i);if row.count>=5{list.append(["node":i,"name":row[2]])}
            i=end(i)
        }
        return list
    }
    func instances(_ name:String,limit:Int)->[Int]{
        let pattern=Data(("\t"+name+"\t").utf8)
        guard !name.isEmpty,pattern.count<=256 else{return []}
        var start=0,nodes=[Int]()
        while nodes.count<limit,let hit=table.range(of:pattern,options:[],in:start..<table.count){
            var low=0,high=attributes
            while low+1<high{let mid=(low+high)/2;if offsets[mid]<=hit.lowerBound{low=mid}else{high=mid}}
            start=offsets[low+1]
            let row=fields(low);guard row.count>=5,row[2]==name else{continue}
            if let parent=Int(row[1]),parent>0,fields(parent).dropFirst(2).first==name{continue}
            if !fragments(low,limit:1).isEmpty{nodes.append(low)}
        }
        return nodes
    }
    // Case-insensitive; equal names under one parent collapse into a single hit.
    func find(_ query:String,limit:Int)->Dict{
        let pattern=Data(query.lowercased().utf8)
        guard !pattern.isEmpty && pattern.count<=256 && attributes>0 else{return ["items":[],"total":0]}
        var start=0,total=0,named=[Dict](),other=[Dict](),seen=[String:Int]()
        while start<lower.count,total<20000,let hit=lower.range(of:pattern,options:[],in:start..<lower.count){
            var low=0,high=attributes
            while low+1<high{
                let mid=(low+high)/2
                if offsets[mid]<=hit.lowerBound{low=mid}else{high=mid}
            }
            start=offsets[low+1];total+=1
            let row=fields(low);guard row.count>=5 else{continue}
            let key=row[1]+"\t"+row[2]
            if let n=seen[key]{seen[key]=n+1;continue}
            // Nested wrappers often repeat their parent's name; report the outermost only.
            if let parent=Int(row[1]),parent>0,fields(parent).dropFirst(2).first==row[2]{continue}
            guard !fragments(low,limit:1).isEmpty else{continue}
            seen[key]=1
            if row[2].lowercased().contains(query.lowercased()){if named.count<limit{named.append(["node":low,"key":key])}}
            else if other.count<limit{other.append(["node":low,"key":key])}
            if named.count>=limit{break}
        }
        let items=(named+other).prefix(limit).map{hit->Dict in
            let node=hit["node"] as! Int
            var item=brief(node)
            item["same"]=seen[hit["key"] as! String] ?? 1
            item["pieces"]=fragments(node,limit:500).count
            return item
        }
        return ["items":Array(items),"total":total]
    }
    func read(page:Int,focus:Int) throws -> Model {
        lock.lock();defer{lock.unlock()}
        guard page>=0 && page<=pages && (focus == -1 || (page==0 && pageFor(focus)>0)) else{throw Failure("无可用曲面或分块编号无效")}
        if !ifc && (self.page != page || self.focus != focus) {
            try ask("\(page) \(focus)");self.page=page;self.focus=focus
        }
        return Model(mesh:try Data(contentsOf:mesh),meta:["changes":"{}","selected":focus,"source":hash,"page":ifc ? 0 : page])
    }
    func fields(_ seq:Int)->[String]{
        guard seq>=0 && seq<attributes else{return []}
        return String(decoding:table[offsets[seq]..<(offsets[seq+1]-1)],as:UTF8.self)
            .split(separator:"\t",omittingEmptySubsequences:false).map(String.init)
    }
    func info(_ seq:Int)->Dict{
        let row=fields(seq)
        guard row.count>=5 else{return [:]}
        var parent=Int(row[1]) ?? -1,path=[String]()
        while parent>0 && path.count<40{
            let item=fields(parent);if item.count<5{break}
            path.append(item[2]);parent=Int(item[1]) ?? -1
        }
        var fragments=[Int](),id=Int(first[seq])
        while id>=0 && fragments.count<128{fragments.append(id);id=Int(next[id])}
        return ["seq":seq,"name":row[2],"kind":row[3],"summary":row[4],"path":path.reversed().joined(separator:" › "),"ids":fragments]
    }
    func search(_ query:String,from:Int)->Dict{
        let pattern=Data(query.utf8)
        guard !pattern.isEmpty && pattern.count<=256 && from>=0 && from<attributes else{return ["items":[],"next":-1]}
        var start=offsets[from],results=[Dict](),resume = -1
        while start<table.count,let hit=table.range(of:pattern,options:[],in:start..<table.count) {
            var low=0,high=attributes
            while low+1<high{
                let mid=(low+high)/2
                if offsets[mid]<=hit.lowerBound {low=mid}else{high=mid}
            }
            start=offsets[low+1]
            if first[low]<0{continue}
            results.append(info(low))
            if results.count>=40{resume=low+1;break}
        }
        return ["items":results,"next":resume]
    }
    func close(){
        try? input.fileHandleForWriting.close()
        if process.isRunning{process.terminate()}
        try? fm.removeItem(at:dir)
    }
    deinit{close()}
}

// The IFC parser is a WebAssembly module that runs in the bundled helper, like Copilot.
private func readIFC(_ url:URL,mesh:URL,table:URL) throws -> Dict{
    guard let helper=Bundle.main.url(forResource:"ifc-read",withExtension:"mjs"),
          let library=Bundle.main.resourceURL?.appendingPathComponent("web-ifc"),fm.isExecutableFile(atPath:nodeURL.path)
    else{throw Failure("缺少 IFC 组件，请重新安装")}
    let task=Process(),out=Pipe()
    task.executableURL=nodeURL;task.arguments=["--max-old-space-size=8192",helper.path,library.path,url.path,mesh.path,table.path]
    task.standardOutput=out;task.standardError=FileHandle.nullDevice
    try task.run()
    let data=out.fileHandleForReading.readDataToEndOfFile();task.waitUntilExit()
    guard let result=try? JSONSerialization.jsonObject(with:data) as? Dict else{throw Failure("无法读取这个 IFC，文件可能过大或损坏")}
    if let error=result["error"] as? String{throw Failure(error)}
    return result
}
