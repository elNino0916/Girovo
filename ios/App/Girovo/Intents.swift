import AppIntents
import SwiftUI

/// What Siri and the Kurzbefehle app can do with Girovo. Two actions read out
/// what GlanceStore keeps, and ask no bank; three open a form in the app, as
/// the shortcuts on the icon do. None of them moves money.
///
/// The phrases are in AppShortcuts.strings, and every one names the app: iOS takes no others.
struct GirovoShortcuts: AppShortcutsProvider {
    static let shortcutTileColor: ShortcutTileColor = .navy

    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: BalanceIntent(),
            phrases: [
                "Kontostand in \(.applicationName)",
                "Wie ist mein Kontostand in \(.applicationName)",
                "Wie viel Geld habe ich in \(.applicationName)",
                "Zeig meinen Kontostand in \(.applicationName)",
                "Gesamtsaldo in \(.applicationName)",
                "\(.applicationName) Kontostand",
            ],
            shortTitle: "intent.balance", systemImageName: "eurosign.circle")
        AppShortcut(
            intent: UpcomingIntent(),
            phrases: [
                "Nächste Buchungen in \(.applicationName)",
                "Was sind meine nächsten Buchungen in \(.applicationName)",
                "Zeig die nächsten Buchungen in \(.applicationName)",
                "Was wird als Nächstes abgebucht in \(.applicationName)",
                "Was steht an in \(.applicationName)",
            ],
            shortTitle: "intent.next", systemImageName: "calendar")
        AppShortcut(
            intent: TransferIntent(),
            phrases: [
                "Überweisen mit \(.applicationName)",
                "Geld überweisen mit \(.applicationName)",
                "Überweisung mit \(.applicationName)",
                "Neue Überweisung in \(.applicationName)",
            ],
            shortTitle: "intent.transfer", systemImageName: "arrow.left.arrow.right")
        AppShortcut(
            intent: ScanIntent(),
            phrases: [
                "GiroCode scannen mit \(.applicationName)",
                "Scanne einen GiroCode mit \(.applicationName)",
                "Rechnung scannen mit \(.applicationName)",
            ],
            shortTitle: "intent.scan", systemImageName: "qrcode.viewfinder")
        AppShortcut(
            intent: RequestIntent(),
            phrases: [
                "Geld anfordern mit \(.applicationName)",
                "Fordere Geld an mit \(.applicationName)",
            ],
            shortTitle: "intent.request", systemImageName: "qrcode")
    }
}

/// "Wie ist mein Kontostand in Girovo?" The answer is whole when only heard, in the car or through headphones.
struct BalanceIntent: AppIntent {
    static let title: LocalizedStringResource = "intent.balance"
    static let description = IntentDescription("intent.balance.about")
    /// This iPhone itself unlocked: whoever finds it locked hears no balance.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = GlanceAnswer.now
        return .result(dialog: IntentDialog(answer.balance), view: GlanceSnippet(answer: answer, shows: .balance))
    }
}

/// "Nächste Buchungen in Girovo"
struct UpcomingIntent: AppIntent {
    static let title: LocalizedStringResource = "intent.next"
    static let description = IntentDescription("intent.next.about")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = GlanceAnswer.now
        return .result(dialog: IntentDialog(answer.upcoming), view: GlanceSnippet(answer: answer, shows: .next))
    }
}

struct TransferIntent: AppIntent {
    static let title: LocalizedStringResource = "intent.transfer"
    static let description = IntentDescription("intent.transfer.about")
    static let openAppWhenRun = true
    /// What iOS 26 asks instead of openAppWhenRun.
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground }

    @MainActor func perform() async throws -> some IntentResult {
        LaunchInbox.shared.add(kind: "transfer")
        return .result()
    }
}

struct ScanIntent: AppIntent {
    static let title: LocalizedStringResource = "intent.scan"
    static let description = IntentDescription("intent.scan.about")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground }

    @MainActor func perform() async throws -> some IntentResult {
        LaunchInbox.shared.add(kind: "scan")
        return .result()
    }
}

struct RequestIntent: AppIntent {
    static let title: LocalizedStringResource = "intent.request"
    static let description = IntentDescription("intent.request.about")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground }

    @MainActor func perform() async throws -> some IntentResult {
        LaunchInbox.shared.add(kind: "request")
        return .result()
    }
}

/// What Siri answers, in whole sentences.
enum GlanceAnswer: Equatable {
    /// Not turned on in Einstellungen.
    case off
    /// On, but nobody has logged in since.
    case empty
    case known(Glance)

    static var now: GlanceAnswer {
        guard GlanceStore.isOn else { return .off }
        return GlanceStore.glance.map(GlanceAnswer.known) ?? .empty
    }

    /// "Gesamtsaldo: 1.234,56 €. Stand 29. Dez., 14:05 Uhr."
    var balance: LocalizedStringResource {
        guard case .known(let glance) = self else { return missing }
        return Self.verbatim(Self.balance(of: glance))
    }

    /// "Als Nächstes: Miete, minus 800,00 €, 3. Jan. Netflix, minus 12,99 €, Morgen."
    var upcoming: LocalizedStringResource {
        guard case .known(let glance) = self else { return missing }
        return glance.next.isEmpty ? "intent.next.none" : Self.verbatim(Self.upcoming(of: glance))
    }

    /// What to do before there is an answer.
    var missing: LocalizedStringResource {
        self == .off ? "intent.off \(Brand.name)" : "intent.empty \(Brand.name)"
    }

    static func balance(of glance: Glance) -> String {
        [labelled(glance.title, spoken(glance.amount)), glance.stamp].filter { !$0.isEmpty }.map(sentence).joined(separator: " ")
    }

    static func upcoming(of glance: Glance) -> String {
        let bookings = glance.next.map { booking in
            sentence([booking.name, spoken(booking.amount), booking.day].filter { !$0.isEmpty }.joined(separator: ", "))
        }
        return labelled(glance.nextTitle, bookings.joined(separator: " "))
    }

    /// The typographic minus is a sign to look at: a voice may pass over it, and a debt would sound like money.
    static func spoken(_ amount: String) -> String {
        guard let sign = amount.first, "−-–".contains(sign) else { return amount }
        return "minus " + amount.dropFirst().trimmingCharacters(in: .whitespaces)
    }

    private static func labelled(_ label: String, _ text: String) -> String { label.isEmpty ? text : "\(label): \(text)" }

    /// "3. Jan." has its full stop already.
    private static func sentence(_ text: String) -> String { text.hasSuffix(".") ? text : text + "." }

    /// Text that is finished, and no key to look up; a "%" in it stays one.
    private static func verbatim(_ text: String) -> LocalizedStringResource { "\(text)" }
}

/// What Siri shows under the words.
struct GlanceSnippet: View {
    enum Part { case balance, next }

    let answer: GlanceAnswer
    let shows: Part

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            switch (answer, shows) {
            case (.known(let glance), .balance):
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: glance.title).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    Text(verbatim: glance.amount)
                        .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                }
                .accessibilityElement(children: .combine)
                stamp(glance)
            case (.known(let glance), .next) where !glance.next.isEmpty:
                Text(verbatim: glance.nextTitle).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                ForEach(Array(glance.next.enumerated()), id: \.offset) { _, booking in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: booking.name).font(.body).lineLimit(1)
                            Text(verbatim: booking.day).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        Text(verbatim: booking.amount).font(.body.weight(.medium)).monospacedDigit().lineLimit(1).layoutPriority(1)
                    }
                    .accessibilityElement(children: .combine)
                }
                stamp(glance)
            case (.known(let glance), .next):
                Label { Text("intent.next.none") } icon: { Image(systemName: "calendar") }
                stamp(glance)
            case (.off, _), (.empty, _):
                Label { Text(answer.missing) } icon: { Image(systemName: answer == .off ? "gearshape" : "lock.open") }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
    }

    @ViewBuilder private func stamp(_ glance: Glance) -> some View {
        if !glance.stamp.isEmpty { Text(verbatim: glance.stamp).font(.footnote).foregroundStyle(.secondary) }
    }
}
