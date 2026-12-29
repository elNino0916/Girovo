import Capacitor
import Foundation
import MachO

/// Whether this iPhone shows signs of a jailbreak; lib/device-integrity.ts says
/// what they mean. Far less than Android's attested boot: everything here is
/// read by the app on the phone it judges, and a jailbreak that hides from
/// apps is not seen. What is found is evidence, what is not found is none.
enum DeviceIntegrity {
    static func check() -> JSObject {
        #if DEBUG
        let debug = true
        #else
        let debug = false
        #endif
        var facts: JSObject = ["os": "ios", "flavor": "ios", "debug": debug, "runtime": checks()]
        facts["installer"] = installer ?? NSNull()
        return facts
    }

    /// Who let this copy onto the phone, by what iOS leaves in it: a build
    /// signed for some phones carries its provisioning profile, one from the
    /// App Store or TestFlight does not.
    private static var installer: String? {
        #if targetEnvironment(simulator)
        return nil
        #else
        if Bundle.main.path(forResource: "embedded", ofType: "mobileprovision") != nil { return nil }
        return Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? "testflight" : "appstore"
        #endif
    }

    private static func finding(_ id: String, _ found: [String], _ looked: String) -> JSObject {
        var out: JSObject = ["id": id, "status": found.isEmpty ? "nothing seen" : "found", "detail": looked]
        if !found.isEmpty { out["evidence"] = found }
        return out
    }

    private static func checks() -> [JSObject] {
        #if targetEnvironment(simulator)
        // The simulator's file system is the Mac's: it has a shell, and that says nothing.
        return ["jailbreak:files", "jailbreak:code", "jailbreak:sandbox"].map { ["id": $0, "status": "unavailable", "detail": "simulator"] }
        #else
        return [files(), code(), sandbox()]
        #endif
    }

    /// What jailbreaks install, with a root (/) and without one (/var/jb).
    private static let traces = [
        "/Applications/Cydia.app", "/Applications/Sileo.app", "/Applications/Zebra.app",
        "/var/jb", "/private/preboot/jb", "/var/binpack", "/.installed_unc0ver", "/.bootstrapped_electra",
        "/Library/MobileSubstrate/MobileSubstrate.dylib", "/usr/lib/libsubstitute.dylib", "/usr/lib/libhooker.dylib", "/usr/lib/libellekit.dylib",
        "/etc/apt", "/private/var/lib/apt", "/private/var/lib/cydia", "/usr/sbin/sshd", "/bin/bash", "/usr/bin/ssh",
    ]

    private static func files() -> JSObject {
        finding("jailbreak:files", traces.filter { access($0, F_OK) == 0 }, "\(traces.count) paths")
    }

    /// Code another program put into this process.
    private static func code() -> JSObject {
        let names = ["substrate", "substitute", "libhooker", "ellekit", "tweakinject", "frida", "cynject", "libcycript", "sslkillswitch", "shadow.dylib"]
        let count = _dyld_image_count()
        var found: [String] = []
        for index in 0..<count {
            guard let image = _dyld_get_image_name(index) else { continue }
            let name = String(cString: image)
            // The system's own libraries, and the app's.
            if name.hasPrefix("/System/") || name.hasPrefix("/usr/lib/system/") || name.hasPrefix(Bundle.main.bundlePath) { continue }
            if names.contains(where: name.lowercased().contains) { found.append(name) }
        }
        return finding("jailbreak:code", found, "\(count) images")
    }

    /// A file outside the app's own folders: iOS refuses it.
    private static func sandbox() -> JSObject {
        let path = "/private/girovo-\(UUID().uuidString)"
        let handle = Darwin.open(path, O_CREAT | O_WRONLY | O_EXCL, 0o600)
        if handle >= 0 {
            close(handle)
            unlink(path)
        }
        return finding("jailbreak:sandbox", handle >= 0 ? ["/private"] : [], "one write")
    }
}
