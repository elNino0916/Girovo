import Capacitor

/// The page's side of "Siri & Apple Watch" (GlanceStore): whether it is on,
/// and what there is to say.
@objc(GirovoGlancePlugin)
final class GlancePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoGlancePlugin"
    let jsName = "GirovoGlance"
    let pluginMethods = promises("state", "setOn", "update", "clear")

    @objc func state(_ call: CAPPluginCall) {
        call.resolve(["on": GlanceStore.isOn, "watch": WatchLink.paired])
    }

    /// {on}: answers what it is now, should the file not have obeyed.
    @objc func setOn(_ call: CAPPluginCall) {
        guard let on = call.getBool("on") else {
            call.reject("on or off", "invalid")
            return
        }
        let before = GlanceStore.isOn
        GlanceStore.turn(on: on)
        // Also when it was off already: a watch that missed the first word hears it again.
        if !on || !before { WatchLink.shared.send() }
        call.resolve(["on": GlanceStore.isOn])
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let glance = Self.glance(call.options ?? [:]) else {
            call.reject("not a glance", "invalid")
            return
        }
        // The page says it after every look at the accounts, mostly the same thing.
        let same = GlanceStore.glance == glance
        let stored = same || GlanceStore.save(glance)
        if stored, !same { WatchLink.shared.send() }
        call.resolve(["stored": stored])
    }

    /// Stays on, with nothing to say until the next update.
    @objc func clear(_ call: CAPPluginCall) {
        GlanceStore.save(nil)
        WatchLink.shared.send()
        call.resolve()
    }

    /// Every field has to be there, as text, and short.
    static func glance(_ options: [AnyHashable: Any]) -> Glance? {
        guard JSONSerialization.isValidJSONObject(options), let json = try? JSONSerialization.data(withJSONObject: options),
              let glance = try? JSONDecoder().decode(Glance.self, from: json), glance.isSane else { return nil }
        return glance
    }
}
