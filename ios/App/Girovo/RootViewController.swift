import UIKit
import WebKit

/// The window's controller: the page (BridgeViewController), the keyboard
/// it gives way to, the tab bar over it, and the cover over it in the app switcher.
final class RootViewController: UIViewController {
    private let page = BridgeViewController()
    private var bottom: NSLayoutConstraint?
    private var coverView: UIView?
    private let screenGuard = ScreenGuard()
    let tabs = TabBar()
    private var pagePins: [NSLayoutConstraint] = []
    private var ground: NSKeyValueObservation?

    /// Whether this iOS lets the page be kept off screenshots at all.
    var canGuard: Bool { screenGuard.canvas != nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        addChild(page)
        page.view.translatesAutoresizingMaskIntoConstraints = false
        tabs.view.translatesAutoresizingMaskIntoConstraints = false
        if let canvas = screenGuard.canvas {
            canvas.frame = view.bounds
            canvas.translatesAutoresizingMaskIntoConstraints = true
            canvas.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(canvas)
        }
        guardScreen()
        page.didMove(toParent: self)
        // Round the keyboard's corners the window shows: in the page's own colour, not in black or white.
        ground = page.webView?.observe(\.underPageBackgroundColor, options: [.initial, .new]) { [weak self] web, _ in
            MainActor.assumeIsolated { self?.view.backgroundColor = web.underPageBackgroundColor }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    /// Puts the page into the view iOS leaves out of screenshots, or back out of it (ScreenGuard).
    func guardScreen() {
        guard let host = ScreenGuard.isOn ? screenGuard.canvas ?? view : view, page.view.superview !== host else { return }
        let covered = bottom?.constant ?? 0
        NSLayoutConstraint.deactivate(pagePins)
        host.insertSubview(page.view, at: 0)
        host.insertSubview(tabs.view, aboveSubview: page.view)
        screenGuard.canvas?.isHidden = host === view
        let bottom = page.view.bottomAnchor.constraint(equalTo: host.bottomAnchor, constant: covered)
        self.bottom = bottom
        pagePins = [
            page.view.topAnchor.constraint(equalTo: host.topAnchor),
            page.view.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            page.view.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            bottom,
            // Not the page's: the keyboard comes up over the bar.
            tabs.view.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            tabs.view.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            tabs.view.bottomAnchor.constraint(equalTo: host.bottomAnchor),
        ]
        NSLayoutConstraint.activate(pagePins)
    }

    override var childForStatusBarStyle: UIViewController? { page }
    override var childForStatusBarHidden: UIViewController? { page }
    override var childForHomeIndicatorAutoHidden: UIViewController? { page }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }

    /// Left alone, WebKit lays the keyboard over the page and pushes the page
    /// up under it. Android makes the page shorter instead, which is what its
    /// sheets and their buttons are built for; so does this.
    @objc private func keyboard(_ note: Notification) {
        guard let info = note.userInfo, let window = view.window,
              let screen = info[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        // A keyboard of a sheet above the page (saving a file, say) is not the page's.
        if presentedViewController != nil { return }
        let frame = view.convert(window.convert(screen, from: window.screen.coordinateSpace), from: window)
        let hides = note.name == UIResponder.keyboardWillHideNotification
        let covered = hides ? 0 : max(0, view.bounds.maxY - frame.minY)
        guard bottom?.constant != -covered else { return }
        bottom?.constant = -covered
        let duration = info[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        let curve = info[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
        UIView.animate(withDuration: duration, delay: 0, options: UIView.AnimationOptions(rawValue: curve << 16)) {
            self.view.layoutIfNeeded()
        } completion: { _ in
            self.page.webView?.scrollView.contentOffset = .zero
        }
    }

    /// Balances do not belong in the app switcher. Android's window is marked
    /// secure for that; here the mark covers it. Screenshots are ScreenGuard's.
    func cover(_ on: Bool) {
        if on {
            guard coverView == nil else { return }
            let name = Bundle.main.object(forInfoDictionaryKey: "UILaunchStoryboardName") as? String ?? "LaunchScreen"
            guard let cover = UIStoryboard(name: name, bundle: nil).instantiateInitialViewController()?.view else { return }
            cover.frame = view.bounds
            cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(cover)
            coverView = cover
        } else if let cover = coverView {
            coverView = nil
            UIView.animate(withDuration: 0.15) { cover.alpha = 0 } completion: { _ in cover.removeFromSuperview() }
        }
    }
}
