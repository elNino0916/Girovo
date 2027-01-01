import SwiftUI

/// The balance, and a turn of the crown below it what is expected next.
///
/// Covered at first like the home screen widget, for others see a wrist too: a
/// tap shows the amounts for a few seconds, a lowered wrist covers them at once.
struct GlanceView: View {
    let glance: Glance

    /// As long as the widget's (WidgetStore.reveal).
    private static let reveal = Duration.seconds(15)

    @State private var opened = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.isLuminanceReduced) private var isDimmed

    /// Not only `opened`: the always-on screen and the app switcher's picture must never have the amounts.
    private var isShown: Bool { opened && !isDimmed && phase == .active }

    var body: some View {
        NavigationStack {
            TabView {
                BalancePage(glance: glance, isShown: isShown, toggle: toggle)
                    .containerBackground(LinearGradient(colors: [.navy, .deepNavy], startPoint: .top, endPoint: .bottom), for: .tabView)
                if !glance.next.isEmpty {
                    NextPage(glance: glance, isShown: isShown, isDimmed: isDimmed)
                        .containerBackground(LinearGradient(colors: [.navy, .deepNavy], startPoint: .top, endPoint: .center), for: .tabView)
                }
            }
            .tabViewStyle(.verticalPage)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: toggle) {
                        Label(isShown ? "amount.hide" : "amount.show", systemImage: isShown ? "eye.slash" : "eye")
                    }
                }
            }
        }
        .task(id: opened) {
            guard opened, (try? await Task.sleep(for: Self.reveal)) != nil else { return }
            opened = false
        }
        .onChange(of: phase) { if phase != .active { opened = false } }
        .onChange(of: isDimmed) { if isDimmed { opened = false } }
    }

    private func toggle() { opened.toggle() }
}

private struct BalancePage: View {
    let glance: Glance
    let isShown: Bool
    let toggle: () -> Void

    /// The figure while it is hidden: no length, no digits to read off.
    private static let hidden = "••••••"

    var body: some View {
        // Scrolls only where large text needs it.
        ViewThatFits(in: .vertical) {
            figure
            ScrollView { figure }
        }
    }

    private var figure: some View {
        Button(action: toggle) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: glance.title).font(.headline).foregroundStyle(.white.opacity(0.85))
                // One line's height for the dots and for a long amount set smaller: nothing jumps on a tap.
                Text(verbatim: " ")
                    .frame(maxWidth: .infinity)
                    .overlay(alignment: .leading) {
                        Text(verbatim: isShown ? glance.amount : Self.hidden)
                            .monospacedDigit()
                            .minimumScaleFactor(0.5)
                            .privacySensitive()
                            .contentTransition(.opacity)
                    }
                    .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                    .lineLimit(1)
                if !glance.stamp.isEmpty {
                    Text(verbatim: glance.stamp).font(.footnote).foregroundStyle(.white.opacity(0.75))
                }
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, alignment: .leading)
            .scenePadding(.horizontal)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(Text(verbatim: glance.title))
        .accessibilityValue(isShown ? Text(verbatim: "\(glance.amount), \(glance.stamp)") : Text("amount.hidden"))
        .accessibilityHint(Text(isShown ? "amount.hide" : "amount.show"))
        .accessibilityAction(.default, toggle)
    }
}

private struct NextPage: View {
    let glance: Glance
    let isShown: Bool
    let isDimmed: Bool

    var body: some View {
        List {
            Section {
                ForEach(Array(glance.next.enumerated()), id: \.offset) { _, booking in
                    BookingRow(booking: booking, isShown: isShown)
                }
            } header: {
                Text(verbatim: glance.nextTitle)
            }
        }
        // Who gets money when is nobody else's either.
        .redacted(reason: isDimmed ? .privacy : [])
    }
}

private struct BookingRow: View {
    let booking: Glance.Booking
    let isShown: Bool

    private var isIncoming: Bool { !booking.amount.contains { "−-–".contains($0) } }
    private var amount: String { isIncoming && !booking.amount.hasPrefix("+") ? "+" + booking.amount : booking.amount }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: booking.name).font(.body).lineLimit(2).privacySensitive()
            // Side by side where it fits, one below the other in large text.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    day
                    Spacer(minLength: 8)
                    figure
                }
                VStack(alignment: .leading, spacing: 2) {
                    day
                    figure.minimumScaleFactor(0.6)
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(booking.name), \(booking.day)"))
        .accessibilityValue(isShown ? Text(verbatim: amount) : Text("amount.hidden"))
    }

    private var day: some View {
        Text(verbatim: booking.day).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
    }

    private var figure: some View {
        Text(verbatim: isShown ? amount : "••••")
            .font(.system(.body, design: .rounded).weight(.medium))
            .monospacedDigit()
            .foregroundStyle(isShown && isIncoming ? Color.green : Color.primary)
            .lineLimit(1)
            .privacySensitive()
    }
}
