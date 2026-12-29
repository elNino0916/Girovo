import Capacitor
import StoreKit
import UIKit

/// Girovo AI's own model (Android: LiteRT-LM, GemmaPlugin.java) is not in the
/// iPhone's app: the page hears that this phone has none, and offers none.
@objc(GirovoGemmaPlugin)
final class GemmaPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoGemmaPlugin"
    let jsName = "GirovoGemma"
    let pluginMethods = promises("state", "download", "cancel", "remove", "prompt")

    /// types/electron-window.d.ts GirovoGemmaState.
    private static let none: JSObject = [
        "state": "absent", "received": 0, "total": 0, "partial": 0, "unavailable": false, "gpu": NSNull(),
        "warm": false, "starting": false, "supported": false,
    ]

    @objc func state(_ call: CAPPluginCall) { call.resolve(Self.none) }
    @objc func download(_ call: CAPPluginCall) { call.resolve(Self.none) }
    @objc func cancel(_ call: CAPPluginCall) { call.resolve(Self.none) }
    @objc func remove(_ call: CAPPluginCall) { call.resolve(Self.none) }
    @objc func prompt(_ call: CAPPluginCall) { call.resolve(["text": NSNull()]) }
}

/// An app from the App Store is updated by the App Store alone.
@objc(GirovoUpdaterPlugin)
final class UpdaterPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoUpdaterPlugin"
    let jsName = "GirovoUpdater"
    let pluginMethods = promises("download", "cancel", "install", "playCheck", "playUpdate")

    @objc func download(_ call: CAPPluginCall) { call.reject("the App Store updates this app", "UNAVAILABLE") }
    @objc func cancel(_ call: CAPPluginCall) { call.resolve() }
    @objc func install(_ call: CAPPluginCall) { call.reject("the App Store updates this app", "UNAVAILABLE") }
    @objc func playCheck(_ call: CAPPluginCall) { call.resolve(["available": false]) }
    @objc func playUpdate(_ call: CAPPluginCall) { call.resolve(["result": "failed"]) }
}

/// Girovo Plus is sold through Google Play only: on the iPhone there is
/// nothing to buy, as in Android's own build from GitHub (src/github PlusPlugin.java).
@objc(GirovoPlusPlugin)
final class PlusPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoPlusPlugin"
    let jsName = "GirovoPlus"
    let pluginMethods = promises("status", "buy", "manage", "setIcon", "owner", "setOwnerKey", "clearOwnerKey")

    private static let free: JSObject = ["state": "free", "icon": "standard", "offers": [JSObject]()]

    @objc func status(_ call: CAPPluginCall) { call.resolve(Self.free) }
    @objc func buy(_ call: CAPPluginCall) { call.reject("nothing to buy here", "UNAVAILABLE") }
    @objc func manage(_ call: CAPPluginCall) { call.reject("nothing to manage here", "UNAVAILABLE") }
    @objc func setIcon(_ call: CAPPluginCall) { call.reject("no other icon here", "UNAVAILABLE") }
    @objc func owner(_ call: CAPPluginCall) { call.resolve([:]) }
    @objc func setOwnerKey(_ call: CAPPluginCall) { call.reject("no keys here", "UNAVAILABLE") }
    @objc func clearOwnerKey(_ call: CAPPluginCall) { call.resolve(Self.free) }
}

/// The App Store's rating card. iOS decides whether it shows, and never says.
@objc(GirovoReviewPlugin)
final class ReviewPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoReviewPlugin"
    let jsName = "GirovoReview"
    let pluginMethods = promises("request")

    @objc func request(_ call: CAPPluginCall) {
        Task { @MainActor [self] in
            guard let scene = bridge?.viewController?.view.window?.windowScene, scene.activationState == .foregroundActive else {
                call.resolve(["result": "failed"])
                return
            }
            AppStore.requestReview(in: scene)
            call.resolve(["result": "done"])
        }
    }
}
