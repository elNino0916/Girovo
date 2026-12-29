import UIKit

/// The page's three places as the iPhone's own tab bar: Liquid Glass from
/// iOS 26 on, the translucent bar before. The page says what stands in it and
/// when it shows (mobile/bridges/tabs.ts); a place chosen goes back to the
/// page, which then says what is current.
@MainActor
final class TabBar: NSObject, UITabBarDelegate {
    private static let symbols = [["house", "house.fill"], ["arrow.left.arrow.right"], ["chart.bar", "chart.bar.fill"]]

    let view = UITabBar()
    var picked: ((Int) -> Void)?
    private var current = 0
    private var shown = false

    override init() {
        super.init()
        view.delegate = self
        view.isHidden = true
        view.alpha = 0
        view.accessibilityIdentifier = "tabs"
        if #unavailable(iOS 26) {
            // Without it the bar has no ground: it stands beside the scrolling page, not over a scroll view UIKit knows.
            let ground = UITabBarAppearance()
            ground.configureWithDefaultBackground()
            view.standardAppearance = ground
            view.scrollEdgeAppearance = ground
        }
    }

    func show(_ labels: [String], current: Int, tint: UIColor?) {
        if view.items?.map({ $0.title ?? "" }) != labels {
            view.items = labels.enumerated().map { index, label in
                let names = Self.symbols[min(index, Self.symbols.count - 1)]
                return UITabBarItem(title: label, image: UIImage(systemName: names[0]), selectedImage: UIImage(systemName: names.last!))
            }
        }
        view.tintColor = tint
        self.current = current
        if let items = view.items, items.indices.contains(current), view.selectedItem !== items[current] { view.selectedItem = items[current] }
        fade(true)
    }

    func hide() { fade(false) }

    /// Out of the way of a sheet: the page's layers are under everything native.
    private func fade(_ on: Bool) {
        guard shown != on else { return }
        shown = on
        if on { view.isHidden = false }
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.view.alpha = on ? 1 : 0
        } completion: { _ in
            if !self.shown { self.view.isHidden = true }
        }
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard shown, let index = tabBar.items?.firstIndex(of: item) else { return }
        picked?(index)
    }
}

extension UIColor {
    /// "#006b59", as the page's colour roles are written; nil for anything else.
    convenience init?(hex: String) {
        guard hex.count == 7, hex.first == "#", let value = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        self.init(red: CGFloat(value >> 16) / 255, green: CGFloat(value >> 8 & 0xFF) / 255, blue: CGFloat(value & 0xFF) / 255, alpha: 1)
    }
}
