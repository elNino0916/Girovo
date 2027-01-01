import AppIntents

/// "Kontostand in Girovo", asked of the watch: reads out what this watch app
/// keeps, so it answers without the iPhone too, and only while the watch is unlocked.
struct WatchBalanceIntent: AppIntent {
    static let title: LocalizedStringResource = "intent.balance.title"
    static let description = IntentDescription("intent.balance.description")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let glance = GlanceStore.glance else {
            return .result(dialog: GlanceStore.isOn ? "intent.balance.waiting" : "intent.balance.off")
        }
        return .result(dialog: "\(glance.title): \(Self.spoken(glance.amount)). \(glance.stamp)")
    }

    /// The typographic minus may go unspoken, and a debt would sound like money (as in the iPhone's Intents.swift).
    private static func spoken(_ amount: String) -> String {
        guard let sign = amount.first, "−-–".contains(sign) else { return amount }
        return "minus " + amount.dropFirst().trimmingCharacters(in: .whitespaces)
    }
}

/// The phrases, in every language's AppShortcuts.strings.
struct WatchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: WatchBalanceIntent(),
            phrases: [
                "Kontostand in \(.applicationName)",
                "Gesamtsaldo in \(.applicationName)",
                "Wie viel Geld habe ich in \(.applicationName)",
            ],
            shortTitle: "intent.balance.title",
            systemImageName: "eurosign.circle"
        )
    }
}
