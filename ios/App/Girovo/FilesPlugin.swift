import Capacitor
import Foundation

/// The page's files (mobile/shims/fs.ts: device profiles, vaults, history),
/// under the names of Capacitor's Filesystem plugin and with the part of it
/// the page uses.
///
/// Not that plugin itself: on iOS it keeps an app's data in Documents, which
/// iCloud and a computer's backup copy, and Android keeps these files out of
/// every backup. Here they lie in the app's own folder, left out as well
/// (Storage), and are written whole or not at all.
@objc(GirovoFilesPlugin)
final class FilesPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoFilesPlugin"
    let jsName = "Filesystem"
    let pluginMethods = promises("readdir", "readFile", "writeFile", "deleteFile", "rename")

    /// In the order they were asked for: a rename follows the write it completes.
    private let queue = DispatchQueue(label: "girovo.files", qos: .userInitiated)

    @objc func readdir(_ call: CAPPluginCall) {
        run(call, "path") { url in
            let urls = try FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey])
            let files: [JSObject] = try urls.map { file in
                let values = try file.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey])
                return [
                    "name": file.lastPathComponent,
                    "type": values.isDirectory == true ? "directory" : "file",
                    "size": values.fileSize ?? 0,
                    "mtime": Int((values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000),
                    "uri": file.absoluteString,
                ]
            }
            return ["files": files]
        }
    }

    @objc func readFile(_ call: CAPPluginCall) {
        run(call, "path") { url in
            guard let text = String(data: try Data(contentsOf: url), encoding: .utf8) else { throw FilesError.notText }
            return ["data": text]
        }
    }

    @objc func writeFile(_ call: CAPPluginCall) {
        guard let text = call.getString("data") else {
            call.reject("data is required")
            return
        }
        run(call, "path") { url in
            try Storage.write(Data(text.utf8), to: url)
            return ["uri": url.absoluteString]
        }
    }

    @objc func deleteFile(_ call: CAPPluginCall) {
        run(call, "path") { url in
            try FileManager.default.removeItem(at: url)
            return [:]
        }
    }

    /// Over an older file of that name, in one step.
    @objc func rename(_ call: CAPPluginCall) {
        guard let to = call.getString("to").flatMap(Self.place) else {
            call.reject("outside the app's folder")
            return
        }
        run(call, "from") { from in
            guard Darwin.rename(from.path, to.path) == 0 else {
                throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
            }
            return [:]
        }
    }

    private enum FilesError: Error { case notText }

    /// A path of the page's inside the app's folder; nil for one that leads out of it.
    static func place(_ path: String) -> URL? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: true)
        guard !parts.isEmpty, !path.contains("\\"), !path.contains("\0"), !parts.contains(where: { $0 == ".." || $0 == "." }) else { return nil }
        return parts.reduce(Storage.folder) { $0.appendingPathComponent(String($1)) }
    }

    private func run(_ call: CAPPluginCall, _ key: String, _ work: @escaping (URL) throws -> JSObject) {
        guard let url = call.getString(key).flatMap(Self.place) else {
            call.reject("outside the app's folder")
            return
        }
        queue.async {
            do {
                call.resolve(try work(url))
            } catch {
                // mobile/shims/fs.ts tells a file that is not there from one it cannot read by these words.
                let there = FileManager.default.fileExists(atPath: url.path)
                call.reject(there ? "EIO: \((error as NSError).domain) \((error as NSError).code)" : "ENOENT: no such file", there ? "EIO" : "ENOENT")
            }
        }
    }
}
