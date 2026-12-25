import Cocoa
import UniformTypeIdentifiers

// Reopen on each tick: acquisition software often replaces snapshots atomically.
// Never accept a filesystem path from JavaScript or from a saved project.
private func twinSnapshot(_ url: URL) -> [String:String] {
    let error = ["error":"需为本地普通 JSON 文件，UTF-8 编码且不超过 64 KiB"]
    let fd = open(url.path, O_RDONLY | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW)
    guard fd >= 0 else { return ["error":"文件不可读，等待恢复"] }
    let file = FileHandle(fileDescriptor:fd, closeOnDealloc:true)
    defer { try? file.close() }
    var info = stat()
    var volume = statfs()
    let limit = 65536
    guard fstat(fd,&info)==0, info.st_mode & S_IFMT == S_IFREG, info.st_size <= limit,
          fstatfs(fd,&volume)==0, volume.f_flags & UInt32(MNT_LOCAL) != 0,
          let bytes = try? file.read(upToCount:limit+1), bytes.count <= limit,
          let text = String(data:bytes, encoding:.utf8) else { return error }
    return ["text":text]
}

private var twinTimer: DispatchSourceTimer?
private var twinSession: UUID?

func handleTwin(_ msg: [String:Any], emit: @escaping (String,Any)->Void) {
    guard let action = msg["action"] as? String, action=="twin:watch" || action=="twin:stop" else { return }
    twinSession = nil
    twinTimer?.cancel()
    twinTimer = nil
    guard action=="twin:watch", let token = msg["token"] as? Int else { return }
    let session = UUID()
    twinSession = session
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.json]
    panel.resolvesAliases = false
    panel.message = "只读跟踪本地 JSON 快照，每秒检查一次"
    panel.begin { result in
        guard twinSession==session else { return }
        guard result == .OK, let url = panel.url else {
            twinSession = nil
            emit("twin:cancel",["token":token])
            return
        }
        let timer = DispatchSource.makeTimerSource(queue:DispatchQueue(label:"AIsysTwin.snapshot",qos:.utility))
        timer.schedule(deadline:.now(),repeating:.seconds(1),leeway:.milliseconds(100))
        timer.setEventHandler {
            let data = twinSnapshot(url)
            DispatchQueue.main.async {
                guard twinSession==session else { return }
                var payload: [String:Any] = data
                payload["token"] = token
                payload["file"] = url.lastPathComponent
                emit("twin:sample",payload)
            }
        }
        twinTimer = timer
        timer.resume()
    }
}
