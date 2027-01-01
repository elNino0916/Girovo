import CryptoKit
import XCTest

/// Which kept PINs go, and when (PinVault): BiometricPlugin.java's rules.
final class VaultTests: XCTestCase {
    private let a = String(repeating: "a", count: 32)
    private let b = String(repeating: "b", count: 32)
    private let c = String(repeating: "c", count: 32)
    private var folder: URL!
    private var keys: [String: SymmetricKey] = [:]
    private var vault: PinVault!

    override func setUp() {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        keys = [:]
        vault = PinVault(
            pins: Shelf("pins.json", folder: folder), notes: Shelf("notes.json", folder: folder),
            keyExists: { [unowned self] in keys[$0] != nil }, deleteKey: { [unowned self] in keys[$0] = nil })
    }

    override func tearDown() { try? FileManager.default.removeItem(at: folder) }

    private func item(_ id: String, _ secret: String, verified: Bool = true) -> PinVault.Item { .init(id: id, secret: secret, verified: verified) }

    private func enroll(_ id: String, _ items: [PinVault.Item]) throws {
        let key = SymmetricKey(size: .bits256)
        keys[id] = key
        try vault.store(id, items, key: key, fresh: "k1:x")
    }

    func testNamesAreHashes() {
        XCTAssertTrue(PinVault.validId(a))
        for bad in ["", "a", a + "a", a.uppercased(), String(repeating: "g", count: 32), "../" + String(repeating: "a", count: 29)] {
            XCTAssertFalse(PinVault.validId(bad), bad)
        }
        XCTAssertFalse(PinVault.validId(nil))
    }

    func testOpensWhatItSealed() throws {
        try enroll(a, [item(a, "12345"), item(b, "Käse€")])
        let own = try XCTUnwrap(vault.open(a, holder: a, key: keys[a]!))
        XCTAssertEqual(own.own, "12345")
        XCTAssertEqual(own.others.map(\.secret), ["Käse€"])
        // Kept only beside another one: opened through it, and alone.
        XCTAssertFalse(vault.isEntry(b))
        XCTAssertEqual(vault.holder(of: b), a)
        let beside = try XCTUnwrap(vault.open(b, holder: a, key: keys[a]!))
        XCTAssertEqual(beside.own, "Käse€")
        XCTAssertTrue(beside.others.isEmpty)
        // No PIN lies there to read.
        let file = try String(contentsOf: folder.appendingPathComponent("pins.json"), encoding: .utf8)
        XCTAssertFalse(file.contains("12345"))
    }

    func testAPinDoesNotPassForAnother() throws {
        try enroll(a, [item(a, "12345"), item(b, "67890")])
        vault.pins.change { $0[PinVault.itemName(a, a)] = $0[PinVault.itemName(a, b)] }
        XCTAssertNil(vault.open(a, holder: a, key: keys[a]!))
        XCTAssertNil(PinVault.open("nonsense", keys[a]!, "x"))
    }

    func testANewEntryReplacesTheOldOneWhole() throws {
        try enroll(a, [item(a, "1"), item(b, "2")])
        try enroll(a, [item(a, "3")])
        XCTAssertEqual(vault.open(a, holder: a, key: keys[a]!)?.others.count, 0)
    }

    func testARefusedPinGoesEverywhere() throws {
        try enroll(a, [item(a, "1"), item(b, "2")])
        try enroll(b, [item(b, "2"), item(c, "3")])
        vault.noteRefused(b)
        XCTAssertEqual(vault.refusedLogins, [b])
        vault.dropRefused()
        XCTAssertFalse(vault.isEntry(b))
        XCTAssertNil(keys[b])
        XCTAssertNil(vault.holder(of: b))
        XCTAssertNil(vault.holder(of: c), "kept beside b, whose entry is one piece")
        XCTAssertEqual(vault.open(a, holder: a, key: keys[a]!)?.own, "1")
        // Said once, to each that lost it.
        XCTAssertTrue(vault.wasDropped(b, consume: false))
        XCTAssertTrue(vault.wasDropped(b, consume: true))
        XCTAssertFalse(vault.wasDropped(b, consume: true))
        XCTAssertTrue(vault.wasDropped(c, consume: true))
        XCTAssertFalse(vault.wasDropped(a, consume: true))
    }

    func testAPinTheBankTookSettlesTheNote() throws {
        try enroll(a, [item(a, "1"), item(b, "old")])
        vault.noteRefused(b)
        // Not asked yet: the note stays, and takes the copy with it.
        try enroll(c, [item(c, "3"), item(b, "new", verified: false)])
        XCTAssertEqual(vault.refusedLogins, [b])
        try enroll(c, [item(c, "3"), item(b, "new")])
        XCTAssertEqual(vault.refusedLogins, [])
        XCTAssertEqual(vault.holder(of: b), c, "the old copy beside a is gone")
        vault.dropRefused()
        XCTAssertEqual(vault.open(b, holder: c, key: keys[c]!)?.own, "new")
    }

    func testNotesDoNotGrowForever() {
        for n in 0..<(PinVault.maxNotes + 5) {
            vault.noteRefused(String(format: "%032x", n), at: Date(timeIntervalSince1970: Double(n)))
        }
        XCTAssertEqual(vault.refusedLogins.count, PinVault.maxNotes)
        XCTAssertFalse(vault.refusedLogins.contains(String(format: "%032x", 0)))
        vault.noteRefused("not a hash")
        XCTAssertEqual(vault.refusedLogins.count, PinVault.maxNotes)
    }

    func testRemovingTakesEveryCopy() throws {
        try enroll(a, [item(a, "1"), item(b, "2"), item(c, "3")])
        try enroll(b, [item(b, "2")])
        vault.remove(c, beside: a)
        XCTAssertNil(vault.holder(of: c))
        vault.remove(b)
        XCTAssertNil(vault.holder(of: b))
        XCTAssertTrue(vault.isEntry(a))
        vault.removeAll()
        XCTAssertTrue(vault.pins.all.isEmpty)
        XCTAssertTrue(keys.isEmpty)
    }
}
