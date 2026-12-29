import BackgroundTasks
import Foundation
import JavaScriptCore
import os

/// One check for new Umsätze (mobile/background/entry.ts), while nobody has
/// the app open: Android's BackgroundJob.java.
///
/// Android runs the script in a web view nobody sees. A web view in an iPhone
/// app that is not in front stands still, so here it runs in JavaScriptCore,
/// the engine alone: what of the web platform the script needs comes with it
/// (mobile/background/web.ts). It gets no page and no plugins, only GirovoBg.
final class BackgroundCheck: @unchecked Sendable {
    private static let base = Bundle.main.bundleIdentifier ?? ""
    /// Half a minute, several times a day (Info.plist BGTaskSchedulerPermittedIdentifiers).
    static let refresh = "\(base).refresh"
    /// Minutes, when the phone lies on its charger.
    static let long = "\(base).check"
    static let identifiers = [refresh, long]

    private static let log = Logger(subsystem: base, category: "background")
    private static let running = Guarded<BackgroundCheck?>(nil)

    static func register() {
        for id in identifiers {
            BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: nil) { task in run(task) }
        }
    }

    private static func run(_ task: BGTask) {
        // The next one is planned first: whatever happens to this one, it is not the last.
        BackgroundState.scheduleIfOn()
        guard BackgroundState.isOn, !AppState.inFront, !AppState.approving else {
            task.setTaskCompleted(success: true)
            return
        }
        BackgroundState.notificationsAllowed { allowed in
            let check = BackgroundCheck()
            let begins = allowed && running.with { current in
                if current != nil { return false }
                current = check
                return true
            }
            // Nobody would hear of what it finds.
            guard begins else {
                task.setTaskCompleted(success: true)
                return
            }
            task.expirationHandler = { check.stop("expired") }
            check.start { finished in
                running.with { $0 = nil }
                task.setTaskCompleted(success: finished)
            }
        }
    }

    // MARK: - One run

    /// Longer than any bank takes; a script that hangs ends here.
    private static let watchdog: TimeInterval = 8 * 60
    private static let maxBody = 20 * 1024 * 1024

    private let wake = NSCondition()
    /// Why it ended: "ok: …" when the script said so itself.
    private(set) var ended: String?
    private var timers: [(due: Date, id: Int, call: JSValue)] = []
    private var lastTimer = 0
    private let session: URLSession = {
        let configuration = Transfers.configuration()
        return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }()
    private let request = Guarded<URLSessionTask?>(nil)

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    /// `script`: another one than the app's, for the tests. `done`: whether it came to its end.
    func start(script: String? = nil, done: @escaping (Bool) -> Void) {
        let thread = Thread { [self] in
            let finished = autoreleasepool { execute(script) }
            session.finishTasksAndInvalidate()
            done(finished)
        }
        thread.name = "girovo.background"
        // The parser of a bank's answer goes deep; a second thread gets half a megabyte.
        thread.stackSize = 8 * 1024 * 1024
        thread.qualityOfService = .utility
        thread.start()
    }

    func stop(_ why: String) {
        wake.withLock {
            if ended == nil { ended = why }
            wake.broadcast()
        }
        request.with { $0?.cancel() }
    }

    private var isOver: Bool { wake.withLock { ended != nil } }

    private func execute(_ own: String?) -> Bool {
        let file = Bundle.main.url(forResource: "mobile-background", withExtension: "js", subdirectory: "public")
        guard let script = own ?? file.flatMap({ try? String(contentsOf: $0, encoding: .utf8) }), let context = JSContext() else { return false }
        context.exceptionHandler = { [weak self] _, error in
            let what = String(error?.toString().prefix(200) ?? "")
            Self.log.error("script: \(what, privacy: .public)")
            self?.stop("exception: \(what)")
        }
        install(in: context)
        let end = Date(timeIntervalSinceNow: Self.watchdog)
        context.evaluateScript(script)
        // The script's timers, until it says it is done. Its promises run between them, by themselves.
        while !isOver, Date() < end {
            guard let next = timers.min(by: { ($0.due, $0.id) < ($1.due, $1.id) }) else { break }
            if next.due > Date() {
                wake.withLock { if ended == nil { _ = wake.wait(until: min(next.due, end)) } }
                continue
            }
            timers.removeAll { $0.id == next.id }
            next.call.call(withArguments: [])
        }
        // They hold the script's context, and it them.
        timers = []
        let why = wake.withLock { ended } ?? "watchdog"
        Self.log.info("done: \(why.prefix(200), privacy: .public)")
        return why.hasPrefix("ok:")
    }

    /// GirovoBg (mobile/background/bridge.ts), and the two timers. Everything is called on this run's own thread.
    private func install(in context: JSContext) {
        let bg = JSValue(newObjectIn: context)!
        func give(_ name: String, _ block: Any) { bg.setObject(block, forKeyedSubscript: name as NSString) }

        give("secret", { orNull(try? BackgroundState.secret()) } as @convention(block) () -> Any)
        give("readBox", { orNull(BackgroundState.readBox()) } as @convention(block) () -> Any)
        give("writeBox", { text in BackgroundState.writeBox(Self.text(text)) } as @convention(block) (JSValue) -> Void)
        give("writeBoxIf", { expected, text in
            BackgroundState.writeBox(Self.text(text), expected: Self.text(expected))
        } as @convention(block) (JSValue, JSValue) -> Bool)
        give("inFront", { AppState.inFront || AppState.approving } as @convention(block) () -> Bool)
        give("cancel", { BackgroundState.schedule(false) } as @convention(block) () -> Void)
        give("pinRefused", { id in BiometricPlugin.vault.noteRefused(id) } as @convention(block) (String) -> Void)
        give("listFiles", { Self.listFiles() } as @convention(block) () -> String)
        give("readFile", { name in orNull(Self.readFile(name)) } as @convention(block) (String) -> Any)
        give("http", { [unowned self] request in http(request) } as @convention(block) (String) -> String)
        give("notify", { payload in
            if let payload = try? JSONDecoder().decode(BackgroundState.Payload.self, from: Data(payload.utf8)) { BackgroundState.post(payload) }
        } as @convention(block) (String) -> Void)
        // Counts only — never a bank, an amount or a name.
        give("log", { message in Self.log.info("\(message.prefix(300), privacy: .public)") } as @convention(block) (String) -> Void)
        give("done", { [unowned self] summary in stop(summary == "failed" ? "failed" : "ok: \(summary)") } as @convention(block) (String) -> Void)
        // Far too slow in JavaScript without its compiler, which iOS keeps to web views.
        give("scrypt", { password, salt, cost, block, parallel, length in
            guard let password = Data(base64Encoded: password), let salt = Data(base64Encoded: salt),
                  let key = Scrypt.key(password: password, salt: salt, n: cost, r: block, p: parallel, length: length) else { return NSNull() }
            return key.base64EncodedString()
        } as @convention(block) (String, String, Int, Int, Int, Int) -> Any)
        give("random", { count in random(max(0, min(count, 65536))).base64EncodedString() } as @convention(block) (Int) -> String)
        context.setObject(bg, forKeyedSubscript: "GirovoBg" as NSString)

        context.setObject({ [unowned self] call, delay in
            lastTimer += 1
            let wait = delay.isNumber ? max(0, delay.toDouble()) / 1000 : 0
            timers.append((Date(timeIntervalSinceNow: wait.isFinite ? min(wait, 86400) : 0), lastTimer, call))
            return lastTimer
        } as @convention(block) (JSValue, JSValue) -> Int, forKeyedSubscript: "setTimeout" as NSString)
        context.setObject({ [unowned self] id in
            timers.removeAll { $0.id == Int(id.toInt32()) }
        } as @convention(block) (JSValue) -> Void, forKeyedSubscript: "clearTimeout" as NSString)
    }

    private static func text(_ value: JSValue) -> String? { value.isString ? value.toString() : nil }

    /// The page's runtime keeps it there (mobile/shims/fs.ts, FilesPlugin).
    private static let state = Storage.folder.appendingPathComponent("fints-state", isDirectory: true)

    private static func listFiles() -> String {
        let files = (try? FileManager.default.contentsOfDirectory(at: state, includingPropertiesForKeys: [.isRegularFileKey])) ?? []
        let names = files.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }.map(\.lastPathComponent)
        return (try? JSONEncoder().encode(names)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
    }

    private static func readFile(_ name: String) -> String? {
        guard !name.isEmpty, !name.contains("/"), !name.contains("\\"), !name.hasPrefix(".") else { return nil }
        let file = state.appendingPathComponent(name)
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= maxBody else { return nil }
        return (try? Data(contentsOf: file)).flatMap { String(data: $0, encoding: .utf8) }
    }

    // MARK: - HTTPS

    private struct Asked: Decodable {
        let url: String
        let method: String?
        let headers: [String: String]?
        let body: String?
    }

    /// One request, answered when it is done: {url, method, headers, body
    /// (base64)} → {status, statusText, headers, body (base64)} or {error, code}.
    private func http(_ json: String) -> String {
        func answer(_ value: [String: Any]) -> String {
            (try? JSONSerialization.data(withJSONObject: value)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        }
        guard !isOver else { return answer(["error": "ended", "code": "ECANCELED"]) }
        guard let asked = try? JSONDecoder().decode(Asked.self, from: Data(json.utf8)),
              let url = URL(string: asked.url), url.scheme?.lowercased() == "https" else {
            return answer(["error": "only https", "code": "ERR_TLS_REQUIRED"])
        }
        var request = URLRequest(url: url)
        request.httpMethod = asked.method ?? "GET"
        for (name, value) in asked.headers ?? [:] { request.setValue(value, forHTTPHeaderField: name) }
        if let body = asked.body, !body.isEmpty { request.httpBody = Data(base64Encoded: body) }

        let arrived = DispatchSemaphore(value: 0)
        let result = Guarded<[String: Any]>(["error": "no answer", "code": "EUNKNOWN"])
        let task = session.dataTask(with: request) { data, response, error in
            defer { arrived.signal() }
            if let error {
                let error = HttpError(error)
                result.with { $0 = ["error": error.message, "code": error.code] }
            } else if let response = response as? HTTPURLResponse, let data, data.count <= Self.maxBody {
                let headers = Transfers.headers(of: response)
                result.with { $0 = ["status": response.statusCode, "statusText": "", "headers": headers, "body": data.base64EncodedString()] }
            }
        }
        self.request.with { $0 = task }
        task.resume()
        // (stop() came between the look above and now.)
        if isOver { task.cancel() }
        arrived.wait()
        self.request.with { $0 = nil }
        return answer(result())
    }
}

/// null in the script: a Swift nil would arrive there as undefined.
private func orNull(_ value: String?) -> Any {
    if let value { return value }
    return NSNull()
}
