import Capacitor
import Foundation
import Network

/// Sync "Direkt im WLAN" (lib/sync-stores.ts): the phone's way to the desktop
/// app's file shelf (src-tauri/src/sync_lan.rs), one GET or PUT of a sealed
/// file, or the DELETE of a deleted receipt's file. The iPhone's SyncPlugin.java.
///
/// Plain HTTP over a connection of its own: the app's network rules allow no
/// cleartext at all, and should not for anything else — this goes only to a
/// private address, a port from 1024 and the shelf's own path, and what it
/// carries was sealed with the group's key before it left the page.
@objc(GirovoSyncPlugin)
final class SyncPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoSyncPlugin"
    let jsName = "GirovoSync"
    let pluginMethods = promises("lan")

    /// One request at a time: a computer that does not answer holds nothing else up.
    private let worker = DispatchQueue(label: "girovo.sync", qos: .utility)

    @objc func lan(_ call: CAPPluginCall) {
        guard let request = ShelfRequest(
            method: call.getString("method") ?? "GET", url: call.getString("url") ?? "",
            token: call.getString("token") ?? "", body: call.data("body") ?? Data()) else {
            call.reject("not the desktop app's shelf", "invalid")
            return
        }
        worker.async {
            do {
                let answer = try ShelfAnswer(ShelfConnection(request).run())
                call.resolve(["status": answer.status, "body": answer.body.base64EncodedString()])
            } catch {
                call.reject("the desktop app is not reachable", "unreachable")
            }
        }
    }
}

struct ShelfRequest {
    let host: String
    let port: UInt16
    let bytes: Data

    /// nil for anything but the shelf.
    init?(method: String, url: String, token: String, body: Data) {
        guard let parts = URLComponents(string: url), parts.scheme == "http", parts.user == nil, parts.password == nil,
              let host = parts.host, Self.isPrivate(host),
              let port = parts.port, (1024...65535).contains(port) else { return nil }
        let path = parts.percentEncodedPath
        let hex = token.utf8.count == 32 && token.utf8.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
        guard hex, path.hasPrefix("/girovo-sync/v1/"), !path.contains(".."),
              method == "GET" || method == "PUT" || (method == "DELETE" && path.hasSuffix(".doc")) else { return nil }
        self.host = host
        self.port = UInt16(port)
        let head = "\(method) \(path) HTTP/1.1\r\nHost: \(host):\(port)\r\nConnection: close\r\nX-Girovo-Sync: \(token)\r\n"
            + "Content-Type: application/octet-stream\r\nContent-Length: \(body.count)\r\n\r\n"
        bytes = Data(head.utf8) + body
    }

    /// An IPv4 address of a home network, written out.
    static func isPrivate(_ host: String) -> Bool {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4, parts.allSatisfy({ (1...3).contains($0.count) && $0.utf8.allSatisfy { (0x30...0x39).contains($0) } }) else { return false }
        let octets = parts.compactMap { Int($0) }
        guard octets.allSatisfy({ $0 <= 255 }) else { return false }
        return octets[0] == 10 || (octets[0] == 192 && octets[1] == 168) || (octets[0] == 172 && (16...31).contains(octets[1]))
    }
}

enum ShelfError: Error { case unreachable, tooLarge, notHttp, short }

/// Sends the request and reads until the shelf closes the connection.
private final class ShelfConnection: @unchecked Sendable {
    private static let connect: TimeInterval = 4
    private static let read: TimeInterval = 30
    static let most = 64 * 1024 * 1024

    private let request: ShelfRequest
    private let connection: NWConnection
    private let queue = DispatchQueue(label: "girovo.sync.connection")
    private let finished = DispatchSemaphore(value: 0)
    private var received = Data()
    private var result: Result<Data, Error>?
    private var deadline: DispatchWorkItem?

    init(_ request: ShelfRequest) {
        self.request = request
        connection = NWConnection(host: NWEndpoint.Host(request.host), port: NWEndpoint.Port(rawValue: request.port)!, using: .tcp)
    }

    func run() throws -> Data {
        connection.stateUpdateHandler = { [self] state in
            switch state {
            case .ready:
                wait(Self.read)
                connection.send(content: request.bytes, completion: .contentProcessed { [self] error in
                    if let error { end(.failure(error)) }
                })
                receive()
            case .failed(let error): end(.failure(error))
            // (.waiting is also what a computer that is not there looks like: the deadline ends it. So is iOS asking the user about the local network.)
            default: break
            }
        }
        queue.async { [self] in
            wait(Self.connect)
            connection.start(queue: queue)
        }
        finished.wait()
        return try result!.get()
    }

    private func wait(_ seconds: TimeInterval) {
        deadline?.cancel()
        let item = DispatchWorkItem { [weak self] in self?.end(.failure(ShelfError.unreachable)) }
        deadline = item
        queue.asyncAfter(deadline: .now() + seconds, execute: item)
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 256 * 1024) { [self] data, _, complete, error in
            if let data { received.append(data) }
            if received.count > Self.most + 4096 { return end(.failure(ShelfError.tooLarge)) }
            if complete || (error != nil && !received.isEmpty) { return end(.success(received)) }
            if let error { return end(.failure(error)) }
            wait(Self.read)
            receive()
        }
    }

    private func end(_ result: Result<Data, Error>) {
        guard self.result == nil else { return }
        self.result = result
        deadline?.cancel()
        connection.cancel()
        finished.signal()
    }
}

struct ShelfAnswer {
    let status: Int
    let body: Data

    init(_ answer: Data) throws {
        guard let split = answer.range(of: Data("\r\n\r\n".utf8)) else { throw ShelfError.notHttp }
        let lines = String(decoding: answer[answer.startIndex..<split.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ")
        guard first.count >= 2, first[0].hasPrefix("HTTP/1."), let status = Int(first[1]) else { throw ShelfError.notHttp }
        self.status = status
        let rest = Data(answer[split.upperBound...])
        var length = rest.count
        var chunked = false
        for line in lines.dropFirst() {
            let lower = line.lowercased()
            if lower.hasPrefix("content-length:") {
                guard let declared = Int(lower.dropFirst(15).trimmingCharacters(in: .whitespaces)), declared >= 0, declared <= rest.count else { throw ShelfError.short }
                length = declared
            }
            if lower.hasPrefix("transfer-encoding:"), lower.contains("chunked") { chunked = true }
        }
        body = chunked ? try Self.unchunk(rest) : rest.prefix(length)
    }

    /// An answer sent in chunks, put back together (the shelf sends a length; anything else might not).
    static func unchunk(_ data: Data) throws -> Data {
        var out = Data()
        var at = data.startIndex
        while true {
            guard let eol = data.range(of: Data("\r\n".utf8), in: at..<data.endIndex) else { throw ShelfError.short }
            let line = String(decoding: data[at..<eol.lowerBound], as: UTF8.self).split(separator: ";").first ?? ""
            guard let size = Int(line.trimmingCharacters(in: .whitespaces), radix: 16), size >= 0 else { throw ShelfError.short }
            if size == 0 { return out }
            guard size <= data.endIndex - eol.upperBound else { throw ShelfError.short }
            let end = eol.upperBound + size
            out.append(data[eol.upperBound..<end])
            guard end + 2 <= data.endIndex else { throw ShelfError.short }
            at = end + 2
        }
    }
}
