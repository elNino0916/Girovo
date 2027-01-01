import UIKit

/// iOS's own symbols for the page's icons.
///
/// The page names its icons by Material's names and brings Material's font
/// (components/icons.tsx). On an iPhone they are to be the symbols every other
/// app has, which only the system can draw: so each one is drawn here once and
/// handed to the page as a style sheet that puts it in the glyph's place. An
/// icon without a symbol here keeps its glyph.
@MainActor
enum Symbols {
    static let names: [String: String] = [
        "account_balance": "building.columns",
        "account_balance_wallet": "wallet.pass",
        "add": "plus",
        "apartment": "building.2",
        "archive": "archivebox",
        "arrow_back": "chevron.left",
        "attach_file": "paperclip",
        "bar_chart": "chart.bar",
        "bolt": "bolt",
        "calendar_today": "calendar",
        "call_split": "arrow.triangle.branch",
        "cancel": "xmark.circle",
        "check": "checkmark",
        "check_circle": "checkmark.circle",
        "chevron_left": "chevron.left",
        "chevron_right": "chevron.right",
        "close": "xmark",
        "code": "chevron.left.forwardslash.chevron.right",
        "confirmation_number": "ticket",
        "content_copy": "doc.on.doc",
        "credit_card": "creditcard",
        "dark_mode": "moon",
        "delete": "trash",
        "description": "doc.text",
        "desktop_windows": "desktopcomputer",
        "directions_car": "car",
        "document_scanner": "doc.viewfinder",
        "download": "arrow.down.to.line",
        "drag_indicator": "line.3.horizontal",
        "edit": "pencil",
        "edit_note": "note.text",
        "error": "exclamationmark.circle",
        "expand_less": "chevron.up",
        "expand_more": "chevron.down",
        "filter_alt": "line.3.horizontal.decrease",
        "fingerprint": "touchid",
        "flag": "flag",
        "help": "questionmark.circle",
        "history": "clock.arrow.circlepath",
        "home": "house",
        "image": "photo",
        "info": "info.circle",
        "keyboard": "keyboard",
        "language": "globe",
        "light_mode": "sun.max",
        "lock": "lock",
        "logout": "rectangle.portrait.and.arrow.right",
        "mail": "envelope",
        "menu": "line.3.horizontal",
        "monitor_heart": "waveform.path.ecg",
        "more_horiz": "ellipsis",
        "move_to_inbox": "tray.and.arrow.down",
        "notifications": "bell",
        "open_in_full": "arrow.up.left.and.arrow.down.right",
        "open_in_new": "arrow.up.right",
        "palette": "paintpalette",
        "pause": "pause",
        "payments": "banknote",
        "percent": "percent",
        "person": "person",
        "photo_camera": "camera",
        "pie_chart": "chart.pie",
        "play_arrow": "play",
        "play_circle": "play.circle",
        "power_settings_new": "power",
        "qr_code_2": "qrcode",
        "qr_code_scanner": "qrcode.viewfinder",
        "receipt_long": "doc.plaintext",
        "refresh": "arrow.clockwise",
        "remove": "minus",
        "repeat": "repeat",
        "restaurant": "fork.knife",
        "savings": "eurosign.circle",
        "schedule": "clock",
        "search": "magnifyingglass",
        "sell": "tag",
        "settings": "gearshape",
        "share": "square.and.arrow.up",
        "shield": "shield",
        "shopping_bag": "bag",
        "shopping_basket": "basket",
        "smartphone": "iphone",
        "star": "star",
        "swap_horiz": "arrow.left.arrow.right",
        "swap_vert": "arrow.up.arrow.down",
        "trending_up": "chart.line.uptrend.xyaxis",
        "umbrella": "umbrella",
        "undo": "arrow.uturn.backward",
        "upload": "arrow.up.to.line",
        "verified_user": "checkmark.shield",
        "visibility": "eye",
        "visibility_off": "eye.slash",
        "wallpaper": "photo.on.rectangle",
        "warning": "exclamationmark.triangle",
        "work": "briefcase",
    ]

    /// Plain strokes: smaller than a symbol with a shape, and stronger.
    private static let strokes: Set<String> = [
        "chevron.left", "chevron.right", "chevron.up", "chevron.down", "xmark", "checkmark", "plus", "minus", "ellipsis",
    ]

    /// The icon's box, 24 units wide as Material's, and how many pixels a unit gets.
    private static let box: CGFloat = 24
    private static let scale: CGFloat = 4

    /// One symbol, black on nothing, in the middle of the box.
    static func draw(_ name: String) -> UIImage? {
        let stroke = strokes.contains(name)
        let size: CGFloat = name.hasPrefix("chevron.") && stroke ? 14 : stroke ? 16 : 18
        let look = UIImage.SymbolConfiguration(pointSize: size, weight: stroke ? .semibold : .regular)
        guard let symbol = UIImage(systemName: name, withConfiguration: look)?.withTintColor(.black, renderingMode: .alwaysOriginal) else { return nil }
        let fit = min(1, box / max(symbol.size.width, symbol.size.height))
        let drawn = CGSize(width: symbol.size.width * fit, height: symbol.size.height * fit)
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: box, height: box), format: format).image { _ in
            symbol.draw(in: CGRect(x: (box - drawn.width) / 2, y: (box - drawn.height) / 2, width: drawn.width, height: drawn.height))
        }
    }

    private static func rule(_ icon: String, _ symbol: String, filled: Bool) -> String? {
        guard let png = draw(symbol)?.pngData() else { return nil }
        let selector = ".ms-icon[data-ms='\(icon)']" + (filled ? "[data-filled]" : "")
        return ":root[data-os='ios'] \(selector){text-indent:200%;background:currentColor;"
            + "-webkit-mask:url(data:image/png;base64,\(png.base64EncodedString())) center/contain no-repeat}"
    }

    /// The sheet, as the script that adds it before the page's first line runs.
    static var script: String {
        let rules = names.sorted { $0.key < $1.key }.flatMap { icon, symbol in
            [rule(icon, symbol, filled: false), rule(icon, symbol + ".fill", filled: true)].compactMap { $0 }
        }
        guard let data = try? JSONEncoder().encode(rules.joined()), let css = String(data: data, encoding: .utf8) else { return "" }
        return "(()=>{const s=new CSSStyleSheet();s.replaceSync(\(css));document.adoptedStyleSheets=[...document.adoptedStyleSheets,s]})();"
    }
}
