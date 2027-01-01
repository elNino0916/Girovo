import Foundation
import WatchConnectivity

/// Hands the watch what GlanceStore keeps, and nothing else. WatchConnectivity
/// holds one context, the latest, and brings it over when the watch is next in
/// reach: one without a glance in it tells the watch to delete its copy.
final class WatchLink: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = WatchLink()

    /// Whether this iPhone has a watch, with Girovo on it or not.
    static var paired: Bool {
        guard WCSession.isSupported() else { return false }
        let session = WCSession.default
        return session.activationState == .activated && session.isPaired
    }

    /// At every start, one in the background too: the watch may have missed something.
    func start() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func send() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        // It fails only for a watch that has just gone, and the next change of its state sends again.
        try? session.updateApplicationContext(Self.context(GlanceStore.glance, on: GlanceStore.isOn, at: Date()))
    }

    /// With the time in it: iOS does not send a context equal to the last one,
    /// and a watch app installed anew has not seen that one.
    /// On with no figure yet, the glance is empty: the watch asks to open the app instead of saying it is off.
    static func context(_ glance: Glance?, on: Bool, at now: Date) -> [String: Any] {
        var context: [String: Any] = ["at": now.timeIntervalSince1970]
        if on { context["glance"] = glance.flatMap { try? JSONEncoder().encode($0) } ?? Data() }
        return context
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        if state == .activated { send() }
    }

    /// Paired, unpaired, or Girovo came onto the watch or left it.
    func sessionWatchStateDidChange(_ session: WCSession) { send() }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    /// The user has put on another watch: the session starts over with that one.
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}
