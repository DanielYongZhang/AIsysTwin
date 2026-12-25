import Foundation

// Read-only live data. All network access happens here, never in the WebView,
// so generated applications cannot reach a gateway or the internet.
private final class LiveFeed: NSObject, URLSessionTaskDelegate {
    let id = UUID()
    let emit: ([String:Any])->Void
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration:config,delegate:self,delegateQueue:.main)
    }()
    private var socket: URLSessionWebSocketTask?
    private var stopped = false
    private var wait = 1.0
    init(_ emit: @escaping ([String:Any])->Void) { self.emit = emit; super.init() }
    // A gateway must not silently redirect the reader to another host.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(request.url?.host == task.originalRequest?.url?.host ? request : nil)
    }
    func poll(_ url: URL, every seconds: Double) {
        guard !stopped else { return }
        session.dataTask(with:url) { [weak self] data, response, error in
            guard let self, !self.stopped else { return }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if let data, error == nil, (200..<300).contains(code), data.count <= 4<<20,
               let text = String(data:data,encoding:.utf8) { self.emit(["text":text]) }
            else { self.emit(["error":error?.localizedDescription ?? "接口返回状态 \(code)"]) }
            DispatchQueue.main.asyncAfter(deadline:.now()+seconds) { [weak self] in self?.poll(url,every:seconds) }
        }.resume()
    }
    func listen(_ url: URL) {
        guard !stopped else { return }
        let task = session.webSocketTask(with:url)
        socket = task
        task.maximumMessageSize = 4<<20
        task.resume()
        receive(task,url)
    }
    private func receive(_ task: URLSessionWebSocketTask, _ url: URL) {
        task.receive { result in
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.stopped else { return }
                switch result {
                case .success(let message):
                    self.wait = 1
                    switch message {
                    case .string(let text): self.emit(["text":text])
                    case .data(let data): self.emit(["text":String(decoding:data,as:UTF8.self)])
                    @unknown default: break
                    }
                    self.receive(task,url)
                case .failure(let error):
                    self.emit(["error":error.localizedDescription])
                    self.wait = min(self.wait*2,30)
                    DispatchQueue.main.asyncAfter(deadline:.now()+self.wait) { [weak self] in self?.listen(url) }
                }
            }
        }
    }
    func stop() {
        stopped = true
        socket?.cancel(with:.goingAway,reason:nil)
        session.invalidateAndCancel()
    }
}

private var feed: LiveFeed?

func handleFeed(_ msg: [String:Any], emit: @escaping (String,Any)->Void) {
    feed?.stop()
    feed = nil
    guard msg["action"] as? String == "feed:start", let kind = msg["kind"] as? String,
          let text = msg["url"] as? String, let url = URL(string:text), url.host != nil,
          (kind == "http" ? ["http","https"] : ["ws","wss"]).contains(url.scheme?.lowercased() ?? "")
    else { return }
    let seconds = min(max(msg["seconds"] as? Double ?? 2,1),3600)
    let next = LiveFeed { emit("feed",$0) }
    feed = next
    if kind == "http" { next.poll(url,every:seconds) } else { next.listen(url) }
}
