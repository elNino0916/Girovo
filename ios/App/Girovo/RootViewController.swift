import UIKit

/// The window's controller: the page (BridgeViewController), the keyboard
/// it gives way to, and the cover over it in the app switcher.
final class RootViewController: UIViewController {
    private let page = BridgeViewController()
    private var bottom: NSLayoutConstraint?
    private var coverView: UIView?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        addChild(page)
        page.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(page.view)
        let bottom = page.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        self.bottom = bottom
        NSLayoutConstraint.activate([
            page.view.topAnchor.constraint(equalTo: view.topAnchor),
            page.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            page.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bottom,
        ])
        page.didMove(toParent: self)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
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
    /// secure for that (FLAG_SECURE); here the mark covers it. Screenshots the
    /// user takes stay possible: iOS lets no app forbid them.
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
