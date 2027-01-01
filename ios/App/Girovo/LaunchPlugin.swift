import Capacitor
import PDFKit
import UIKit
import UniformTypeIdentifiers

/// How the app was opened, beyond its icon (Android's LaunchPlugin.java): a
/// shortcut on the icon — Überweisen, GiroCode scannen, Geld anfordern — the
/// same by Siri, or a file another app handed over, an invoice as an image or a
/// PDF, for the GiroCode on it. Each launch reaches the page as a "launch" event, kept
/// until the page listens (components/android/useLaunches.ts): the dashboard
/// acts on it once someone is logged in.
@objc(GirovoLaunchPlugin)
final class LaunchPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoLaunchPlugin"
    let jsName = "GirovoLaunch"
    let pluginMethods = promises("readShared", "renderPdf")

    /// A GiroCode sits on an invoice's first page or two.
    private static let maxPages = 3
    /// A shared file larger than this is no invoice.
    private static let maxBytes = 25 * 1024 * 1024

    override func load() {
        LaunchInbox.shared.deliver { [weak self] launch in
            self?.notifyListeners("launch", data: launch, retainUntilConsumed: true)
        }
    }

    /// A handed-over file's bytes, with its name and type. Only one that came in as a launch: the page names no other.
    @objc func readShared(_ call: CAPPluginCall) {
        guard let uri = call.getString("uri"), let url = LaunchInbox.shared.file(uri) else {
            call.reject("unreadable", "unreadable")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= Self.maxBytes,
                  let data = try? Data(contentsOf: url) else {
                call.reject("unreadable", "unreadable")
                return
            }
            call.resolve([
                "name": url.lastPathComponent,
                "mime": UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "",
                "data": data.base64EncodedString(),
            ])
            LaunchInbox.shared.done(with: uri)
        }
    }

    /// The first pages of a PDF, each drawn on white as a PNG: the page reads a GiroCode off pixels (lib/qr-read.ts).
    @objc func renderPdf(_ call: CAPPluginCall) {
        guard let data = call.data("data") else {
            call.reject("no data")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let document = PDFDocument(data: data), !document.isLocked, document.pageCount > 0 else {
                call.reject("unreadable", "unreadable")
                return
            }
            let pages = (0..<min(document.pageCount, Self.maxPages)).compactMap { document.page(at: $0).flatMap(Self.png) }
            call.resolve(["pages": pages.map { $0.base64EncodedString() }])
        }
    }

    /// About 200 dpi, and no side longer than 2400: enough for a printed code, not a poster.
    static func png(of page: PDFPage) -> Data? {
        let box = page.bounds(for: .cropBox)
        let turned = page.rotation % 180 != 0
        let size = turned ? CGSize(width: box.height, height: box.width) : box.size
        guard size.width > 0, size.height > 0 else { return nil }
        let scale = min(200 / 72, 2400 / max(size.width, size.height))
        let pixels = CGSize(width: max(1, (size.width * scale).rounded()), height: max(1, (size.height * scale).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: pixels, format: format).pngData { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: pixels))
            context.cgContext.translateBy(x: 0, y: pixels.height)
            context.cgContext.scaleBy(x: scale, y: -scale)
            page.draw(with: .cropBox, to: context.cgContext)
        }
    }
}

/// The launches on their way to the page: the window hears of one before the plugin exists.
final class LaunchInbox: @unchecked Sendable {
    static let shared = LaunchInbox()

    private let lock = NSLock()
    private var waiting: [JSObject] = []
    private var deliver: ((JSObject) -> Void)?
    private var files: [String: URL] = [:]

    /// The type's last part, as project.yml names it.
    @discardableResult
    func add(shortcut: UIApplicationShortcutItem) -> Bool {
        shortcut.type.split(separator: ".").last.map { add(kind: String($0)) } ?? false
    }

    /// A form to open, by its name: from the icon, or from Siri (Intents.swift).
    @discardableResult
    func add(kind: String) -> Bool {
        guard ["transfer", "scan", "request"].contains(kind) else { return false }
        add(["kind": kind])
        return true
    }

    func add(file url: URL) {
        guard url.isFileURL else { return }
        let uri = "girovo-file:\(UUID().uuidString)"
        lock.withLock { files[uri] = url }
        var launch: JSObject = ["kind": "file", "uri": uri]
        launch["mime"] = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
        add(launch)
    }

    func file(_ uri: String) -> URL? { lock.withLock { files[uri] } }

    /// Read: iOS's copy of it in the app's own inbox goes.
    func done(with uri: String) {
        guard let url = lock.withLock({ files.removeValue(forKey: uri) }) else { return }
        let inbox = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Inbox").resolvingSymlinksInPath().path
        if url.resolvingSymlinksInPath().path.hasPrefix(inbox + "/") { try? FileManager.default.removeItem(at: url) }
    }

    func deliver(_ to: @escaping (JSObject) -> Void) {
        let waited = lock.withLock {
            deliver = to
            defer { waiting = [] }
            return waiting
        }
        waited.forEach(to)
    }

    private func add(_ launch: JSObject) {
        let now = lock.withLock {
            if deliver == nil { waiting.append(launch) }
            return deliver
        }
        now?(launch)
    }
}
