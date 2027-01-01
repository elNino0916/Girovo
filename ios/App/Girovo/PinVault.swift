import CryptoKit
import Foundation

/// What the kept PINs are held in, and which of them have to go. The iPhone's
/// half of BiometricPlugin.java, without the part that asks for a face
/// (BiometricPlugin.swift): so it can be tested (GirovoTests/PinVaultTests).
///
/// A login has an entry named by its hash ("<id>") and, under it, its PIN and
/// those of the further banks beside it ("<holder>/<id>"), each sealed with
/// the entry's data key and bound to its name. The data key alone is in the
/// keychain, where only a face or finger enrolled today opens it.
struct PinVault {
    static let service = "girovo.pin"
    /// The login itself and the further banks beside it (lib/linked-banks.ts LINKED_BANK_LIMITS).
    static let maxItems = 9
    /// "refused/<id>": when the bank was found to have turned that login's kept PIN down.
    private static let refused = "refused/"
    /// "dropped/<id>": that login's copies went for a note, not said yet (has).
    private static let dropped = "dropped/"
    /// Far more logins than a phone has; the oldest note goes for a new one.
    static let maxNotes = 64

    /// The entries ("<id>": which biometry the key was made under) and the sealed PINs.
    let pins: Shelf
    /// Hashed names and times only — never a PIN.
    let notes: Shelf
    /// Whether an entry's key is still in the keychain, and how it is deleted.
    var keyExists: (String) -> Bool
    var deleteKey: (String) -> Void

    static func validId(_ id: String?) -> Bool {
        guard let id, id.utf8.count == 32 else { return false }
        return id.utf8.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }

    static func itemName(_ holder: String, _ id: String) -> String { "\(holder)/\(id)" }

    // MARK: - Notes about refused PINs

    /// The logins noted, with the time of the note.
    private func times() -> [String: Double] {
        var out: [String: Double] = [:]
        for (name, value) in notes.all where name.hasPrefix(Self.refused) {
            out[String(name.dropFirst(Self.refused.count))] = Double(value) ?? 0
        }
        return out
    }

    var refusedLogins: Set<String> { Set(times().keys) }

    /// The check for new Umsätze: the bank turned the kept PIN of `id` down
    /// just now. Written at once: iOS may end the check any moment.
    func noteRefused(_ id: String, at time: Date = Date()) {
        guard Self.validId(id) else { return }
        var known = times()
        known[id] = nil
        var gone: [String] = []
        while known.count >= Self.maxNotes, let oldest = known.min(by: { $0.value < $1.value })?.key {
            known[oldest] = nil
            gone.append(oldest)
        }
        notes.change { table in
            for login in gone { table[Self.refused + login] = nil }
            table[Self.refused + id] = String(time.timeIntervalSince1970)
        }
    }

    /// What has to go for the noted logins, of everything stored: a noted
    /// login's entry — one piece, so everything beside it goes with it — and a
    /// noted login's PIN beside another one. Whenever they were stored: a note
    /// is settled as soon as a PIN the bank took is stored for the login
    /// (settleNotes), so a copy newer than its note only lives for the moment
    /// between the two writes, and deleting that one costs typing the PIN —
    /// never a wrong try.
    static func refusedCopies(_ names: Set<String>, _ refused: Set<String>) -> [String] {
        names.filter { name in
            let parts = name.split(separator: "/", maxSplits: 1).map(String.init)
            if parts.count == 1 { return refused.contains(name) }
            return parts[0] != parts[1] && refused.contains(parts[1])
        }.sorted()
    }

    /// The logins that lose their Face ID login with `name`, for each to be
    /// told once: the login it keeps a PIN of and, for an entry, every further
    /// bank kept beside it.
    static func loginsLosing(_ name: String, _ names: Set<String>) -> Set<String> {
        if let slash = name.firstIndex(of: "/") { return [String(name[name.index(after: slash)...])] }
        let beside = itemName(name, "")
        return Set([name] + names.filter { $0.hasPrefix(beside) }.map { String($0.dropFirst(beside.count)) })
    }

    /// Before a PIN is looked up: every copy of a PIN the bank was noted to
    /// have refused is deleted instead, and each login that lost its Face ID
    /// login with it is kept for the login form to say once.
    func dropRefused() {
        let refused = refusedLogins
        guard !refused.isEmpty else { return }
        let names = Set(pins.all.keys)
        var lost: Set<String> = []
        for name in Self.refusedCopies(names, refused) {
            lost.formUnion(Self.loginsLosing(name, names))
            drop(name)
        }
        guard !lost.isEmpty else { return }
        notes.change { table in for login in lost { table[Self.dropped + login] = "1" } }
    }

    private func drop(_ name: String) {
        if name.contains("/") { pins.change { $0[name] = nil } } else { forget(name) }
    }

    /// `logins`' PINs were just written beside `holder` — PINs the bank took.
    /// Only now, with them on disk, does a note about one of them go: first
    /// the copies of that login's old PIN kept elsewhere, then the note. A
    /// kill in between leaves the note with every copy, which the next lookup
    /// deletes — never an old copy without its note.
    func settleNotes(_ holder: String, _ logins: Set<String>) {
        let settled = refusedLogins.intersection(logins)
        guard !settled.isEmpty else { return }
        let beside = Self.itemName(holder, "")
        for name in Self.refusedCopies(Set(pins.all.keys), settled) where name != holder && !name.hasPrefix(beside) { drop(name) }
        notes.change { table in
            for login in settled {
                table[Self.refused + login] = nil
                table[Self.dropped + login] = nil
            }
        }
    }

    /// Whether `id` lost its Face ID login for a refused PIN; `consume`: said now, and not again.
    func wasDropped(_ id: String, consume: Bool) -> Bool {
        guard notes[Self.dropped + id] != nil else { return false }
        if consume { notes.change { $0[Self.dropped + id] = nil } }
        return true
    }

    // MARK: - Entries

    /// Whether `id` has an entry of its own whose key is still there.
    func isEntry(_ id: String) -> Bool { pins[id] != nil && keyExists(id) }

    /// The login whose entry keeps `item`'s PIN beside its own; nil when none does.
    func holder(of item: String) -> String? {
        pins.all.keys.sorted().lazy
            .compactMap { name -> String? in
                let parts = name.split(separator: "/", maxSplits: 1).map(String.init)
                return parts.count == 2 && parts[1] == item && parts[0] != item ? parts[0] : nil
            }
            .first(where: isEntry)
    }

    /// `id`'s entry: its key and every PIN kept beside it.
    func forget(_ id: String) {
        deleteKey(id)
        let beside = Self.itemName(id, "")
        pins.change { table in table = table.filter { $0.key != id && !$0.key.hasPrefix(beside) } }
    }

    /// `id`'s entry with everything beside it, and `id`'s PIN wherever it is kept beside another login.
    func remove(_ id: String) {
        forget(id)
        pins.change { table in table = table.filter { !$0.key.hasSuffix("/\(id)") } }
        notes.change { table in
            table[Self.refused + id] = nil
            table[Self.dropped + id] = nil
        }
    }

    func remove(_ item: String, beside id: String) { pins.change { $0[Self.itemName(id, item)] = nil } }

    func removeAll() {
        for name in pins.all.keys where !name.contains("/") { deleteKey(name) }
        pins.clear()
        notes.clear()
    }

    /// Stores `items` under `key`: beside what is there, or (`fresh`, the biometry the key was made under) as `id`'s new entry.
    func store(_ id: String, _ items: [Item], key: SymmetricKey, fresh: String? = nil) throws {
        let sealed = try items.map { ($0.id, try Self.seal($0.secret, key, Self.itemName(id, $0.id))) }
        let beside = Self.itemName(id, "")
        let written = pins.change { table in
            if let fresh {
                table = table.filter { !$0.key.hasPrefix(beside) }
                table[id] = fresh
            }
            for (item, box) in sealed { table[Self.itemName(id, item)] = box }
        }
        guard written else { throw VaultError.notSaved }
        settleNotes(id, Set(items.filter(\.verified).map(\.id)))
    }

    /// `id`'s PIN beside `holder` — and, opened through its own entry, every
    /// other one beside it. nil when its own does not open; one that does not is deleted.
    func open(_ id: String, holder: String, key: SymmetricKey) -> (own: String, others: [Item])? {
        let table = pins.all
        func item(_ item: String) -> String? {
            let name = Self.itemName(holder, item)
            guard let box = table[name] else { return nil }
            if let secret = Self.open(box, key, name) { return secret }
            pins.change { $0[name] = nil }
            return nil
        }
        guard let own = item(id) else { return nil }
        guard holder == id else { return (own, []) }
        let beside = Self.itemName(id, "")
        let others = table.keys.filter { $0.hasPrefix(beside) && $0 != Self.itemName(id, id) }.sorted().compactMap { name -> Item? in
            let other = String(name.dropFirst(beside.count))
            return item(other).map { Item(id: other, secret: $0, verified: false) }
        }
        return (own, others)
    }

    /// One PIN, by its name. `verified`: the bank took it, and only then does it settle a note
    /// (a further bank opened on its remembered device has not been asked yet).
    struct Item {
        let id: String
        let secret: String
        let verified: Bool
    }

    enum VaultError: Error { case notSaved }

    /// One PIN under the data key, bound to its name so it cannot pass for another login's.
    static func seal(_ secret: String, _ key: SymmetricKey, _ name: String) throws -> String {
        try AES.GCM.seal(Data(secret.utf8), using: key, authenticating: Data(name.utf8)).combined!.base64EncodedString()
    }

    static func open(_ box: String, _ key: SymmetricKey, _ name: String) -> String? {
        guard let data = Data(base64Encoded: box), let sealed = try? AES.GCM.SealedBox(combined: data),
              let plain = try? AES.GCM.open(sealed, using: key, authenticating: Data(name.utf8)) else { return nil }
        return String(data: plain, encoding: .utf8)
    }
}
