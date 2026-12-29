import Capacitor
import Foundation
import UIKit

/// The server's requests to other hosts — the bank's FinTS endpoint, Brandfetch
/// — sent by iOS's own HTTPS stack, which the web view's CORS rules do not
/// bind (mobile/server/fetch.ts). The iPhone's HttpPlugin.java.
///
/// Two steps, like fetch: open() answers once the head is in, body() with the
/// rest. lib/bank-fetch.ts gives a bank a minute to start answering and then
/// as long as its answer takes to arrive; it can only do that because the head
/// comes on its own.
///
/// Only https, with the system's certificate store and nothing else trusted
/// (App Transport Security stays on, without an exception). Errors carry the
/// codes Node's fetch reports (ENOTFOUND, ECONNREFUSED, …), so
/// lib/bank-fetch.ts turns them into the same sentences as on the desktop.
@objc(GirovoHttpPlugin)
final class HttpPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoHttpPlugin"
    let jsName = "GirovoHttp"
    let pluginMethods = promises("open", "body", "cancel")

    private lazy var transfers = Transfers()

    @objc func open(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let address = call.getString("url"), let url = URL(string: address) else {
            call.reject("id and url are required", "EUNKNOWN")
            return
        }
        guard url.scheme?.lowercased() == "https" else {
            call.reject("only https leaves the app", "ERR_TLS_REQUIRED")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = call.getString("method") ?? "GET"
        for (name, value) in call.getObject("headers") ?? [:] {
            if let value = value as? String { request.setValue(value, forHTTPHeaderField: name) }
        }
        if call.getString("body") != nil {
            guard let body = call.data("body") else {
                call.reject("the body is not base64", "EUNKNOWN")
                return
            }
            request.httpBody = body
        }
        transfers.open(id, request) { result in
            switch result {
            case .success(let head):
                call.resolve([
                    "status": head.statusCode,
                    // URLSession keeps the server's own words for the status to itself.
                    "statusText": "",
                    "headers": Transfers.headers(of: head),
                ])
            case .failure(let error):
                call.reject(error.message, error.code)
            }
        }
    }

    @objc func body(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("no open request", "ECANCELED")
            return
        }
        transfers.body(id) { result in
            switch result {
            case .success(let data): call.resolve(["body": data.base64EncodedString()])
            case .failure(let error): call.reject(error.message, error.code)
            }
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        if let id = call.getString("id") { transfers.cancel(id) }
        call.resolve()
    }
}

/// The error code Node's fetch would have reported for the same failure.
struct HttpError: Error {
    let code: String
    let message: String

    static let cancelled = HttpError(code: "ECANCELED", message: "cancelled")

    init(code: String, message: String) {
        self.code = code
        self.message = message
    }

    init(_ error: Error) {
        let error = error as NSError
        // Behind "no secure connection": what TLS itself said.
        let tls = Self.stream(error)
        let certificate = error.code == NSURLErrorSecureConnectionFailed && tls.map(Self.certificateFaults.contains) == true
        code = certificate ? "CERT_INVALID" : error.domain == NSURLErrorDomain ? Self.code(of: error.code) : "EUNKNOWN"
        message = "\(error.domain) \(error.code)" + (tls.map { " (\($0))" } ?? "")
    }

    /// errSSLXCertChainInvalid, …BadCert, …UnknownRootCert, …NoRootCert, …CertExpired, …CertNotYetValid, …HostNameMismatch.
    private static let certificateFaults: Set<Int> = [-9807, -9808, -9812, -9813, -9814, -9815, -9843]

    private static func stream(_ error: NSError) -> Int? {
        if let code = error.userInfo["_kCFStreamErrorCodeKey"] as? Int, code != 0 { return code }
        return (error.userInfo[NSUnderlyingErrorKey] as? NSError).flatMap(stream)
    }

    static func code(of urlError: Int) -> String {
        switch urlError {
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed: return "ENOTFOUND"
        case NSURLErrorNotConnectedToInternet, NSURLErrorInternationalRoamingOff,
             NSURLErrorDataNotAllowed, NSURLErrorCallIsActive: return "ENETUNREACH"
        case NSURLErrorCannotConnectToHost: return "ECONNREFUSED"
        case NSURLErrorTimedOut: return "ETIMEDOUT"
        case NSURLErrorServerCertificateHasBadDate, NSURLErrorServerCertificateUntrusted,
             NSURLErrorServerCertificateHasUnknownRoot, NSURLErrorServerCertificateNotYetValid: return "CERT_INVALID"
        case NSURLErrorAppTransportSecurityRequiresSecureConnection: return "ERR_TLS_REQUIRED"
        case NSURLErrorSecureConnectionFailed, NSURLErrorNetworkConnectionLost, NSURLErrorBadServerResponse: return "ECONNRESET"
        case NSURLErrorCancelled: return "ECANCELED"
        default: return "EUNKNOWN"
        }
    }
}

/// The requests under way, by the page's names for them.
final class Transfers: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias Head = (Result<HTTPURLResponse, HttpError>) -> Void
    typealias Body = (Result<Data, HttpError>) -> Void

    private final class Transfer {
        var task: URLSessionDataTask?
        /// Taken by whichever comes first: the head, or the error that ends the request before it.
        var head: Head?
        var body: Body?
        var received = Data()
        var end: Result<Data, HttpError>?
        var background = UIBackgroundTaskIdentifier.invalid

        init(head: @escaping Head) { self.head = head }
    }

    /// Everything below happens on this queue, URLSession's callbacks as well.
    private let queue = OperationQueue()
    private var transfers: [String: Transfer] = [:]
    private var names: [Int: String] = [:]
    /// Not sent yet, for want of time in the background.
    private var held: [String] = []
    private var requests: [String: URLRequest] = [:]
    /// Cancelled before open() got here.
    private var cancelled: Set<String> = []
    private var session: URLSession!

    /// Silence while connecting or reading: the minute lib/bank-fetch.ts gives
    /// a bank to start answering (FIRST_BYTE_MS), and any later pause as long.
    /// Timed here rather than by a timer in the page, which does not run while
    /// the app is in the background (mobile/server/fetch.ts).
    private static let idle: TimeInterval = 60
    /// Too little left in the background to begin a request that a suspended app would lose.
    private static let enough: TimeInterval = 12

    override init() {
        super.init()
        queue.maxConcurrentOperationCount = 1
        session = URLSession(configuration: Self.configuration(), delegate: self, delegateQueue: queue)
        NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: queue) { [weak self] _ in
            self?.sendHeld()
        }
    }

    static func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = idle
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCredentialStorage = nil
        configuration.waitsForConnectivity = false
        configuration.tlsMinimumSupportedProtocolVersion = .TLSv12
        return configuration
    }

    static func headers(of response: HTTPURLResponse) -> [String: String] {
        var out: [String: String] = [:]
        for (name, value) in response.allHeaderFields {
            guard let name = (name as? String)?.lowercased(), let value = value as? String else { continue }
            // The body arrives unpacked: what described the packed one is gone.
            if name == "content-encoding" || name == "content-length" { continue }
            out[name] = value
        }
        return out
    }

    // MARK: - From the page

    func open(_ id: String, _ request: URLRequest, _ head: @escaping Head) {
        queue.addOperation {
            // The page cancelled it before it got here.
            if self.cancelled.remove(id) != nil {
                head(.failure(.cancelled))
                return
            }
            self.transfers[id] = Transfer(head: head)
            self.requests[id] = request
            self.start(id)
        }
    }

    /// iOS stops an app it moved to the background after half a minute, and
    /// every connection with it. So a request keeps the app awake until it is
    /// answered, and one that would begin too late for that waits until the
    /// app is back: the question whether the user has approved yet must not
    /// fail because they were approving.
    private func start(_ id: String) {
        DispatchQueue.main.async {
            let app = UIApplication.shared
            let late = app.applicationState == .background && app.backgroundTimeRemaining < Self.enough
            var background = UIBackgroundTaskIdentifier.invalid
            if !late {
                background = app.beginBackgroundTask(withName: "Anfrage") {
                    self.queue.addOperation { self.release(id) }
                }
            }
            self.queue.addOperation {
                guard let transfer = self.transfers[id], let request = self.requests[id] else {
                    Self.end(background)
                    return
                }
                if late {
                    self.held.append(id)
                    return
                }
                self.requests[id] = nil
                transfer.background = background
                let task = self.session.dataTask(with: request)
                transfer.task = task
                self.names[task.taskIdentifier] = id
                task.resume()
            }
        }
    }

    private func sendHeld() {
        let waiting = held
        held = []
        for id in waiting where transfers[id] != nil { start(id) }
    }

    func body(_ id: String, _ body: @escaping Body) {
        queue.addOperation {
            guard let transfer = self.transfers[id], transfer.head == nil else {
                body(.failure(HttpError(code: "ECANCELED", message: "no open request")))
                return
            }
            if let end = transfer.end {
                self.transfers[id] = nil
                body(end)
            } else {
                transfer.body = body
            }
        }
    }

    func cancel(_ id: String) {
        queue.addOperation {
            guard let transfer = self.transfers.removeValue(forKey: id) else {
                // The names count up and never come again; those of answers long read are not worth keeping.
                if self.cancelled.count > 100 { self.cancelled = [] }
                self.cancelled.insert(id)
                return
            }
            self.requests[id] = nil
            transfer.task?.cancel()
            transfer.head?(.failure(.cancelled))
            transfer.body?(.failure(.cancelled))
            Self.end(transfer.background)
        }
    }

    // MARK: - From URLSession

    private func transfer(of task: URLSessionTask) -> (String, Transfer)? {
        guard let id = names[task.taskIdentifier], let transfer = transfers[id], transfer.task === task else { return nil }
        return (id, transfer)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let (_, transfer) = transfer(of: dataTask), let response = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            return
        }
        let head = transfer.head
        transfer.head = nil
        head?(.success(response))
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        transfer(of: dataTask)?.1.received.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { names[task.taskIdentifier] = nil }
        guard let (id, transfer) = transfer(of: task) else { return }
        release(id)
        if let head = transfer.head {
            transfers[id] = nil
            head(.failure(error.map(HttpError.init) ?? HttpError(code: "ECONNRESET", message: "no answer")))
            return
        }
        let end: Result<Data, HttpError> = error.map { .failure(HttpError($0)) } ?? .success(transfer.received)
        transfer.received = Data()
        if let body = transfer.body {
            transfers[id] = nil
            body(end)
        } else {
            transfer.end = end
        }
    }

    /// A redirect may lead anywhere but out of TLS.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(request.url?.scheme?.lowercased() == "https" ? request : nil)
    }

    private func release(_ id: String) {
        guard let transfer = transfers[id] else { return }
        Self.end(transfer.background)
        transfer.background = .invalid
    }

    private static func end(_ task: UIBackgroundTaskIdentifier) {
        guard task != .invalid else { return }
        DispatchQueue.main.async { UIApplication.shared.endBackgroundTask(task) }
    }
}
