import UIKit
import WebKit

/// The text size chosen in Einstellungen, for the page. Android's web view
/// enlarges a page's text by itself; WebKit does not, so the page is told the
/// factor and sets it (app/layout.tsx, IOS_TEXT_ZOOM_SCRIPT).
@MainActor
final class TextSize {
    private weak var webView: WKWebView?
    private var observer: NSObjectProtocol?

    init(webView: WKWebView) {
        self.webView = webView
        observer = NotificationCenter.default.addObserver(forName: UIContentSizeCategory.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.webView?.evaluateJavaScript("window.__girovoSetTextZoom&&window.__girovoSetTextZoom(\(self.zoom))")
            }
        }
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    /// The system's own body text against its standard size of 17 points: the
    /// smallest setting is 0.82, the largest of the ordinary ones 1.35. The
    /// accessibility sizes go to 3.1, where no page this dense holds together:
    /// Android stops at 2, and so does this.
    var zoom: Double { Self.zoom(for: UIApplication.shared.preferredContentSizeCategory) }

    static func zoom(for category: UIContentSizeCategory) -> Double {
        let size = UIFont.preferredFont(forTextStyle: .body, compatibleWith: UITraitCollection(preferredContentSizeCategory: category)).pointSize
        return (min(2, max(0.8, Double(size) / 17)) * 100).rounded() / 100
    }
}
