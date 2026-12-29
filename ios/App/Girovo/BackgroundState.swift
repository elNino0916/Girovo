import BackgroundTasks
import Foundation
import UIKit
import UserNotifications

/// "Neue Umsätze melden" (lib/background-check.ts): what the page's plugin
/// (BackgroundPlugin) and the check (BackgroundCheck) share.
///
/// - The secret the PINs' box is sealed with: 32 random bytes in the
///   keychain, readable once the phone was unlocked after a start and with no
///   face asked for — a check runs while nobody is there. That is the
///   difference to Face ID login's key (BiometricPlugin), and why the checks
///   are opt-in.
/// - The sealed box itself (lib/background-store.ts): one file, for the page's
///   runtime and the check's alike.
/// - When the next check may run, and the notifications one leaves.
enum BackgroundState {
    static let service = "girovo.background"
    private static let lock = NSRecursiveLock()

    // MARK: - The secret

    /// In base64: made the first time, read back after. A box sealed with one that is gone cannot open, and the page deletes it.
    static func secret() throws -> String {
        try lock.withLock {
            if let kept = try Keychain.read(service, "secret"), kept.count == 32 { return kept.base64EncodedString() }
            Keychain.delete(service, "secret")
            let fresh = random(32)
            try Keychain.add(service, "secret", fresh, accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
            return fresh.base64EncodedString()
        }
    }

    // MARK: - The box

    private static let box = Storage.folder.appendingPathComponent("background-box")

    static func readBox() -> String? {
        lock.withLock { (try? Data(contentsOf: box)).flatMap { String(data: $0, encoding: .utf8) } }
    }

    /// Written only while the box is still `expected` (nil: none) — the page's
    /// runtime and the check's each read, change and write it, and neither may
    /// undo what the other did meanwhile. Answers whether it was written.
    static func writeBox(_ text: String?, expected: String?) -> Bool {
        lock.withLock { readBox() == expected && writeBox(text) }
    }

    @discardableResult
    static func writeBox(_ text: String?) -> Bool {
        lock.withLock {
            guard let text else {
                try? FileManager.default.removeItem(at: box)
                return !FileManager.default.fileExists(atPath: box.path)
            }
            return (try? Storage.write(Data(text.utf8), to: box)) != nil
        }
    }

    // MARK: - The schedule

    /// iOS decides when an app may run, by when and how often it is used. This
    /// is the earliest: every six hours, as on Android; later is usual, and
    /// not at all for an app the user swiped away.
    private static let period: TimeInterval = 6 * 60 * 60
    private static let marker = Storage.folder.appendingPathComponent("background-on")

    static var isOn: Bool { FileManager.default.fileExists(atPath: marker.path) }

    static func schedule(_ on: Bool) {
        if on {
            try? Storage.write(Data(), to: marker)
            scheduleIfOn()
        } else {
            try? FileManager.default.removeItem(at: marker)
            for id in BackgroundCheck.identifiers { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: id) }
            dropPlanned {}
        }
    }

    /// Asks for the next check, unless one is already waiting.
    static func scheduleIfOn() {
        guard isOn else { return }
        BGTaskScheduler.shared.getPendingTaskRequests { waiting in
            let known = Set(waiting.map(\.identifier))
            let earliest = Date(timeIntervalSinceNow: period)
            if !known.contains(BackgroundCheck.refresh) {
                let refresh = BGAppRefreshTaskRequest(identifier: BackgroundCheck.refresh)
                refresh.earliestBeginDate = earliest
                try? BGTaskScheduler.shared.submit(refresh)
            }
            if !known.contains(BackgroundCheck.long) {
                // Half a minute is short for several banks. This one gets minutes, at night on the charger.
                let long = BGProcessingTaskRequest(identifier: BackgroundCheck.long)
                long.requiresNetworkConnectivity = true
                long.earliestBeginDate = earliest
                try? BGTaskScheduler.shared.submit(long)
            }
        }
    }

    /// Whether checks will run: on, and "Hintergrundaktualisierung" not switched off for the app.
    static func scheduled(_ answer: @escaping (Bool) -> Void) {
        DispatchQueue.main.async { answer(isOn && UIApplication.shared.backgroundRefreshStatus == .available) }
    }

    // MARK: - Notifications

    static func notificationsAllowed(_ answer: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            answer(settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional)
        }
    }

    struct Payload: Decodable {
        struct Notice: Decodable {
            let key: String
            let title: String
            let text: String?
            let lines: [String]?
            var kind: String?
            /// The moment to show it, in milliseconds since 1970 (`plan` only).
            var at: Double?
        }
        let channel: String
        let notices: [Notice]
    }

    private static let category = "girovo.bookings"
    /// What is planned ahead, apart from what a check leaves.
    private static let ahead = "girovo.upcoming."

    /// With previews hidden (on a locked iPhone, as it comes out of the box) a
    /// notification says only what it is about — no bank, no amount.
    private static func register(_ channel: String) {
        UNUserNotificationCenter.current().setNotificationCategories([
            UNNotificationCategory(identifier: category, actions: [], intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: channel, options: []),
        ])
    }

    private static func content(of notice: Payload.Notice) -> UNNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = notice.title
        let lines = notice.lines ?? []
        content.body = lines.isEmpty ? notice.text ?? "" : lines.joined(separator: "\n")
        content.categoryIdentifier = category
        content.threadIdentifier = category
        content.sound = .default
        return content
    }

    /// What a check found.
    static func post(_ payload: Payload) {
        register(payload.channel)
        // Expected bookings are planned with iOS ahead (`plan`): said here too, they would come twice.
        for notice in payload.notices where notice.kind != "upcoming" {
            // The key is the bank's and the kind's: a later notice replaces an earlier one.
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "\(category).\(notice.key)", content: content(of: notice), trigger: nil))
        }
    }

    /// The expected bookings (lib/background-check.ts plannedNotices), each at
    /// its moment, instead of those planned before. None while the checks are off.
    static func plan(_ payload: Payload, _ done: @escaping (Int) -> Void) {
        register(payload.channel)
        dropPlanned {
            let requests = isOn ? planned(payload.notices, after: Date()) : []
            for request in requests { UNUserNotificationCenter.current().add(request) }
            done(requests.count)
        }
    }

    static func planned(_ notices: [Payload.Notice], after now: Date) -> [UNNotificationRequest] {
        notices.compactMap { notice in
            guard let at = notice.at, at.isFinite else { return nil }
            let moment = Date(timeIntervalSince1970: at / 1000)
            guard moment > now else { return nil }
            // By the calendar, not by seconds: nine o'clock stays nine o'clock in another time zone.
            let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: moment)
            return UNNotificationRequest(
                identifier: ahead + notice.key, content: content(of: notice),
                trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
            )
        }
    }

    private static func dropPlanned(_ then: @escaping () -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { waiting in
            center.removePendingNotificationRequests(withIdentifiers: waiting.map(\.identifier).filter { $0.hasPrefix(ahead) })
            then()
        }
    }
}
