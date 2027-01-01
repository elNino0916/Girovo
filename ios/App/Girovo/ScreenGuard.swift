import UIKit

/// "Screenshots sperren": while on, a screenshot, a recording and a mirrored
/// screen show Girovo empty.
///
/// iOS has no switch for that. It does leave out what a password field draws,
/// so the page is put into such a field's own drawing view. Which view that is
/// Apple documents nowhere: where it is not found, `canvas` is nil, the page
/// stays where it was and the setting is not offered (DevicePlugin.secure).
@MainActor
final class ScreenGuard {
    private static let allowedKey = "screenshotsAllowed"

    /// On until the user turns it off; kept natively, so it holds before the page has loaded.
    static var isOn: Bool {
        get { !UserDefaults.standard.bool(forKey: allowedKey) }
        set { UserDefaults.standard.set(!newValue, forKey: allowedKey) }
    }

    /// Kept as long as its drawing view is in use.
    private let field = UITextField()
    let canvas: UIView?

    init() {
        field.isSecureTextEntry = true
        field.layoutIfNeeded()
        canvas = field.subviews.first { String(describing: type(of: $0)).contains("CanvasView") }
        canvas?.subviews.forEach { $0.removeFromSuperview() }
        canvas?.isUserInteractionEnabled = true
        canvas?.removeFromSuperview()
    }
}
