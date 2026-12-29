import SwiftUI

/// The Apple Watch app: the Gesamtsaldo and the next expected bookings, as the
/// iPhone last handed them over (GlanceLink). It asks no bank and holds no login.
@main
struct GirovoWatchApp: App {
    @State private var link = GlanceLink()

    var body: some Scene {
        WindowGroup { RootView(link: link) }
            // Also while nobody looks: turned off on the iPhone, the copy here has to go.
            .backgroundTask(.watchConnectivity) { await link.receivePending() }
    }
}

extension Color {
    /// Girovo's navy, as behind the home screen widget.
    static let navy = Color(red: 10 / 255, green: 44 / 255, blue: 94 / 255)
    static let deepNavy = Color(red: 4 / 255, green: 17 / 255, blue: 38 / 255)
}

struct RootView: View {
    let link: GlanceLink
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Group {
            if let glance = link.glance {
                GlanceView(glance: glance)
            } else {
                EmptyStateView(isOn: link.isOn)
            }
        }
        .onChange(of: phase) { if phase == .active { link.refresh() } }
    }
}

/// Nothing to show yet, and what to do about it on the iPhone.
struct EmptyStateView: View {
    let isOn: Bool

    private static let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    Image(systemName: isOn ? "iphone" : "iphone.gen3.radiowaves.left.and.right")
                        .font(.title2)
                        .foregroundStyle(.white.opacity(0.85))
                        .accessibilityHidden(true)
                    Text(isOn ? "empty.waiting.title" : "empty.off.title").font(.headline).accessibilityAddTraits(.isHeader)
                    Text(isOn ? "empty.waiting.text \(Self.appName)" : "empty.off.text \(Self.appName)")
                        .font(.body)
                        .foregroundStyle(.white.opacity(0.85))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .scenePadding(.horizontal)
            }
            .containerBackground(LinearGradient(colors: [.navy, .deepNavy], startPoint: .top, endPoint: .bottom), for: .navigation)
        }
    }
}
