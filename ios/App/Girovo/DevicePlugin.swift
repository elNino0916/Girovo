import Capacitor
import UIKit

/// What the desktop shell does for the page, the iPhone's way (mobile/bridges/*;
/// DevicePlugin.java is Android's): a document as a PDF, a file saved where
/// the user picks or handed to another app, a touch of haptic feedback, and
/// the time to approve in the bank's app.
@objc(GirovoDevicePlugin)
final class DevicePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoDevicePlugin"
    let jsName = "GirovoDevice"
    let pluginMethods = promises(
        "palette", "print", "saveFile", "shareFile", "setSecure", "secure", "info", "deviceName", "integrity", "openExternal", "openSettings",
        "holdForApproval", "releaseApproval", "approvalApp", "openApprovalApp", "haptic", "setBackLayer", "setTabs")

    private var exporting: Exporting?
    private var hold = UIBackgroundTaskIdentifier.invalid

    override func load() {
        // What an earlier share left behind (a Kontoauszug, say) does not stay.
        try? FileManager.default.removeItem(at: Self.shared)
    }

    /// iOS gives no app the wallpaper's colours: Girovo's own, or the one picked.
    @objc func palette(_ call: CAPPluginCall) { call.resolve(["available": false]) }

    /// "Screenshots sperren" (ScreenGuard). What the app switcher shows is covered always (RootViewController.cover).
    @objc func setSecure(_ call: CAPPluginCall) {
        let on = call.getBool("secure") ?? true
        DispatchQueue.main.async { [weak self] in
            ScreenGuard.isOn = on
            (self?.bridge?.viewController?.parent as? RootViewController)?.guardScreen()
            call.resolve()
        }
    }

    @objc func secure(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            let root = self?.bridge?.viewController?.parent as? RootViewController
            call.resolve(["supported": root?.canGuard == true, "secure": ScreenGuard.isOn])
        }
    }

    /// The swipe is the app's own and always on (EdgeSwipe).
    @objc func setBackLayer(_ call: CAPPluginCall) { call.resolve() }

    /// The page's places in the iPhone's own tab bar (TabBar); without labels it goes.
    @objc func setTabs(_ call: CAPPluginCall) {
        let labels = (call.getArray("labels") ?? []).compactMap { $0 as? String }
        let current = call.getInt("current") ?? 0
        let tint = call.getString("tint").flatMap(UIColor.init(hex:))
        DispatchQueue.main.async { [weak self] in
            guard let tabs = (self?.bridge?.viewController?.parent as? RootViewController)?.tabs else { return call.reject("no window", "UNAVAILABLE") }
            tabs.picked = { self?.notifyListeners("tabPicked", data: ["index": $0]) }
            if labels.isEmpty { tabs.hide() } else { tabs.show(labels, current: current, tint: tint) }
            call.resolve()
        }
    }

    // MARK: - Documents and files

    /// The page as it would print (@media print), as a PDF in the share sheet:
    /// "In Dateien sichern", "Drucken" and every app that takes one.
    @objc func print(_ call: CAPPluginCall) {
        let name = Self.fileName(call.getString("name") ?? Brand.name)
        let marks = call.getObject("marks").map { Paper.Marks(left: $0["left"] as? String ?? "", right: $0["right"] as? String ?? "") }
        DispatchQueue.main.async { [self] in
            guard let webView = bridge?.webView, let pdf = Paper.pdf(of: webView.viewPrintFormatter(), title: name, marks: marks),
                  let file = try? Self.keep(pdf, as: name.lowercased().hasSuffix(".pdf") ? name : "\(name).pdf") else {
                call.resolve(["result": "failed"])
                return
            }
            share(file) { done in call.resolve(["result": done ? "queued" : "canceled"]) }
        }
    }

    @objc func saveFile(_ call: CAPPluginCall) {
        guard let data = call.data("data"), let file = try? Self.keep(data, as: call.getString("name") ?? Brand.name) else {
            call.reject("could not write the file", "WRITE_FAILED")
            return
        }
        DispatchQueue.main.async { [self] in
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            let exporting = Exporting { [weak self] saved in
                self?.exporting = nil
                try? FileManager.default.removeItem(at: file)
                call.resolve(["result": saved ? "saved" : "canceled"])
            }
            self.exporting = exporting
            picker.delegate = exporting
            presenter?.present(picker, animated: true)
        }
    }

    @objc func shareFile(_ call: CAPPluginCall) {
        guard let data = call.data("data"), let file = try? Self.keep(data, as: call.getString("name") ?? Brand.name) else {
            call.reject("could not share the file", "SHARE_FAILED")
            return
        }
        DispatchQueue.main.async { [self] in share(file) { _ in call.resolve() } }
    }

    @MainActor
    private func share(_ file: URL, _ done: @escaping (Bool) -> Void) {
        guard let presenter else {
            done(false)
            return
        }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, completed, _, _ in
            // An app that takes the file may still be reading it: it goes with the next share or start.
            done(completed)
        }
        sheet.popoverPresentationController?.sourceView = presenter.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY, width: 0, height: 0)
        presenter.present(sheet, animated: true)
    }

    private static let shared = FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true)

    static func fileName(_ name: String) -> String {
        let clean = name.components(separatedBy: CharacterSet(charactersIn: "\\/:*?\"<>|").union(.controlCharacters)).joined(separator: "_")
        return clean.isEmpty || clean.hasPrefix(".") ? "_\(clean)" : clean
    }

    /// The one file on its way out: the one before it goes.
    private static func keep(_ data: Data, as name: String) throws -> URL {
        try? FileManager.default.removeItem(at: shared)
        try FileManager.default.createDirectory(at: shared, withIntermediateDirectories: true)
        let file = shared.appendingPathComponent(fileName(name))
        try data.write(to: file, options: .completeFileProtectionUnlessOpen)
        return file
    }

    private final class Exporting: NSObject, UIDocumentPickerDelegate {
        private let done: (Bool) -> Void
        init(_ done: @escaping (Bool) -> Void) { self.done = done }
        func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(!urls.isEmpty) }
        func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) { done(false) }
    }

    // MARK: - The phone

    @objc func info(_ call: CAPPluginCall) {
        let info = Bundle.main.infoDictionary ?? [:]
        #if DEBUG
        let debug = true
        #else
        let debug = false
        #endif
        call.resolve([
            "versionName": info["GirovoVersion"] as? String ?? "",
            "versionCode": Int((info["CFBundleVersion"] as? String ?? "").split(separator: ".").first ?? "") ?? 0,
            "flavor": "ios",
            "debug": debug,
            "sdk": ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
            "locale": Locale.preferredLanguages.first ?? Locale.current.identifier,
        ])
    }

    /// "iPhone", since iOS 16 gives an app no more than the model's name.
    @objc func deviceName(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["name": UIDevice.current.name]) }
    }

    @objc func integrity(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async { call.resolve(DeviceIntegrity.check()) }
    }

    @objc func openExternal(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)), url.scheme == "https" else {
            call.reject("https only")
            return
        }
        open(url, call)
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return call.reject("no settings", "UNAVAILABLE") }
        open(url, call)
    }

    private func open(_ url: URL, _ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.open(url) { opened in
                if opened { call.resolve() } else { call.reject("nothing opens it", "UNAVAILABLE") }
            }
        }
    }

    @objc func haptic(_ call: CAPPluginCall) {
        let kind = call.getString("kind")
        DispatchQueue.main.async {
            switch kind {
            case "confirm": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "reject": UINotificationFeedbackGenerator().notificationOccurred(.error)
            case "select": UISelectionFeedbackGenerator().selectionChanged()
            case "tap": UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.7)
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve()
        }
    }

    // MARK: - Approving in the bank's app

    /// iOS lets an app run on for about half a minute after the user leaves
    /// it, and no longer whatever it says; Android's service has no such end.
    /// Past that the page stands still and asks the bank again when the user
    /// is back, which is when they want to know.
    @objc func holdForApproval(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            release()
            AppState.approving = true
            hold = UIApplication.shared.beginBackgroundTask(withName: "Freigabe") { [weak self] in
                self?.release()
                // Still waiting for the user, though no longer awake: the check for new Umsätze keeps out of it.
                AppState.approving = true
            }
            call.resolve(["held": hold != .invalid])
        }
    }

    @objc func releaseApproval(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            release()
            call.resolve()
        }
    }

    @MainActor
    private func release() {
        AppState.approving = false
        guard hold != .invalid else { return }
        UIApplication.shared.endBackgroundTask(hold)
        hold = .invalid
    }

    /// The page asks by Android package names (lib/brands.ts), which say
    /// nothing here: the page then offers no button and says where to approve.
    @objc func approvalApp(_ call: CAPPluginCall) { call.resolve([:]) }
    @objc func openApprovalApp(_ call: CAPPluginCall) { call.reject("not installed", "UNAVAILABLE") }
}

/// An A4 PDF of what a print formatter lays out.
enum Paper {
    static let a4 = CGRect(x: 0, y: 0, width: mm(210), height: mm(297))
    /// The margins of the page's own @page rule (app/globals.css), which WebKit
    /// does not take over: 20 mm on the left, for a two-hole punch.
    static let margins = UIEdgeInsets(top: mm(15), left: mm(20), bottom: mm(16), right: mm(13))

    private static func mm(_ length: CGFloat) -> CGFloat { length / 25.4 * 72 }

    /// The text in the bottom margin of every page, "{page}" and "{pages}" for the numbers.
    struct Marks {
        let left: String
        let right: String
    }

    private final class Renderer: UIPrintPageRenderer {
        override var paperRect: CGRect { Paper.a4 }
        override var printableRect: CGRect { Paper.a4.inset(by: Paper.margins) }
    }

    @MainActor
    static func pdf(of formatter: UIPrintFormatter, title: String, marks: Marks?) -> Data? {
        let renderer = Renderer()
        renderer.addPrintFormatter(formatter, startingAtPageAt: 0)
        let pages = renderer.numberOfPages
        guard pages > 0 else { return nil }
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, a4, [kCGPDFContextTitle as String: title, kCGPDFContextCreator as String: Brand.name])
        renderer.prepare(forDrawingPages: NSRange(location: 0, length: pages))
        for page in 0..<pages {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: page, in: UIGraphicsGetPDFContextBounds())
            if let marks { draw(marks, page: page + 1, of: pages) }
        }
        // Only now is the file whole.
        UIGraphicsEndPDFContext()
        return data as Data
    }

    @MainActor
    private static func draw(_ marks: Marks, page: Int, of pages: Int) {
        let look: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 8),
            .foregroundColor: UIColor(red: 0x5F / 255, green: 0x6B / 255, blue: 0x78 / 255, alpha: 1),
        ]
        let right = marks.right.replacingOccurrences(of: "{pages}", with: String(pages)).replacingOccurrences(of: "{page}", with: String(page)) as NSString
        let width = right.size(withAttributes: look).width
        let line = right.size(withAttributes: look).height
        let y = a4.maxY - margins.bottom / 2 - line / 2
        right.draw(at: CGPoint(x: a4.maxX - margins.right - width, y: y), withAttributes: look)
        let room = a4.width - margins.left - margins.right - width - 12
        (marks.left as NSString).draw(
            with: CGRect(x: margins.left, y: y, width: room, height: line),
            options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: look, context: nil)
    }
}
