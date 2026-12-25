import Foundation

// Node, the Copilot CLI and its SDK are part of the application bundle.
let runtime = Bundle.main.resourceURL!.appendingPathComponent("runtime",isDirectory:true)
let nodeURL = runtime.appendingPathComponent("node")

// One helper process per request. JSON lines flow both ways so that the model
// can call tools which run in the viewer while its answer is still streaming.
private final class CopilotJob {
    let id: String
    let task = Process(), stdin = Pipe(), stdout = Pipe()
    let writer = DispatchQueue(label:"AIsysTwin.copilot.write")
    var finished = false // main thread only
    init(_ id: String) { self.id = id }
    func write(_ object: [String:Any]) {
        guard var line = try? JSONSerialization.data(withJSONObject:object,options:.withoutEscapingSlashes) else { return }
        line.append(10)
        writer.async { try? self.stdin.fileHandleForWriting.write(contentsOf:line) }
    }
    func stop() { if task.isRunning { task.terminate() } }
}

private var copilotJob: CopilotJob? // Accessed only by the main thread.

func stopCopilot() { copilotJob?.stop() }

func handleCopilot(_ msg: [String:Any], emit: @escaping (String,Any)->Void) {
    guard let action = msg["action"] as? String, let id = msg["requestId"] as? String,
          !id.isEmpty, id.count <= 80 else { return }
    if action == "ai:tool" || action == "ai:stop" {
        guard let job = copilotJob, job.id == id else { return }
        if action == "ai:stop" {
            job.write(["type":"stop"])
            DispatchQueue.main.asyncAfter(deadline:.now()+4) { if !job.finished { job.stop() } }
        } else {
            var reply = msg
            reply["type"] = "tool-result"
            job.write(reply)
        }
        return
    }
    guard ["ai:catalog","ai:login","ai:run"].contains(action) else { return }
    func fail(_ text: String) { emit("ai:event",["requestId":id,"type":"error","text":text]) }
    guard copilotJob == nil else { return fail("Copilot 正在处理上一个请求。") }
    guard let helper = Bundle.main.url(forResource:"copilot-bridge",withExtension:"mjs"),
          FileManager.default.isExecutableFile(atPath:nodeURL.path),
          FileManager.default.isExecutableFile(atPath:runtime.appendingPathComponent("copilot/copilot").path)
    else { return fail("这个版本没有包含 Copilot 组件，请重新安装完整版。") }

    let job = CopilotJob(id)
    job.task.executableURL = nodeURL
    job.task.arguments = [helper.path,runtime.path]
    job.task.currentDirectoryURL = FileManager.default.temporaryDirectory
    job.task.environment = ProcessInfo.processInfo.environment.filter {
        ["HOME","TMPDIR","USER","LOGNAME","LANG"].contains($0.key)
    }
    job.task.standardInput = job.stdin
    job.task.standardOutput = job.stdout
    job.task.standardError = FileHandle.nullDevice
    do { try job.task.run() } catch { return fail("无法运行 Copilot，请检查本机配置。") }
    copilotJob = job
    job.write(msg)
    DispatchQueue.global(qos:.userInitiated).async {
        var buffer = Data()
        var ended = false
        while true {
            let bytes = job.stdout.fileHandleForReading.availableData
            if bytes.isEmpty { break }
            buffer.append(bytes)
            while let mark = buffer.firstIndex(of:10) {
                let line = buffer.subdata(in:buffer.startIndex..<mark)
                buffer = buffer.subdata(in:buffer.index(after:mark)..<buffer.endIndex)
                guard var event = (try? JSONSerialization.jsonObject(with:line)) as? [String:Any] else { continue }
                event["requestId"] = id
                if ["done","error","catalog"].contains(event["type"] as? String ?? "") { ended = true }
                DispatchQueue.main.async { emit("ai:event",event) }
            }
            if buffer.count > 16<<20 { job.stop(); break }
        }
        job.task.waitUntilExit()
        DispatchQueue.main.async {
            job.finished = true
            copilotJob = nil
            if !ended { fail("Copilot 已中断，请重试。") }
            emit("ai:event",["requestId":id,"type":"closed"])
        }
    }
}
