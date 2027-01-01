import Capacitor
import WidgetKit

/// The page's side of the home screen widget (WidgetStore, GirovoWidget/).
@objc(GirovoWidgetPlugin)
final class WidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoWidgetPlugin"
    let jsName = "GirovoWidget"
    let pluginMethods = promises("placed", "update", "clear")

    /// A formatted figure and its date line are short; anything longer is not one.
    private static let maxText = 80

    @objc func placed(_ call: CAPPluginCall) {
        WidgetStore.placed { call.resolve(["placed": $0]) }
    }

    @objc func update(_ call: CAPPluginCall) {
        let figure = WidgetStore.Figure(
            amount: call.getString("amount") ?? "", stamp: call.getString("stamp") ?? "", title: call.getString("title") ?? "")
        guard !figure.amount.isEmpty, [figure.amount, figure.stamp, figure.title].allSatisfy({ $0.count <= Self.maxText }) else {
            call.reject("not a figure", "invalid")
            return
        }
        WidgetStore.placed { placed in
            if placed, WidgetStore.figure != figure {
                WidgetStore.save(figure)
                WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
            }
            call.resolve(["stored": placed])
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        WidgetStore.save(nil)
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
        call.resolve()
    }
}
