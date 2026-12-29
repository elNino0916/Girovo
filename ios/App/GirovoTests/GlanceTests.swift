import XCTest

final class GlanceStoreTests: XCTestCase {
    override func setUp() { GlanceStore.turn(on: false) }
    override func tearDown() { GlanceStore.turn(on: false) }

    func testOffKeepsNothing() {
        XCTAssertFalse(GlanceStore.isOn)
        XCTAssertFalse(GlanceStore.save(.sample))
        XCTAssertNil(GlanceStore.glance)
        XCTAssertFalse(GlanceStore.isOn, "saving does not turn it on")
        XCTAssertEqual(GlanceAnswer.now, .off)
    }

    func testOnSaveClear() {
        XCTAssertTrue(GlanceStore.turn(on: true))
        XCTAssertEqual(GlanceAnswer.now, .empty)
        XCTAssertTrue(GlanceStore.save(.sample))
        XCTAssertEqual(GlanceStore.glance, .sample)
        XCTAssertTrue(GlanceStore.turn(on: true))
        XCTAssertEqual(GlanceAnswer.now, .known(.sample), "on again changes nothing")
        XCTAssertTrue(GlanceStore.save(nil))
        XCTAssertTrue(GlanceStore.isOn)
        XCTAssertEqual(GlanceAnswer.now, .empty)
    }

    func testOffDeletes() throws {
        let file = Storage.folder.appendingPathComponent("glance.json")
        GlanceStore.turn(on: true)
        GlanceStore.save(.sample)
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
        XCTAssertEqual(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertTrue(GlanceStore.turn(on: false))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        GlanceStore.turn(on: true)
        XCTAssertNil(GlanceStore.glance, "the old figure does not come back")
    }

    func testSane() {
        XCTAssertTrue(Glance.sample.isSane)
        var glance = Glance.sample
        glance.amount = ""
        XCTAssertFalse(glance.isSane)
        glance = .sample
        glance.stamp = String(repeating: "x", count: Glance.maxText + 1)
        XCTAssertFalse(glance.isSane)
        glance = .sample
        glance.next[1].name = String(repeating: "x", count: Glance.maxText + 1)
        XCTAssertFalse(glance.isSane)
        glance.next = Array(repeating: Glance.sample.next[0], count: Glance.maxNext)
        XCTAssertTrue(glance.isSane)
        glance.next.append(Glance.sample.next[0])
        XCTAssertFalse(glance.isSane)
    }
}

final class GlancePluginTests: XCTestCase {
    private let page: [AnyHashable: Any] = [
        "title": "Gesamtsaldo", "amount": "1.234,56 €", "stamp": "Stand 29. Dez., 14:05 Uhr", "nextTitle": "Als Nächstes",
        "next": [["name": "Netflix", "amount": "−12,99 €", "day": "Morgen"], ["name": "Miete", "amount": "−800,00 €", "day": "3. Jan."]],
    ]

    func testReadsWhatThePageSays() {
        XCTAssertEqual(GlancePlugin.glance(page), .sample)
        for (key, bad) in [("amount", ""), ("amount", 12), ("title", NSNull()), ("next", "none"), ("next", [["name": "Netflix"]])] as [(String, Any)] {
            var odd = page
            odd[key] = bad
            XCTAssertNil(GlancePlugin.glance(odd), "\(key): \(bad)")
        }
        XCTAssertNil(GlancePlugin.glance([:]))
    }

    func testCarPin() {
        for good in ["1234", "8888", "1111"] { XCTAssertTrue(GlancePlugin.isCarPin(good), good) }
        for bad in ["", "123", "12345", "1290", "0123", "12a4", " 123", "١٢٣٤"] { XCTAssertFalse(GlancePlugin.isCarPin(bad), bad) }
    }

    func testWhatTheWatchHears() throws {
        let now = Date(timeIntervalSince1970: 1_000)
        let context = WatchLink.context(.sample, on: true, at: now)
        XCTAssertEqual(try JSONDecoder().decode(Glance.self, from: XCTUnwrap(context["glance"] as? Data)), .sample)
        XCTAssertEqual(WatchLink.context(nil, on: true, at: now)["glance"] as? Data, Data(), "on, with nothing to say yet")
        let gone = WatchLink.context(nil, on: false, at: now)
        XCTAssertNil(gone["glance"])
        XCTAssertNotEqual(gone as NSDictionary, WatchLink.context(nil, on: false, at: now + 1) as NSDictionary, "iOS would not send it twice")
    }
}

final class SiriTests: XCTestCase {
    func testBalance() {
        XCTAssertEqual(GlanceAnswer.balance(of: .sample), "Gesamtsaldo: 1.234,56 €. Stand 29. Dez., 14:05 Uhr.")
        var glance = Glance.sample
        glance.amount = "−1.234,56 €"
        glance.stamp = ""
        XCTAssertEqual(GlanceAnswer.balance(of: glance), "Gesamtsaldo: minus 1.234,56 €.")
        glance.title = ""
        XCTAssertEqual(GlanceAnswer.balance(of: glance), "minus 1.234,56 €.")
    }

    func testUpcoming() {
        XCTAssertEqual(GlanceAnswer.upcoming(of: .sample), "Als Nächstes: Netflix, minus 12,99 €, Morgen. Miete, minus 800,00 €, 3. Jan.")
    }

    func testAMinusIsHeard() {
        XCTAssertEqual(GlanceAnswer.spoken("−€12.99"), "minus €12.99")
        XCTAssertEqual(GlanceAnswer.spoken("-12,99 €"), "minus 12,99 €")
        XCTAssertEqual(GlanceAnswer.spoken("+12,99 €"), "+12,99 €")
        XCTAssertEqual(GlanceAnswer.spoken("0,00 €"), "0,00 €")
    }

    /// The whole answer, as Siri gets it; what is missing is a key of Localizable.strings.
    func testAnswers() {
        XCTAssertEqual(String(localized: GlanceAnswer.known(.sample).balance), GlanceAnswer.balance(of: .sample))
        XCTAssertEqual(String(localized: GlanceAnswer.known(.sample).upcoming), GlanceAnswer.upcoming(of: .sample))
        var glance = Glance.sample
        glance.next = [.init(name: "100 % Öko %@", amount: "−1,00 €", day: "Heute")]
        XCTAssertEqual(String(localized: GlanceAnswer.known(glance).upcoming), "Als Nächstes: 100 % Öko %@, minus 1,00 €, Heute.")
        glance.next = []
        XCTAssertEqual(GlanceAnswer.known(glance).upcoming.key, "intent.next.none")
        XCTAssertEqual(GlanceAnswer.off.balance.key, "intent.off %@")
        XCTAssertEqual(GlanceAnswer.off.upcoming.key, "intent.off %@")
        XCTAssertEqual(GlanceAnswer.empty.balance.key, "intent.empty %@")
        XCTAssertEqual(GlanceAnswer.empty.upcoming.key, "intent.empty %@")
    }

    /// Siri opens the same three forms as the icon, and nothing else.
    func testLaunches() {
        let inbox = LaunchInbox()
        XCTAssertTrue(inbox.add(kind: "transfer"))
        XCTAssertFalse(inbox.add(kind: "file"))
        XCTAssertFalse(inbox.add(kind: ""))
        var heard: [String] = []
        inbox.deliver { heard.append($0["kind"] as? String ?? "") }
        XCTAssertEqual(heard, ["transfer"])
    }
}

private extension Glance {
    static let sample = Glance(
        title: "Gesamtsaldo", amount: "1.234,56 €", stamp: "Stand 29. Dez., 14:05 Uhr", nextTitle: "Als Nächstes",
        next: [
            .init(name: "Netflix", amount: "−12,99 €", day: "Morgen"),
            .init(name: "Miete", amount: "−800,00 €", day: "3. Jan."),
        ])
}
