import Capacitor
import CryptoKit
import LocalAuthentication
import Security

/// Fingerprint login's counterpart: a login's PIN, and those of the further
/// banks beside it, sealed with a key that only Face ID (or Touch ID) opens.
/// PinVault holds them; mobile/bridges/biometric.ts says what they are for.
///
/// The key is a keychain item bound to the biometry enrolled when it was made
/// (.biometryCurrentSet): a new face or finger ends it for good, and a phone
/// without a passcode has none. The secure hardware hands it out only against
/// a match; the prompt here is not the lock, only its handle.
@objc(GirovoBiometricPlugin)
final class BiometricPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoBiometricPlugin"
    let jsName = "GirovoBiometric"
    let pluginMethods = promises("state", "enroll", "seal", "unlock", "has", "remove", "removeAll", "refused")

    static let vault = PinVault(
        pins: Shelf("biometric.json"),
        notes: Shelf("biometric-notes.json"),
        keyExists: keyExists,
        deleteKey: { Keychain.delete(PinVault.service, $0) }
    )
    private var vault: PinVault { Self.vault }
    private let queue = DispatchQueue(label: "girovo.biometric", qos: .userInitiated)

    // MARK: - From the page

    @objc func state(_ call: CAPPluginCall) {
        var error: NSError?
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) {
            call.resolve(["available": true])
            return
        }
        switch error.map({ LAError.Code(rawValue: $0.code) }) {
        // Locked after too many tries: it is there, and works again once the phone was unlocked with its code.
        case .some(.biometryLockout): call.resolve(["available": true])
        case .some(.biometryNotEnrolled), .some(.passcodeNotSet): call.resolve(["available": false, "reason": "none-enrolled"])
        case .some(.biometryNotAvailable):
            // No sensor at all, or the user has refused this app the use of it.
            let context = LAContext()
            _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
            call.resolve(["available": false, "reason": context.biometryType == .none ? "no-hardware" : "unavailable"])
        default: call.resolve(["available": false, "reason": "unavailable"])
        }
    }

    @objc func has(_ call: CAPPluginCall) {
        queue.async { [vault] in
            vault.dropRefused()
            guard let id = call.getString("id"), PinVault.validId(id) else {
                call.resolve(["enrolled": false, "held": false, "dropped": false])
                return
            }
            call.resolve([
                "enrolled": vault.isEntry(id),
                "held": vault.holder(of: id) != nil,
                "dropped": vault.wasDropped(id, consume: call.getBool("consume") ?? false),
            ])
        }
    }

    /// The logins whose PIN the check for new Umsätze saw refused. Asking changes nothing.
    @objc func refused(_ call: CAPPluginCall) {
        call.resolve(["ids": Array(vault.refusedLogins)])
    }

    /// A new entry for `id`: a new key, and `items` sealed with it — `id`'s own among them.
    @objc func enroll(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), PinVault.validId(id), let items = Self.items(call), items.contains(where: { $0.id == id }) else {
            call.reject("id and its own item are required")
            return
        }
        // Writing to the keychain asks nobody: the prompt comes first.
        prompt(call) { [vault] context in
            guard let context else {
                call.resolve(["result": "canceled"])
                return
            }
            vault.forget(id)
            let key = SymmetricKey(size: .bits256)
            do {
                try Self.addKey(id, key, context)
                try vault.store(id, items, key: key, fresh: Self.biometry(context))
                call.resolve(["result": "enrolled"])
            } catch {
                vault.forget(id)
                call.reject("could not create the key", "KEY_FAILED", error)
            }
        }
    }

    /// Adds (or renews) `items` beside `id`'s own PIN.
    @objc func seal(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), PinVault.validId(id), let items = Self.items(call), !items.isEmpty else {
            call.reject("id and items are required")
            return
        }
        withKey(call, id) { [vault] key in
            do {
                try vault.store(id, items, key: key)
                call.resolve(["result": "sealed"])
            } catch {
                call.reject("could not use the key", "KEY_FAILED", error)
            }
        }
    }

    /// `secret` is `id`'s PIN, and `items` every other one kept beside it. A
    /// login kept only beside another one is opened through that one, and alone.
    @objc func unlock(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), PinVault.validId(id) else {
            call.resolve(["result": "missing"])
            return
        }
        withKey(call, id, throughHolder: true) { [vault] key, holder in
            guard let found = vault.open(id, holder: holder, key: key) else {
                call.resolve(["result": "missing"])
                return
            }
            let items: [JSObject] = found.others.map { ["id": $0.id, "secret": $0.secret] }
            call.resolve(["result": "unlocked", "secret": found.own, "items": items])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        queue.async { [vault] in
            if let id = call.getString("id"), PinVault.validId(id) {
                if let item = call.getString("item") {
                    if PinVault.validId(item) { vault.remove(item, beside: id) }
                } else {
                    vault.remove(id)
                }
            }
            call.resolve()
        }
    }

    @objc func removeAll(_ call: CAPPluginCall) {
        queue.async { [vault] in
            vault.removeAll()
            call.resolve()
        }
    }

    // MARK: - The key

    private func withKey(_ call: CAPPluginCall, _ id: String, _ use: @escaping (SymmetricKey) -> Void) {
        withKey(call, id, throughHolder: false) { key, _ in use(key) }
    }

    /// The data key of `id`'s entry (or of the one that holds it), after a match — or the answer why there is none.
    private func withKey(_ call: CAPPluginCall, _ id: String, throughHolder: Bool, _ use: @escaping (SymmetricKey, String) -> Void) {
        queue.async { [self] in
            vault.dropRefused()
            guard let holder = vault.isEntry(id) ? id : throughHolder ? vault.holder(of: id) : nil else {
                // An entry whose key has gone: iOS deletes it with the last enrolled face.
                let lost = vault.pins[id] != nil
                if lost { vault.forget(id) }
                call.resolve(["result": lost ? "invalidated" : "missing"])
                return
            }
            let enrolledUnder = vault.pins[holder]
            prompt(call) { [vault] context in
                guard let context else {
                    call.resolve(["result": "canceled"])
                    return
                }
                // The keychain says no for a new face as it does for a wrong one;
                // which biometry the key belongs to tells the two apart.
                if enrolledUnder != Self.biometry(context) {
                    vault.forget(holder)
                    call.resolve(["result": "invalidated"])
                    return
                }
                switch Self.readKey(holder, context) {
                case .key(let key): use(key, holder)
                case .canceled: call.resolve(["result": "canceled"])
                case .gone:
                    vault.forget(holder)
                    call.resolve(["result": "invalidated"])
                }
            }
        }
    }

    /// Asks for the face or finger; `done` gets the context that passed, or nil, on this plugin's queue.
    private func prompt(_ call: CAPPluginCall, _ done: @escaping (LAContext?) -> Void) {
        let context = LAContext()
        // No "Code eingeben": the phone's code does not open these keys.
        context.localizedFallbackTitle = ""
        if let cancel = call.getString("cancel"), !cancel.isEmpty { context.localizedCancelTitle = cancel }
        let subtitle = call.getString("subtitle") ?? ""
        let reason = subtitle.isEmpty ? call.getString("title") ?? Brand.name : subtitle
        AppState.prompt(true)
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { [queue] passed, _ in
            // The app is active again a moment after the answer.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { AppState.prompt(false) }
            queue.async { done(passed ? context : nil) }
        }
    }

    /// Which faces or fingers are enrolled, as iOS's own fingerprint of the set.
    private static func biometry(_ context: LAContext) -> String {
        "k1:" + (context.evaluatedPolicyDomainState?.base64EncodedString() ?? "")
    }

    private static func addKey(_ id: String, _ key: SymmetricKey, _ context: LAContext) throws {
        #if targetEnvironment(simulator)
        // The simulator has no passcode to bind an item to.
        let accessible = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        #else
        let accessible = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        #endif
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, accessible, .biometryCurrentSet, &error) else {
            throw error!.takeRetainedValue() as Error
        }
        var query = Keychain.query(PinVault.service, id)
        query[kSecAttrAccessControl] = access
        query[kSecUseAuthenticationContext] = context
        query[kSecValueData] = key.withUnsafeBytes { Data($0) }
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    private enum KeyAnswer { case key(SymmetricKey), canceled, gone }

    private static func readKey(_ id: String, _ context: LAContext) -> KeyAnswer {
        var query = Keychain.query(PinVault.service, id)
        query[kSecReturnData] = true
        query[kSecUseAuthenticationContext] = context
        var out: CFTypeRef?
        switch SecItemCopyMatching(query as CFDictionary, &out) {
        case errSecSuccess:
            guard let data = out as? Data, data.count == 32 else { return .gone }
            return .key(SymmetricKey(data: data))
        case errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed: return .canceled
        default: return .gone
        }
    }

    /// Asked without letting the keychain prompt: "not allowed" is the answer of an item that is there.
    private static func keyExists(_ id: String) -> Bool {
        let context = LAContext()
        context.interactionNotAllowed = true
        var query = Keychain.query(PinVault.service, id)
        query[kSecUseAuthenticationContext] = context
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    /// The PINs a call hands in; nil when they are not as expected.
    private static func items(_ call: CAPPluginCall) -> [PinVault.Item]? {
        guard let list = call.getArray("items"), list.count <= PinVault.maxItems else { return nil }
        var out: [PinVault.Item] = []
        for entry in list {
            guard let entry = entry as? JSObject, let id = entry["id"] as? String, PinVault.validId(id),
                  let secret = entry["secret"] as? String, !secret.isEmpty else { return nil }
            out.removeAll { $0.id == id }
            out.append(PinVault.Item(id: id, secret: secret, verified: entry["verified"] as? Bool ?? false))
        }
        return out
    }
}
