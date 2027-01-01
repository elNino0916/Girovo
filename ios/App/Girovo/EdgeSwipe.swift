import UIKit
import WebKit

/// The swipe from the left edge, as the page's "back". A web view has none of
/// its own for a page that never navigates, and Girovo's page is one; so this
/// sends what Android's back gesture sends (mobile/bridges/back.ts): the
/// progress while the finger moves, then whether it was carried through.
@MainActor
final class EdgeSwipe: NSObject, UIGestureRecognizerDelegate {
    typealias Tell = (String, [String: Any]) -> Void
    private let tell: Tell

    init(on view: WKWebView, tell: @escaping Tell) {
        self.tell = tell
        super.init()
        let swipe = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(moved(_:)))
        swipe.edges = .left
        swipe.delegate = self
        view.addGestureRecognizer(swipe)
        // The page's own scrolling waits for the edge, or a list would take the finger first.
        view.scrollView.panGestureRecognizer.require(toFail: swipe)
    }

    @objc private func moved(_ swipe: UIScreenEdgePanGestureRecognizer) {
        guard let view = swipe.view, view.bounds.width > 0 else { return }
        let way = max(0, swipe.translation(in: view).x)
        switch swipe.state {
        case .began, .changed:
            tell("backProgress", ["progress": min(1, way / (view.bounds.width * 0.6)), "edge": "left"])
        case .ended:
            let thrown = swipe.velocity(in: view).x > 600
            tell(way > view.bounds.width * 0.3 || thrown ? "backInvoked" : "backCancelled", [:])
        case .cancelled, .failed:
            tell("backCancelled", [:])
        default:
            break
        }
    }

    /// The touch reaches the page too; what it began there ends once the swipe is recognised.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { false }
}
