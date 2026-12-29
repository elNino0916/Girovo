import Capacitor
import LocalAuthentication
import UIKit
import WebKit

/// Girovo's page in its web view: Capacitor's controller with the app's own
/// plugins, and what the page has to know before its first line runs.
final class BridgeViewController: CAPBridgeViewController {
    private var textSize: TextSize?
    private var edgeSwipe: EdgeSwipe?

    override func webViewConfiguration(for instance: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instance)
        // A phone number, a date or an address in a booking stays text.
        configuration.dataDetectorTypes = []
        return configuration
    }

    override func capacitorDidLoad() {
        let device = DevicePlugin()
        let own: [CAPPlugin] = [
            device, HttpPlugin(), FilesPlugin(), BiometricPlugin(), BackgroundPlugin(), LaunchPlugin(), SyncPlugin(),
            WidgetPlugin(), ScannerPlugin(), DocScannerPlugin(), TextPlugin(), NanoPlugin(),
            GemmaPlugin(), UpdaterPlugin(), PlusPlugin(), ReviewPlugin(), GlancePlugin(),
        ]
        for plugin in own { bridge?.registerPluginInstance(plugin) }

        guard let webView else { return }
        let text = TextSize(webView: webView)
        let facts = "window.__girovoTextZoom=\(text.zoom);window.__girovoBiometry='\(Self.biometry)';"
        // (Capacitor has made the content controller its own by now, so the script goes in here.)
        webView.configuration.userContentController.addUserScript(
            WKUserScript(source: facts, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView.configuration.userContentController.addUserScript(
            WKUserScript(source: Symbols.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        KeyboardBar.hide()
        textSize = text
        edgeSwipe = EdgeSwipe(on: webView, tell: { [weak device] event, data in
            device?.notifyListeners(event, data: data)
        })
    }

    /// What the texts call it (lib/i18n/messages/ios.ts).
    private static var biometry: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        return context.biometryType == .touchID ? "Touch ID" : "Face ID"
    }
}
