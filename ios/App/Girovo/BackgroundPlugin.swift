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
    let pluginMethods = promises("secret", "read", "write", "schedule", "notifications", "requestNotifications", "plan")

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

    /// {channel, notices: [{key, title, text, lines, at}]}: what to say later, instead of what was planned before.
    @objc func plan(_ call: CAPPluginCall) {
        guard let options = call.options, let json = try? JSONSerialization.data(withJSONObject: options),
              let payload = try? JSONDecoder().decode(BackgroundState.Payload.self, from: json) else {
            call.reject("no notices", "invalid")
            return
        }
        BackgroundState.plan(payload) { call.resolve(["planned": $0]) }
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
