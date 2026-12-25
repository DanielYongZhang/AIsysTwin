import Cocoa
import PDFKit
import Quartz
import CoreServices

// Project files: listing, search, change notices and read-only access for the preview pane.
// Every path is resolved inside the folder the user opened.
extension Workspace {
    func entry(_ child:URL,folder:Bool,size:Int)->Dict{
        files[child.path]=child
        var item:Dict=["token":child.path,"folder":folder,"name":child.lastPathComponent,"size":size]
        if let root,child.path.hasPrefix(root.path+"/"){item["path"]=String(child.path.dropFirst(root.path.count+1))}
        return item
    }
    func search(_ query:String,limit:Int)->Dict{
        guard let root else{return ["open":false,"items":[Dict]()]}
        let words=query.lowercased().split(whereSeparator:{$0==" " || $0=="　"}).map(String.init)
        let keys:[URLResourceKey]=[.isDirectoryKey,.isRegularFileKey,.fileSizeKey]
        var hits=[Dict](),seen=0,more=false
        guard let walk=fm.enumerator(at:root,includingPropertiesForKeys:keys,options:[.skipsHiddenFiles,.skipsPackageDescendants]) else{return ["open":true,"items":hits]}
        for case let child as URL in walk{
            guard let info=try? child.resourceValues(forKeys:Set(keys)) else{continue}
            if info.isDirectory==true{if child.lastPathComponent=="node_modules"{walk.skipDescendants()};continue}
            guard info.isRegularFile==true else{continue}
            seen+=1;if seen>50000{more=true;break}
            let path=child.path.dropFirst(root.path.count).lowercased()
            guard words.allSatisfy({path.contains($0)}) else{continue}
            if hits.count>=limit{more=true;break}
            hits.append(entry(child,folder:false,size:info.fileSize ?? 0))
        }
        return ["open":true,"root":root.lastPathComponent,"items":hits,"more":more]
    }
    func watch(){
        if let stream{FSEventStreamStop(stream);FSEventStreamInvalidate(stream);FSEventStreamRelease(stream);self.stream=nil}
        guard let root else{return}
        var context=FSEventStreamContext(version:0,info:Unmanaged.passUnretained(self).toOpaque(),retain:nil,release:nil,copyDescription:nil)
        let note:FSEventStreamCallback={_,info,_,_,_,_ in Unmanaged<Workspace>.fromOpaque(info!).takeUnretainedValue().changed?()}
        guard let made=FSEventStreamCreate(nil,note,&context,[root.path] as CFArray,FSEventStreamEventId(kFSEventStreamEventIdSinceNow),1,0) else{return}
        FSEventStreamSetDispatchQueue(made,.main);FSEventStreamStart(made);stream=made
    }
}
private func jpeg(_ page:PDFPage,width:CGFloat)->String?{
    let box=page.bounds(for:.cropBox),turned=page.rotation%180 != 0,w=turned ? box.height : box.width,h=turned ? box.width : box.height,k=min(width/max(w,1),2400/max(w,h,1))
    guard let tiff=page.thumbnail(of:CGSize(width:w*k,height:h*k),for:.cropBox).tiffRepresentation,let map=NSBitmapImageRep(data:tiff) else{return nil}
    return map.representation(using:.jpeg,properties:[.compressionFactor:0.82])?.base64EncodedString()
}
final class FileDesk {
    private var pdf:(String,PDFDocument)?
    private var look:QLPreviewView?
    private var shown=""
    private var chunk=Data()
    // Returns false when the method is not about files.
    func handle(_ method:String,_ msg:Dict,host:Host,finish:@escaping (Any)->Void,refuse:@escaping (String)->Void)->Bool{
        let token=msg["token"] as? String ?? "",url=host.workspace.resolve(token)
        func need()->URL?{
            if let url,(try? url.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile)==true{return url}
            refuse("找不到这个文件，请刷新文件列表");return nil
        }
        switch method{
        case "files":
            let query=msg["query"] as? String ?? "",limit=min(msg["limit"] as? Int ?? 300,1000)
            finish(host.workspace.search(query,limit:limit))
        case "fileRead":
            guard let url=need() else{return true}
            host.lookup.async{
                do{
                    let file=try FileHandle(forReadingFrom:url);defer{try? file.close()}
                    let size=try file.seekToEnd()
                    try file.seek(toOffset:UInt64(max(0,msg["offset"] as? Int ?? 0)))
                    let data=try file.read(upToCount:min(max(1,msg["length"] as? Int ?? 1),6<<20)) ?? Data()
                    finish(["size":Int(size),"data":data.base64EncodedString()])
                }catch{refuse("无法读取文件："+error.localizedDescription)}
            }
        case "fileText":
            // Old Word and RTF documents as plain text.
            guard let url=need() else{return true}
            if let text=try? NSAttributedString(url:url,options:[:],documentAttributes:nil){finish(String(text.string.prefix(60000)))}else{refuse("无法读取文档正文")}
        case "pdfOpen","pdfPage","pdfText":
            guard let url=need() else{return true}
            host.lookup.async{
                if self.pdf?.0 != token{
                    guard let doc=PDFDocument(url:url) else{refuse("无法读取这个 PDF");return}
                    if doc.isLocked{refuse("PDF 有密码，请先解除");return}
                    self.pdf=(token,doc)
                }
                let doc=self.pdf!.1
                if method=="pdfOpen"{
                    // Always look at the file again: it may have been replaced.
                    guard let fresh=PDFDocument(url:url),!fresh.isLocked else{refuse("无法读取这个 PDF");return}
                    self.pdf=(token,fresh)
                    finish(["count":fresh.pageCount,"sizes":(0..<min(fresh.pageCount,1000)).map{i->[Double] in
                        guard let page=fresh.page(at:i) else{return [1,1]}
                        let b=page.bounds(for:.cropBox);return page.rotation%180 != 0 ? [b.height,b.width] : [b.width,b.height]
                    }])
                }else if method=="pdfPage"{
                    guard let page=doc.page(at:msg["index"] as? Int ?? -1),let data=jpeg(page,width:CGFloat(min(2400,msg["width"] as? Double ?? 1200))) else{refuse("无法显示这一页");return}
                    finish(data)
                }else{
                    var text=""
                    for i in msg["pages"] as? [Int] ?? []{if let page=doc.page(at:i){text+="【第 \(i+1) 页】\n"+(page.string ?? "")+"\n"}}
                    finish(String(text.prefix(12000)))
                }
            }
        case "look":
            // Word, Excel and PowerPoint are drawn by the system previewer above the preview pane.
            guard let x=msg["x"] as? Double,let y=msg["y"] as? Double,let w=msg["w"] as? Double,let h=msg["h"] as? Double,w>20,h>20 else{
                look?.isHidden=true
                if msg["close"] as? Bool==true{look?.close();look?.removeFromSuperview();look=nil;shown=""}
                finish(true);return true
            }
            guard let url=need() else{return true}
            if look==nil{look=QLPreviewView(frame:.zero,style:.normal);look?.shouldCloseWithWindow=true;if let look{host.web.addSubview(look)}}
            guard let look else{refuse("系统预览不可用");return true}
            look.frame=NSRect(x:x,y:host.web.isFlipped ? y : host.web.bounds.height-y-h,width:w,height:h)
            if shown != token{shown=token;look.previewItem=url as NSURL}
            look.isHidden=false;finish(true)
        case "fileOpen":
            guard let url=need() else{return true}
            guard safe.contains(url.pathExtension.lowercased()) else{refuse("为了安全，不从这里打开这类文件。可以在访达中显示它。");return true}
            finish(NSWorkspace.shared.open(url))
        case "fileReveal":
            guard let url=need() else{return true}
            NSWorkspace.shared.activateFileViewerSelecting([url]);finish(true)
        case "pageLoad":
            // One detail block of the original model, read without touching the picture on screen.
            guard let store=host.store,!host.loading else{refuse("请先打开原始模型");return true}
            host.lookup.async{
                do{self.chunk=try store.read(page:msg["page"] as? Int ?? -1,focus:-1).mesh;finish(self.chunk.count)}catch{refuse(error.localizedDescription)}
            }
        case "pageRead":
            host.lookup.async{
                let from=max(0,msg["offset"] as? Int ?? 0),to=min(self.chunk.count,from+(6<<20))
                guard from<to else{self.chunk=Data();finish("");return}
                finish(self.chunk.subdata(in:from..<to).base64EncodedString())
            }
        default:return false
        }
        return true
    }
    private let safe:Set<String>=["png","jpg","jpeg","gif","webp","bmp","heic","avif","svg","tif","tiff","pdf","doc","docx","ppt","pptx","xls","xlsx","rtf","pages","numbers","key","odt",
        "csv","tsv","txt","md","json","xml","log","yaml","yml","geojson","html","htm","mp4","mov","m4v","webm","mp3","m4a","wav","aac","dwg","dxf","glb","gltf"]
}
