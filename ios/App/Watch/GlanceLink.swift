import Foundation
import Observation
import WatchConnectivity

/// What the iPhone app hands over: always the whole state, never a change to
/// it. {"glance": <JSON of Glance>} replaces what is kept here; without
/// "glance" it is turned off on the iPhone, and the copy is deleted.
@Observable
final class GlanceLink: NSObject, WCSessionDelegate {
    private(set) var isOn = GlanceStore.isOn
    private(set) var glance = GlanceStore.glance

    override init() {
        super.init()
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        // Nothing ever received is an empty state too: then nothing may be kept either.
        if state == .activated { take(session.receivedApplicationContext) }
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        take(context)
    }

    /// watchOS woke the app for what is waiting; it may sleep again once that is taken.
    func receivePending() async {
        for _ in 0..<50 where WCSession.default.activationState != .activated || WCSession.default.hasContentPending {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    /// As of now: a booking whose day has passed meanwhile is no longer ahead.
    func refresh() {
        isOn = GlanceStore.isOn
        glance = GlanceStore.glance
    }

    private func take(_ context: [String: Any]) {
        if let data = context["glance"] as? Data {
            // On, but nothing (readable) to say: the screen asks to open the app on the iPhone.
            let glance = try? JSONDecoder().decode(Glance.self, from: data)
            GlanceStore.turn(on: true)
            GlanceStore.save(glance?.isSane == true ? glance : nil)
        } else {
            GlanceStore.turn(on: false)
        }
        DispatchQueue.main.async { self.refresh() }
    }
}
