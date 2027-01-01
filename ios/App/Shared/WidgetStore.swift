import Foundation
import WidgetKit

/// What the app hands its widget: the Gesamtsaldo, formatted as the app shows
/// it, and since when it stands. Kept only while a widget is on the home
/// screen — with none, nothing is stored — and cleared when the app forgets
/// the login. Shared by the app and the widget (their app group).
enum WidgetStore {
    static let kind = "GirovoBalance"
    /// How long a tap on the eye shows the figure.
    static let reveal: TimeInterval = 15

    static var defaults: UserDefaults? {
        (Bundle.main.object(forInfoDictionaryKey: "GirovoAppGroup") as? String).flatMap(UserDefaults.init(suiteName:))
    }

    struct Figure: Equatable {
        var amount: String
        var stamp: String
        /// In the app's language, which may not be the phone's.
        var title: String
    }

    static var figure: Figure? {
        guard let defaults, let amount = defaults.string(forKey: "amount") else { return nil }
        return Figure(amount: amount, stamp: defaults.string(forKey: "stamp") ?? "", title: defaults.string(forKey: "title") ?? "")
    }

    static func save(_ figure: Figure?) {
        guard let defaults else { return }
        defaults.set(figure?.amount, forKey: "amount")
        defaults.set(figure?.stamp, forKey: "stamp")
        defaults.set(figure?.title, forKey: "title")
        if figure == nil { defaults.removeObject(forKey: "revealUntil") }
    }

    /// Until when the figure shows; nil while it is covered.
    static func revealedUntil(now: Date) -> Date? {
        let until = Date(timeIntervalSince1970: defaults?.double(forKey: "revealUntil") ?? 0)
        return until > now ? until : nil
    }

    /// A tap on the eye; a second one while the figure shows covers it again.
    static func toggleReveal(now: Date) {
        let until = revealedUntil(now: now) == nil ? now.addingTimeInterval(reveal) : Date(timeIntervalSince1970: 0)
        defaults?.set(until.timeIntervalSince1970, forKey: "revealUntil")
    }

    static func placed(_ answer: @escaping @Sendable (Bool) -> Void) {
        WidgetCenter.shared.getCurrentConfigurations { result in
            let widgets = (try? result.get()) ?? []
            answer(widgets.contains { $0.kind == kind })
        }
    }

    /// iOS tells nobody when the last widget goes: looked at whenever the app comes to the front.
    static func clearIfNotPlaced() {
        guard figure != nil else { return }
        placed { if !$0 { save(nil) } }
    }
}
