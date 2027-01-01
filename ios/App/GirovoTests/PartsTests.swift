import PDFKit
import XCTest

final class ScryptTests: XCTestCase {
    private func hex(_ data: Data?) -> String? { data.map { $0.map { String(format: "%02x", $0) }.joined() } }

    /// RFC 7914, section 12.
    func testVectors() {
        XCTAssertEqual(
            hex(Scrypt.key(password: Data(), salt: Data(), n: 16, r: 1, p: 1, length: 64)),
            "77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906")
        XCTAssertEqual(
            hex(Scrypt.key(password: Data("password".utf8), salt: Data("NaCl".utf8), n: 1024, r: 8, p: 16, length: 64)),
            "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640")
        XCTAssertEqual(
            hex(Scrypt.key(password: Data("pleaseletmein".utf8), salt: Data("SodiumChloride".utf8), n: 16384, r: 8, p: 1, length: 64)),
            "7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887")
    }

    func testRefusesACostThatIsNone() {
        for (n, r, p) in [(0, 8, 1), (3, 8, 1), (1 << 24, 8, 1), (16, 0, 1), (16, 8, 0)] {
            XCTAssertNil(Scrypt.key(password: Data(), salt: Data(), n: n, r: r, p: p, length: 32))
        }
    }

    /// The cost a device profile has (lib/crypto-box.ts).
    func testIsQuickEnough() {
        let start = Date()
        XCTAssertNotNil(Scrypt.key(password: Data("12345".utf8), salt: Data("0123456789abcdef".utf8), n: 32768, r: 8, p: 1, length: 32))
        print("scrypt 2^15: \(Date().timeIntervalSince(start)) s")
    }
}

final class ShelfTests: XCTestCase {
    private let token = String(repeating: "0", count: 32)

    private func ask(_ url: String, _ method: String = "GET", token: String? = nil) -> ShelfRequest? {
        ShelfRequest(method: method, url: url, token: token ?? self.token, body: Data())
    }

    func testOnlyTheShelf() {
        XCTAssertNotNil(ask("http://192.168.1.20:47100/girovo-sync/v1/abc"))
        XCTAssertNotNil(ask("http://10.0.0.2:47100/girovo-sync/v1/abc.doc", "DELETE"))
        XCTAssertNotNil(ask("http://172.16.0.2:47100/girovo-sync/v1/abc", "PUT"))
        for bad in [
            "https://192.168.1.20:47100/girovo-sync/v1/a", "http://8.8.8.8:47100/girovo-sync/v1/a", "http://172.32.0.1:47100/girovo-sync/v1/a",
            "http://example.de:47100/girovo-sync/v1/a", "http://192.168.1.20/girovo-sync/v1/a", "http://192.168.1.20:80/girovo-sync/v1/a",
            "http://192.168.1.20:47100/other", "http://192.168.1.20:47100/girovo-sync/v1/../x", "http://a@192.168.1.20:47100/girovo-sync/v1/a",
            "http://192.168.1:47100/girovo-sync/v1/a", "http://192.168.1.300:47100/girovo-sync/v1/a", "http://127.0.0.1:47100/girovo-sync/v1/a", "",
        ] { XCTAssertNil(ask(bad), bad) }
        XCTAssertNil(ask("http://192.168.1.20:47100/girovo-sync/v1/abc", "DELETE"))
        XCTAssertNil(ask("http://192.168.1.20:47100/girovo-sync/v1/abc", "POST"))
        XCTAssertNil(ask("http://192.168.1.20:47100/girovo-sync/v1/abc", token: "x\r\nHost: a"))
    }

    func testNothingSlipsIntoTheHead() {
        let odd = ask("http://192.168.1.20:47100/girovo-sync/v1/a%0d%0aX:1")
        let head = odd.map { String(decoding: $0.bytes, as: UTF8.self) }
        XCTAssertEqual(head?.components(separatedBy: "\r\n").count, 8)
    }

    func testReadsAnAnswer() throws {
        let plain = try ShelfAnswer(Data("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabcd".utf8))
        XCTAssertEqual(plain.status, 200)
        XCTAssertEqual(plain.body, Data("abc".utf8))
        let chunked = try ShelfAnswer(Data("HTTP/1.1 404 No\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2;x=1\r\nde\r\n0\r\n\r\n".utf8))
        XCTAssertEqual(chunked.status, 404)
        XCTAssertEqual(chunked.body, Data("abcde".utf8))
        for bad in ["", "HTTP/1.1 200 OK\r\n", "SSH-2.0\r\n\r\n", "HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nabc", "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\nabc"] {
            XCTAssertThrowsError(try ShelfAnswer(Data(bad.utf8)), bad)
        }
    }
}

final class DocumentTests: XCTestCase {
    @MainActor
    func testAPdfHasItsPagesAndMarks() throws {
        let text = UISimpleTextPrintFormatter(text: String(repeating: "Kontoauszug\n", count: 200))
        let data = try XCTUnwrap(Paper.pdf(of: text, title: "Test", marks: .init(left: "Testbank · DE02", right: "Ref 1 · Seite {page} von {pages}")))
        let pdf = try XCTUnwrap(PDFDocument(data: data))
        XCTAssertGreaterThan(pdf.pageCount, 1)
        XCTAssertEqual(pdf.page(at: 0)?.bounds(for: .mediaBox).width ?? 0, 595.28, accuracy: 0.5)
        XCTAssertTrue(pdf.page(at: 1)?.string?.contains("Seite 2 von \(pdf.pageCount)") == true, pdf.page(at: 1)?.string ?? "")
    }

    func testFileNames() {
        XCTAssertEqual(DevicePlugin.fileName("a/b:c.pdf"), "a_b_c.pdf")
        XCTAssertEqual(DevicePlugin.fileName(".."), "_..")
        XCTAssertEqual(DevicePlugin.fileName(""), "_")
    }

    func testAPageAsAPicture() throws {
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 595, height: 842)).pdfData { context in
            context.beginPage()
            UIColor.black.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 100, height: 100))
        }
        let page = try XCTUnwrap(PDFDocument(data: pdf)?.page(at: 0))
        let image = try XCTUnwrap(LaunchPlugin.png(of: page).flatMap(UIImage.init(data:)))
        XCTAssertEqual(image.size.width, 1653, accuracy: 2)
        // The black square is at the top left, upright, and the rest is paper.
        XCTAssertLessThan(try brightness(image, 50, 50), 0.1)
        XCTAssertGreaterThan(try brightness(image, 50, 2200), 0.9)
    }

    private func brightness(_ image: UIImage, _ x: Int, _ y: Int) throws -> CGFloat {
        let one = try XCTUnwrap(image.cgImage?.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)))
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        context?.draw(one, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return CGFloat(pixel[0]) / 255
    }
}

final class BackgroundTests: XCTestCase {
    private var said: String?

    private func run(_ script: String) -> Bool {
        let ended = expectation(description: "ended")
        let result = Guarded(false)
        let check = BackgroundCheck()
        check.start(script: script) { finished in
            result.with { $0 = finished }
            ended.fulfill()
        }
        wait(for: [ended], timeout: 20)
        said = check.ended
        return result()
    }

    func testAScriptWithTimersAndPromises() {
        XCTAssertTrue(run("""
        const order = [];
        const off = setTimeout(() => order.push('off'), 1);
        clearTimeout(off);
        setTimeout(() => { order.push('b'); Promise.resolve().then(() => order.push('c')); }, 20);
        setTimeout(() => order.push('a'), 5);
        setTimeout(() => {
          const right = order.join('') === 'abc' && GirovoBg.readFile('../x') === null && JSON.parse(GirovoBg.http('{"url":"http://a.de"}')).code === 'ERR_TLS_REQUIRED'
            && atobLength(GirovoBg.random(32)) === 32 && GirovoBg.scrypt('', '', 16, 1, 1, 32) === 'd9ZXYjhleyA7GcpCwYoEl/FrSETjB0ro39/6P+3iFEI=';
          GirovoBg.done(right ? 'fine' : 'failed');
        }, 60);
        const atobLength = (s) => s.replace(/=/g, '').length * 3 >> 2;
        """))
    }

    func testAFaultEndsIt() {
        XCTAssertFalse(run("setTimeout(() => { throw new Error('x') }, 1); setTimeout(() => {}, 100000)"))
        XCTAssertFalse(run("GirovoBg.done('failed')"))
        XCTAssertFalse(run("1 +"))
    }

    /// The app's own script, in the engine it is for: with no box it finds nothing and says so.
    func testTheAppsOwnScript() throws {
        guard let path = ProcessInfo.processInfo.environment["GIROVO_BACKGROUND_JS"] else { throw XCTSkip("no script given") }
        BackgroundState.writeBox(nil)
        XCTAssertTrue(run(try String(contentsOfFile: path, encoding: .utf8)), said ?? "")
        print("background: \(said ?? "")")
    }
}

final class PlannedNoticeTests: XCTestCase {
    private func notice(_ key: String, at: Date?) -> BackgroundState.Payload.Notice {
        .init(key: key, title: "Morgen erwartet: Netflix", text: "Abbuchung", lines: [], kind: "upcoming", at: at.map { $0.timeIntervalSince1970 * 1000 })
    }

    /// At its moment by the calendar; what is past or has no moment is left out.
    func testPlansOnlyWhatIsAhead() throws {
        let now = Date()
        let ahead = try XCTUnwrap(Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: now.addingTimeInterval(3 * 86400)))
        let requests = BackgroundState.planned([notice("a", at: ahead), notice("b", at: now.addingTimeInterval(-60)), notice("c", at: nil)], after: now)
        XCTAssertEqual(requests.map(\.identifier), ["girovo.upcoming.a"])
        let trigger = try XCTUnwrap(requests[0].trigger as? UNCalendarNotificationTrigger)
        XCTAssertEqual(trigger.nextTriggerDate(), ahead)
        XCTAssertFalse(trigger.repeats)
        XCTAssertEqual(requests[0].content.body, "Abbuchung")
    }
}

final class TabBarTests: XCTestCase {
    /// The page's accent arrives as its colour roles are written.
    func testColours() {
        XCTAssertEqual(UIColor(hex: "#006b59"), UIColor(red: 0, green: 107 / 255, blue: 89 / 255, alpha: 1))
        for wrong in ["", "006b59", "#06b", "#gg6b59", "rgb(0 0 0)"] { XCTAssertNil(UIColor(hex: wrong), wrong) }
    }

    @MainActor
    func testSaysWhatWasPickedAndLeavesTheChoiceToThePage() {
        let tabs = TabBar()
        var picked: [Int] = []
        tabs.picked = { picked.append($0) }
        tabs.show(["A", "B", "C"], current: 0, tint: nil)
        tabs.tabBar(tabs.view, didSelect: tabs.view.items![2])
        XCTAssertEqual(picked, [2])
        tabs.show(["A", "B", "C"], current: 2, tint: nil)
        XCTAssertTrue(tabs.view.selectedItem === tabs.view.items![2])
        tabs.hide()
        tabs.tabBar(tabs.view, didSelect: tabs.view.items![1])
        XCTAssertEqual(picked, [2])
    }
}

final class SymbolTests: XCTestCase {
    /// iOS knows every symbol the page's icons are drawn as.
    @MainActor
    func testEverySymbolIsThere() {
        for (icon, symbol) in Symbols.names { XCTAssertNotNil(Symbols.draw(symbol), "\(icon): \(symbol)") }
    }

    /// The sheet is made before the page's first line runs, so it has to be quick.
    @MainActor
    func testTheSheetIsSmallAndQuick() {
        let start = Date()
        let script = Symbols.script
        XCTAssertLessThan(Date().timeIntervalSince(start), 1)
        XCTAssertLessThan(script.utf8.count, 1_000_000)
        print("symbols: \(script.utf8.count) bytes in \(Int(Date().timeIntervalSince(start) * 1000)) ms")
        for icon in ["search", "chevron_right", "credit_card"] { XCTAssertTrue(script.contains("[data-ms='\(icon)']"), icon) }
    }
}
