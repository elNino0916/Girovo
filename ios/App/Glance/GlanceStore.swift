import Foundation

/// What Siri, the Apple Watch and CarPlay may say about the accounts: the
/// Gesamtsaldo and the next expected bookings, worded by the page in the app's
/// language. Off until the user turns it on in Einstellungen; until then
/// nothing is kept, and turning it off deletes it. Nobody here asks a bank:
/// it is what the app last showed, with its date.
struct Glance: Codable, Equatable {
    struct Booking: Codable, Equatable {
        var name: String
        /// Signed and formatted ("−12,99 €").
        var amount: String
        /// "3. Jan."
        var day: String
        /// yyyy-mm-dd: past it, the booking is left out (GlanceStore.glance).
        var on: String?
    }

    /// "Gesamtsaldo"
    var title: String
    var amount: String
    /// "Stand 29. Dez., 14:05 Uhr"
    var stamp: String
    /// "Als Nächstes"
    var nextTitle: String
    var next: [Booking]

    static let maxText = 80
    static let maxNext = 6

    /// A formatted figure and its lines are short; anything longer is not one.
    var isSane: Bool {
        !amount.isEmpty && next.count <= Self.maxNext
            && ([title, amount, stamp, nextTitle] + next.flatMap { [$0.name, $0.amount, $0.day] }).allSatisfy { $0.count <= Self.maxText }
    }
}

/// One small file of the app's own (on the watch: of the watch app's), out of every backup.
enum GlanceStore {
    private struct Kept: Codable {
        var glance: Glance?
    }

    private static let lock = NSRecursiveLock()

    private static let file: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("girovo", isDirectory: true).appendingPathComponent("glance.json")
    }()

    private static func read() -> Kept? {
        lock.withLock { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) } }
    }

    private static func write(_ kept: Kept?) -> Bool {
        lock.withLock {
            guard let kept else {
                try? FileManager.default.removeItem(at: file)
                return !FileManager.default.fileExists(atPath: file.path)
            }
            do {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(kept).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                var url = file
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try url.setResourceValues(values)
                return true
            } catch {
                return false
            }
        }
    }

    /// Whether the user turned it on.
    static var isOn: Bool { read() != nil }
    /// What there is to say; nil while off, or before the app has shown a whole figure.
    static var glance: Glance? { glance(on: Date()) }

    /// …as of a day: a booking expected before it is no longer ahead.
    static func glance(on day: Date) -> Glance? {
        guard var glance = read()?.glance else { return nil }
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: day)
        let today = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        glance.next.removeAll { $0.on.map { $0 < today } ?? false }
        return glance
    }

    /// Off deletes what was kept.
    @discardableResult
    static func turn(on: Bool) -> Bool {
        lock.withLock { on ? (isOn || write(Kept())) : write(nil) }
    }

    /// Kept only while it is on; answers whether it was.
    @discardableResult
    static func save(_ glance: Glance?) -> Bool {
        lock.withLock { isOn && write(Kept(glance: glance)) }
    }
}
