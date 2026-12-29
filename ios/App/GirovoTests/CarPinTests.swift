import XCTest

/// The PIN for the car (CarPinLock). The tests run without an app and so
/// without a keychain; what CarPin keeps there lies in a variable here.
final class CarPinTests: XCTestCase {
    private var kept: Data?
    private var readable = true
    private var writable = true
    private var pin: CarPinLock!

    override func setUp() {
        kept = nil
        readable = true
        writable = true
        pin = fresh()
    }

    /// As after a restart: only what was kept is still there.
    private func fresh() -> CarPinLock {
        CarPinLock(
            read: { [unowned self] in
                guard readable else { throw KeychainError(status: errSecInteractionNotAllowed) }
                return kept
            },
            write: { [unowned self] in
                guard writable else { return false }
                kept = $0
                return true
            })
    }

    func testSetsChecksAndRemoves() {
        XCTAssertFalse(pin.isSet)
        XCTAssertEqual(pin.check("1234"), .unavailable)
        XCTAssertTrue(pin.set("1234"))
        XCTAssertTrue(pin.isSet)
        XCTAssertEqual(pin.check("1234"), .right)
        XCTAssertEqual(pin.check("1235"), .wrong(left: 4))
        XCTAssertTrue(pin.set("8765"))
        XCTAssertEqual(pin.check("1234"), .wrong(left: 4))
        XCTAssertEqual(pin.check("8765"), .right)
        XCTAssertTrue(pin.set(nil))
        XCTAssertFalse(pin.isSet)
        XCTAssertNil(kept)
    }

    func testOnlyFourDigitsFromOneToEight() {
        XCTAssertTrue(pin.set("1188"))
        let before = kept
        for bad in ["", "123", "12345", "1230", "1239", "12a4", " 123", "１２３４", "1234\n", "٣٣٣٣"] {
            XCTAssertFalse(pin.set(bad), bad)
        }
        XCTAssertEqual(kept, before, "a PIN that is none leaves the old one")
    }

    func testLocksAfterFiveWrongTries() {
        XCTAssertTrue(pin.set("1234"))
        for left in [4, 3, 2, 1] {
            XCTAssertEqual(pin.check("1111"), .wrong(left: left))
            XCTAssertFalse(pin.isLocked)
        }
        XCTAssertEqual(pin.check("1111"), .locked)
        XCTAssertTrue(pin.isLocked)
        XCTAssertEqual(pin.check("1234"), .locked, "the right one opens it no more")
        pin = fresh()
        XCTAssertEqual(pin.check("1234"), .locked, "nor after a restart")
        // Set anew on the phone, the same one too.
        XCTAssertTrue(pin.set("1234"))
        XCTAssertFalse(pin.isLocked)
        XCTAssertEqual(pin.check("1234"), .right)
    }

    func testTheRightOneGivesTheTriesBack() {
        XCTAssertTrue(pin.set("1234"))
        for _ in 0..<4 { _ = pin.check("4321") }
        pin = fresh()
        XCTAssertEqual(pin.check("1234"), .right)
        XCTAssertEqual(pin.check("4321"), .wrong(left: 4))
    }

    func testATryThatCannotBeCountedIsNone() {
        XCTAssertTrue(pin.set("1234"))
        writable = false
        XCTAssertEqual(pin.check("1234"), .unavailable)
        XCTAssertFalse(pin.set("5678"))
        XCTAssertFalse(pin.set(nil))
        writable = true
        XCTAssertEqual(pin.check("1234"), .right)
    }

    func testAKeychainThatCannotBeReadOpensNothing() {
        XCTAssertTrue(pin.set("1234"))
        readable = false
        XCTAssertTrue(pin.isSet, "not reported missing")
        XCTAssertEqual(pin.check("1234"), .unavailable)
    }

    func testThePinItselfIsNotKept() throws {
        XCTAssertTrue(pin.set("1234"))
        let first = try XCTUnwrap(kept)
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: first) as? [String: Any])
        XCTAssertEqual(Set(table.keys), ["salt", "hash", "tries"])
        for key in ["salt", "hash"] {
            let data = try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(table[key] as? String)))
            XCTAssertNil(data.range(of: Data("1234".utf8)), key)
        }
        XCTAssertTrue(pin.set("1234"))
        XCTAssertNotEqual(kept, first, "a salt of its own each time")
    }

    /// The tests' bundle has no GirovoCarPlay, as an app built without the switch says NO.
    func testOffUnlessTheBuildSaysSo() { XCTAssertFalse(CarPin.available) }
}
