import AppIntents
import SwiftUI
import WidgetKit

@main
struct GirovoWidgets: WidgetBundle {
    var body: some Widget { BalanceWidget() }
}

/// The home screen widget: the Gesamtsaldo, hidden until a tap on the eye
/// shows it for a few seconds; a tap anywhere else opens the app.
///
/// It shows only what the app last handed it (WidgetStore). The app never
/// wakes for it, and it asks no bank.
struct BalanceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.kind, provider: Balances()) { BalanceView(entry: $0) }
            .configurationDisplayName("widget.title")
            .description("widget.description")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}

/// The eye: shows the figure for WidgetStore.reveal seconds, or covers it again.
struct RevealIntent: AppIntent {
    static let title: LocalizedStringResource = "widget.show"
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        WidgetStore.toggleReveal(now: Date())
        return .result()
    }
}

struct BalanceEntry: TimelineEntry {
    let date: Date
    var figure: WidgetStore.Figure?
    var revealed = false
}

struct Balances: TimelineProvider {
    /// While iOS has nothing yet, and in the gallery: covered, as it always starts.
    private static let sample = WidgetStore.Figure(amount: "", stamp: "", title: "")

    func placeholder(in context: Context) -> BalanceEntry { BalanceEntry(date: Date(), figure: Self.sample) }

    func getSnapshot(in context: Context, completion: @escaping (BalanceEntry) -> Void) {
        completion(BalanceEntry(date: Date(), figure: context.isPreview ? Self.sample : WidgetStore.figure))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BalanceEntry>) -> Void) {
        let now = Date()
        let figure = WidgetStore.figure
        var entries: [BalanceEntry] = []
        if figure != nil, let until = WidgetStore.revealedUntil(now: now) {
            entries.append(BalanceEntry(date: now, figure: figure, revealed: true))
            entries.append(BalanceEntry(date: until, figure: figure))
        } else {
            entries.append(BalanceEntry(date: now, figure: figure))
        }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct BalanceView: View {
    let entry: BalanceEntry

    /// The figure while it is hidden: no length, no digits to read off.
    private static let hidden = "••••••"
    private static let appName = Bundle.main.object(forInfoDictionaryKey: "GirovoAppName") as? String ?? ""

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .center) {
                title.font(.subheadline.weight(.medium)).foregroundStyle(.white.opacity(0.8)).lineLimit(1).minimumScaleFactor(0.75)
                Spacer(minLength: 4)
                if entry.figure != nil {
                    Button(intent: RevealIntent()) {
                        Image(systemName: entry.revealed ? "eye.slash" : "eye")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(.white)
                            .frame(width: 36, height: 36)
                            .background(.white.opacity(0.16), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(entry.revealed ? "widget.hide" : "widget.show"))
                }
            }
            Spacer(minLength: 0)
            if let figure = entry.figure {
                Text(verbatim: entry.revealed ? figure.amount : Self.hidden)
                    .font(.system(.title2, design: .rounded).weight(.semibold))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .privacySensitive()
                    .accessibilityLabel(entry.revealed ? Text(verbatim: figure.amount) : Text("widget.hidden"))
                if !figure.stamp.isEmpty {
                    Text(verbatim: figure.stamp).font(.caption).foregroundStyle(.white.opacity(0.7)).lineLimit(1).minimumScaleFactor(0.7)
                }
            } else {
                Text("widget.empty \(Self.appName)").font(.footnote).foregroundStyle(.white.opacity(0.85)).minimumScaleFactor(0.8)
            }
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .containerBackground(for: .widget) { Color("WidgetBackground") }
    }

    private var title: Text {
        if let title = entry.figure?.title, !title.isEmpty { return Text(verbatim: title) }
        return Text("widget.title")
    }
}
