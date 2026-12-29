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
        }
        let channel: String
        let notices: [Notice]
    }

    /// What a check found. With previews hidden (on a locked iPhone, as it
    /// comes out of the box) it says only what it is about — no bank, no amount.
    static func post(_ payload: Payload) {
        let center = UNUserNotificationCenter.current()
        let category = "girovo.bookings"
        center.setNotificationCategories([
            UNNotificationCategory(identifier: category, actions: [], intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: payload.channel, options: []),
        ])
        for notice in payload.notices {
            let content = UNMutableNotificationContent()
            content.title = notice.title
            let lines = notice.lines ?? []
            content.body = lines.isEmpty ? notice.text ?? "" : lines.joined(separator: "\n")
            content.categoryIdentifier = category
            content.threadIdentifier = category
            content.sound = .default
            // The key is the bank's and the kind's: a later notice replaces an earlier one.
            center.add(UNNotificationRequest(identifier: "\(category).\(notice.key)", content: content, trigger: nil))
        }
    }
}
