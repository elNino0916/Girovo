import Capacitor
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// The categories' model: Apple's own on the phone (Apple Intelligence, iOS
/// 26), where Android asks Gemini Nano (NanoPlugin.java). Nothing leaves the
/// phone, and the app brings no model of its own.
///
/// "nano" is the page's name for "the system's model on this phone"; the
/// states and reasons are Android's, with these meanings here: "aicore" —
/// Apple Intelligence is off in Einstellungen; "update" — an iOS before 26;
/// "unavailable" — an iPhone without it.
@objc(GirovoNanoPlugin)
final class NanoPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoNanoPlugin"
    let jsName = "GirovoNano"
    let pluginMethods = promises("status", "download", "classify", "prompt", "progress")

    private struct Progress {
        var total = 0
        var done = 0
        var waiting: String?
    }
    private let state = Guarded(Progress())
    /// One batch after the other; a question does not wait behind them.
    private var batches: Task<Void, Never>?
    private let line = NSLock()

    // MARK: - Whether this phone has it

    @objc func status(_ call: CAPPluginCall) { call.resolve(Self.status()) }

    /// iOS fetches it by itself once Apple Intelligence is on; there is nothing to start.
    @objc func download(_ call: CAPPluginCall) { call.resolve(Self.status()) }

    static func status() -> JSObject {
        #if canImport(FoundationModels)
        if #available(iOS 26, *) {
            switch SystemLanguageModel.default.availability {
            case .available: return ["state": "available", "model": "Apple Intelligence"]
            case .unavailable(.modelNotReady): return ["state": "downloading"]
            case .unavailable(.appleIntelligenceNotEnabled): return ["state": "unsupported", "reason": "aicore"]
            case .unavailable: return ["state": "unsupported", "reason": "unavailable"]
            }
        }
        #endif
        return ["state": "unsupported", "reason": "update"]
    }

    // MARK: - Asking it

    /// One prompt per item, answered in order: each on its own, with nothing of the one before in mind.
    @objc func classify(_ call: CAPPluginCall) {
        let system = call.getString("system") ?? ""
        let prefix = call.getString("prefix") ?? ""
        let items = (call.getArray("items") ?? []).compactMap { item -> (id: String, text: String)? in
            guard let item = item as? JSObject, let id = item["id"] as? String else { return nil }
            return (id, item["text"] as? String ?? "")
        }
        change { $0.total += items.count }
        line.withLock {
            let before = batches
            batches = Task(priority: .utility) { [weak self] in
                await before?.value
                var answers: JSObject = [:]
                for item in items {
                    let answer = await self?.ask(system, prefix + item.text, 24)
                    answers[item.id] = answer ?? NSNull()
                    self?.change {
                        $0.done += 1
                        $0.waiting = nil
                    }
                }
                // The queue is empty: the next batch counts from nought.
                self?.change { if $0.done >= $0.total { $0 = Progress() } }
                call.resolve(["answers": answers])
            }
        }
    }

    @objc func prompt(_ call: CAPPluginCall) {
        let system = call.getString("system") ?? ""
        let text = call.getString("text") ?? ""
        let most = max(1, min(call.getInt("maxTokens") ?? 96, 1024))
        Task(priority: .userInitiated) { [weak self] in
            call.resolve(["text": await self?.ask(system, text, most) ?? NSNull()])
        }
    }

    @objc func progress(_ call: CAPPluginCall) { call.resolve(Self.shown(state())) }

    private func change(_ body: (inout Progress) -> Void) {
        let now = state.with { progress in
            body(&progress)
            return progress
        }
        notifyListeners("progress", data: Self.shown(now))
    }

    private static func shown(_ progress: Progress) -> JSObject {
        ["active": progress.total > 0, "done": progress.done, "total": progress.total, "waiting": progress.waiting ?? NSNull()]
    }

    #if canImport(FoundationModels)
    /// The same answer to the same question, every time.
    @available(iOS 26, *)
    private static func options(_ most: Int) -> GenerationOptions {
        var options = GenerationOptions(maximumResponseTokens: most)
        options.sampling = .greedy
        return options
    }
    #endif

    /// nil after an error the model calls final. Busy, or the app not in front, is waited out.
    private func ask(_ system: String, _ text: String, _ most: Int) async -> String? {
        #if canImport(FoundationModels)
        guard #available(iOS 26, *) else { return nil }
        var pause = 2.0
        var faults = 0
        while !Task.isCancelled {
            guard SystemLanguageModel.default.isAvailable else { return nil }
            if !AppState.inFront {
                state.with { $0.waiting = "background" }
                try? await Task.sleep(for: .seconds(1))
                continue
            }
            do {
                // Bookings and questions are the user's own text, sorted and not answered back.
                let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
                let session = LanguageModelSession(model: model, instructions: system)
                let answer = try await session.respond(to: text, options: Self.options(most))
                return answer.content
            } catch let error as LanguageModelSession.GenerationError {
                switch error {
                case .rateLimited, .concurrentRequests, .assetsUnavailable:
                    change { $0.waiting = "busy" }
                    try? await Task.sleep(for: .seconds(pause))
                    pause = min(pause * 2, 16)
                    faults += 1
                    if faults > 20 { return nil }
                default: return nil
                }
            } catch {
                faults += 1
                if faults >= 3 { return nil }
                try? await Task.sleep(for: .seconds(1))
            }
        }
        #endif
        return nil
    }
}
