import Capacitor
import Foundation
import Security
import UIKit

enum Brand {
    /// --bar, the plate the G€ stands on.
    static let navy = UIColor(red: 10 / 255, green: 44 / 255, blue: 94 / 255, alpha: 1)
    /// "Girovo", or a source build's own name (docs/source-builds.md).
    static var name: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "" }
}

/// A value several threads read and write.
final class Guarded<Value>: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Value

    init(_ value: Value) { self.value = value }

    func callAsFunction() -> Value { lock.withLock { value } }

    @discardableResult
    func with<Result>(_ body: (inout Value) throws -> Result) rethrows -> Result {
        try lock.withLock { try body(&value) }
    }
}

enum AppState {
    private static let front = Guarded(false)
    private static let approval = Guarded(false)
    private static let prompts = Guarded(0)

    static var inFront: Bool {
        get { front() }
        set { front.with { $0 = newValue } }
    }

    /// Face ID asks, over the app: iOS calls that "not active" too, but nobody has left (SceneDelegate).
    static var prompting: Bool { prompts() > 0 }
    static func prompt(_ begins: Bool) { prompts.with { $0 += begins ? 1 : -1 } }

    /// The user is approving in their bank's app (DevicePlugin.holdForApproval).
    static var approving: Bool {
        get { approval() }
        set { approval.with { $0 = newValue } }
    }
}

/// Where the app keeps its files: its own folder under Application Support,
/// left out of every backup. What lies there opens with a PIN or a key of
/// this phone, and belongs nowhere else.
enum Storage {
    static let folder: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var folder = base.appendingPathComponent("girovo", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: protection)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        return folder
    }()

    /// Readable once the phone was unlocked after a start: the check for new
    /// Umsätze runs while it is locked.
    static let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]

    static func write(_ data: Data, to file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: protection)
        try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

/// A small table of strings in a file of its own, written whole and at once.
final class Shelf: @unchecked Sendable {
    private let file: URL
    private let lock = NSRecursiveLock()

    init(_ name: String, folder: URL = Storage.folder) {
        file = folder.appendingPathComponent(name)
    }

    /// Read from the disk each time: the app and its background check share it.
    var all: [String: String] {
        lock.withLock {
            guard let data = try? Data(contentsOf: file) else { return [:] }
            return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
        }
    }

    subscript(name: String) -> String? { all[name] }

    /// Changes the table; false when it could not be written, and then nothing has changed.
    @discardableResult
    func change(_ body: (inout [String: String]) -> Void) -> Bool {
        lock.withLock {
            let before = all
            var table = before
            body(&table)
            if table == before { return true }
            do {
                try Storage.write(JSONEncoder().encode(table), to: file)
                return true
            } catch {
                return false
            }
        }
    }

    func clear() { change { $0 = [:] } }
}

/// The keychain, as far as Girovo needs it: small secrets by name, never
/// synchronised, never in a backup, only on this phone.
enum Keychain {
    static func query(_ service: String, _ account: String? = nil) -> [CFString: Any] {
        var query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service]
        if let account { query[kSecAttrAccount] = account }
        return query
    }

    static func delete(_ service: String, _ account: String? = nil) {
        SecItemDelete(query(service, account) as CFDictionary)
    }

    static func read(_ service: String, _ account: String) throws -> Data? {
        var query = query(service, account)
        query[kSecReturnData] = true
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
        return out as? Data
    }

    static func add(_ service: String, _ account: String, _ secret: Data, accessible: CFString) throws {
        var query = query(service, account)
        query[kSecValueData] = secret
        query[kSecAttrAccessible] = accessible
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }
}

struct KeychainError: Error {
    let status: OSStatus
}

enum Install {
    /// iOS keeps an app's keychain when the app is deleted. Android does not,
    /// and nobody expects it: whoever deletes Girovo has deleted their PINs.
    /// So a start with no folder of our own begins with an empty keychain.
    static func tidy() {
        let marker = Storage.folder.appendingPathComponent("installed")
        guard !FileManager.default.fileExists(atPath: marker.path) else { return }
        Keychain.delete(PinVault.service)
        Keychain.delete(BackgroundState.service)
        Keychain.delete(CarPin.service)
        try? Storage.write(Data(), to: marker)
    }
}

func random(_ count: Int) -> Data {
    var bytes = Data(count: count)
    let status = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!) }
    precondition(status == errSecSuccess, "no random numbers")
    return bytes
}

extension CAPPluginCall {
    /// Base64 as the page sends it; nil when it is none.
    func data(_ key: String) -> Data? {
        getString(key).flatMap { Data(base64Encoded: $0, options: .ignoreUnknownCharacters) }
    }
}

extension CAPPlugin {
    /// The controller a sheet of the system's is shown over.
    @MainActor var presenter: UIViewController? {
        var top = bridge?.viewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }
}

/// Every method of a plugin answers with a promise.
func promises(_ names: String...) -> [CAPPluginMethod] {
    names.map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }
}
