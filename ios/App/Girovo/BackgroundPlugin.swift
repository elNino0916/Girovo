import Capacitor
import UserNotifications

/// The page's side of "Neue Umsätze melden" (lib/background-check.ts): the
/// secret the PINs' box is sealed with, the box itself
/// (lib/background-store.ts reads and writes it here), the check every few
/// hours, and the permission to notify. See BackgroundState.
@objc(GirovoBackgroundPlugin)
final class BackgroundPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoBackgroundPlugin"
    let jsName = "GirovoBackground"
    let pluginMethods = promises("secret", "read", "write", "schedule", "notifications", "requestNotifications")

    /// The sealed box is a few kilobytes; far more is not one.
    private static let boxMax = 512 * 1024

    @objc func secret(_ call: CAPPluginCall) {
        do {
            call.resolve(["secret": try BackgroundState.secret()])
        } catch {
            call.reject("no secret", "unavailable")
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        call.resolve(["text": BackgroundState.readBox() ?? NSNull()])
    }

    /// {text, expected?}: with `expected`, a compare-and-set (BackgroundState.writeBox).
    @objc func write(_ call: CAPPluginCall) {
        let text = call.getString("text")
        if let text, text.utf8.count > Self.boxMax {
            call.reject("too large", "invalid")
            return
        }
        let written: Bool
        if call.options["expected"] != nil {
            written = BackgroundState.writeBox(text, expected: call.getString("expected"))
        } else {
            written = BackgroundState.writeBox(text)
        }
        call.resolve(["written": written])
    }

    /// {on}: plans the checks, or cancels them.
    @objc func schedule(_ call: CAPPluginCall) {
        BackgroundState.schedule(call.getBool("on") ?? false)
        BackgroundState.scheduled { call.resolve(["scheduled": $0]) }
    }

    @objc func notifications(_ call: CAPPluginCall) {
        BackgroundState.notificationsAllowed { call.resolve(["allowed": $0]) }
    }

    /// iOS asks once; after a no, only Einstellungen changes it.
    @objc func requestNotifications(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
            BackgroundState.notificationsAllowed { call.resolve(["allowed": $0]) }
        }
    }
}
