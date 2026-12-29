import Capacitor

extension Notification.Name {
    /// What Siri, the watch and CarPlay may say has changed: an open CarPlay screen draws itself anew. Posted on the main thread.
    static let glanceChanged = Notification.Name("girovo.glanceChanged")
}

/// The page's side of "Siri & Apple Watch" (GlanceStore): whether it is on,
/// what there is to say, and the car's own PIN (CarPin).
@objc(GirovoGlancePlugin)
final class GlancePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoGlancePlugin"
    let jsName = "GirovoGlance"
    let pluginMethods = promises("state", "setOn", "update", "clear", "setCarPin")

    @objc func state(_ call: CAPPluginCall) {
        call.resolve(["on": GlanceStore.isOn, "watch": WatchLink.paired, "carplay": CarPin.available, "carPin": CarPin.isSet])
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
        if !on || !before { Self.changed() }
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
        if stored, !same { Self.changed() }
        call.resolve(["stored": stored])
    }

    /// Stays on, with nothing to say until the next update.
    @objc func clear(_ call: CAPPluginCall) {
        GlanceStore.save(nil)
        Self.changed()
        call.resolve()
    }

    /// {pin}: four digits from 1 to 8, the keys the car's screen has room for; "" removes it.
    @objc func setCarPin(_ call: CAPPluginCall) {
        guard let pin = call.getString("pin"), pin.isEmpty || Self.isCarPin(pin) else {
            call.reject("not a PIN", "invalid")
            return
        }
        guard CarPin.set(pin.isEmpty ? nil : pin) else {
            call.reject("not kept", "unavailable")
            return
        }
        Self.changed()
        call.resolve(["carPin": CarPin.isSet])
    }

    static func isCarPin(_ pin: String) -> Bool { pin.utf8.count == 4 && pin.utf8.allSatisfy { (49...56).contains($0) } }

    /// Every field has to be there, as text, and short.
    static func glance(_ options: [AnyHashable: Any]) -> Glance? {
        guard JSONSerialization.isValidJSONObject(options), let json = try? JSONSerialization.data(withJSONObject: options),
              let glance = try? JSONDecoder().decode(Glance.self, from: json), glance.isSane else { return nil }
        return glance
    }

    private static func changed() {
        WatchLink.shared.send()
        DispatchQueue.main.async { NotificationCenter.default.post(name: .glanceChanged, object: nil) }
    }
}
