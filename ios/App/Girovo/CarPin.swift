import CryptoKit
import Foundation
import Security

extension Notification.Name {
    /// The PIN for the car was set, changed or removed: a car screen that is open asks again (CarPlayScene).
    static let carPinChanged = Notification.Name("carPinChanged")
}

/// The PIN Girovo asks for in CarPlay. The user sets it in Einstellungen on
/// the phone; it opens the car's screen and nothing else.
///
/// Only in a build with GIROVO_CARPLAY=1 (scripts/ios-edition.mjs): Apple has
/// no CarPlay category for banks, and an app without the granted entitlement
/// cannot be signed for a phone.
enum CarPin {
    static let service = "girovo.carpin"

    enum Result: Equatable {
        case right
        /// How many tries are left before it locks.
        case wrong(left: Int)
        case locked
        /// None is set, or the keychain cannot be read or written now.
        case unavailable
    }

    static var available: Bool { Bundle.main.object(forInfoDictionaryKey: "GirovoCarPlay") as? String == "YES" }

    private static let lock = CarPinLock(
        read: { try Keychain.read(service, "pin") },
        write: { data in
            guard let data else {
                let status = SecItemDelete(Keychain.query(service, "pin") as CFDictionary)
                return status == errSecSuccess || status == errSecItemNotFound
            }
            // Changed in place: deleted and added again, a crash in between would lose the count of tries.
            let status = SecItemUpdate(Keychain.query(service, "pin") as CFDictionary, [kSecValueData: data] as CFDictionary)
            if status == errSecSuccess { return true }
            guard status == errSecItemNotFound else { return false }
            return (try? Keychain.add(service, "pin", data, accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)) != nil
        })

    static var isSet: Bool { lock.isSet }
    /// Too many wrong tries: only a PIN set anew on the phone opens it again.
    static var isLocked: Bool { lock.isLocked }

    /// nil removes it. false for a PIN that is none, or when it could not be kept.
    static func set(_ pin: String?) -> Bool {
        guard lock.set(pin) else { return false }
        NotificationCenter.default.post(name: .carPinChanged, object: nil)
        return true
    }

    /// Takes a moment, on purpose: not for the main thread.
    static func check(_ pin: String) -> Result { lock.check(pin) }
}

/// CarPin's rules, apart from the keychain they are kept in.
final class CarPinLock: @unchecked Sendable {
    static let length = 4
    static let maxTries = 5

    private struct Kept: Codable {
        var salt: Data
        var hash: Data
        /// Wrong tries since the last right one. Beside the hash, so a restart does not give new ones.
        var tries: Int
    }

    private let lock = NSLock()
    private let read: () throws -> Data?
    private let write: (Data?) -> Bool

    init(read: @escaping () throws -> Data?, write: @escaping (Data?) -> Bool) {
        self.read = read
        self.write = write
    }

    /// Four digits from 1 to 8: a CarPlay grid has eight buttons at most.
    static func valid(_ pin: String) -> Bool {
        pin.utf8.count == length && pin.utf8.allSatisfy { (UInt8(ascii: "1")...UInt8(ascii: "8")).contains($0) }
    }

    /// Also true when the keychain cannot be read: a PIN that may be there is not reported missing.
    var isSet: Bool {
        lock.withLock {
            do { return try read() != nil } catch { return true }
        }
    }

    var isLocked: Bool {
        lock.withLock { (kept()?.tries ?? 0) >= Self.maxTries }
    }

    func set(_ pin: String?) -> Bool {
        guard let pin else { return lock.withLock { write(nil) } }
        guard Self.valid(pin) else { return false }
        let salt = random(16)
        guard let hash = Self.hash(pin, salt) else { return false }
        return lock.withLock { save(Kept(salt: salt, hash: hash, tries: 0)) }
    }

    func check(_ pin: String) -> CarPin.Result {
        lock.withLock {
            guard var kept = kept() else { return .unavailable }
            guard kept.tries < Self.maxTries else { return .locked }
            // Counted before it is looked at: ending the app in between saves no try.
            kept.tries += 1
            guard save(kept) else { return .unavailable }
            guard let hash = Self.hash(pin, kept.salt) else { return .unavailable }
            // CryptoKit compares in constant time.
            if SymmetricKey(data: hash) == SymmetricKey(data: kept.hash) {
                kept.tries = 0
                // Not saved, the right one has cost a try; it is right all the same.
                _ = save(kept)
                return .right
            }
            let left = Self.maxTries - kept.tries
            return left > 0 ? .wrong(left: left) : .locked
        }
    }

    private func kept() -> Kept? {
        (try? read()).flatMap { $0 }.flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
    }

    private func save(_ kept: Kept) -> Bool {
        (try? JSONEncoder().encode(kept)).map(write) ?? false
    }

    /// 4096 PINs are soon tried by whoever has this. What protects it is the
    /// keychain and the count; the slow hash keeps the PIN itself from lying there.
    private static func hash(_ pin: String, _ salt: Data) -> Data? {
        Scrypt.key(password: Data(pin.utf8), salt: salt, n: 1 << 14, r: 8, p: 1, length: 32)
    }
}
