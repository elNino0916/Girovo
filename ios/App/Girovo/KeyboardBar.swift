import UIKit
import WebKit

/// The bar WebKit puts over the keyboard for a web page's form (back, forward,
/// done). No other app has one there, and Girovo's sheets keep their own
/// buttons in reach above the keyboard, so it stays away; a tap beside the
/// field puts the keyboard away (mobile/bridges/press.ts).
///
/// WebKit has no setting for it. Its view that takes the typing is asked for
/// the bar like any other, so that answer is changed; where a later iOS has
/// no such view any more, the bar is simply there again.
@MainActor
enum KeyboardBar {
    static func hide() {
        let ask = #selector(getter: UIResponder.inputAccessoryView)
        guard let view: AnyClass = NSClassFromString("WKContentView"),
              let method = class_getInstanceMethod(view, ask) else { return }
        let none: @convention(block) (AnyObject) -> UIView? = { _ in nil }
        class_replaceMethod(view, ask, imp_implementationWithBlock(none), method_getTypeEncoding(method))
    }
}
