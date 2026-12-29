import Capacitor
import ImageIO
import UIKit
import Vision

/// The text in a picture, line by line with each line's box (lib/receipt-read.ts
/// reads a receipt's sum by where it stands). iOS reads it on the phone.
@objc(GirovoTextPlugin)
final class TextPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoTextPlugin"
    let jsName = "GirovoText"
    let pluginMethods = promises("recognize")

    @objc func recognize(_ call: CAPPluginCall) {
        guard let data = call.data("data"), let image = UIImage(data: data), let picture = image.cgImage else {
            call.reject("not a picture", "invalid")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages = ["de-DE", "en-US"]
            // It would make words of numbers and references.
            request.usesLanguageCorrection = false
            do {
                try VNImageRequestHandler(cgImage: picture, orientation: Self.orientation(image.imageOrientation)).perform([request])
            } catch {
                call.reject("the text could not be read", "unavailable")
                return
            }
            let width = image.size.width * image.scale
            let height = image.size.height * image.scale
            let lines: [JSObject] = Self.ordered(request.results ?? []).compactMap { line in
                guard let text = line.topCandidates(1).first?.string else { return nil }
                // Vision counts from the bottom left, in parts of the picture.
                let box = line.boundingBox
                let edges = [box.minX * width, (1 - box.maxY) * height, box.maxX * width, (1 - box.minY) * height].map { Int($0.rounded()) }
                return ["text": text, "box": edges]
            }
            call.resolve([
                "text": lines.compactMap { $0["text"] as? String }.joined(separator: "\n"),
                "lines": lines, "width": Int(width), "height": Int(height),
            ])
        }
    }

    /// From top to bottom, and within a line from left to right.
    private static func ordered(_ lines: [VNRecognizedTextObservation]) -> [VNRecognizedTextObservation] {
        lines.sorted { a, b in
            let (one, two) = (a.boundingBox, b.boundingBox)
            if abs(one.midY - two.midY) < min(one.height, two.height) / 2 { return one.minX < two.minX }
            return one.midY > two.midY
        }
    }

    private static func orientation(_ orientation: UIImage.Orientation) -> CGImagePropertyOrientation {
        switch orientation {
        case .up: .up
        case .upMirrored: .upMirrored
        case .down: .down
        case .downMirrored: .downMirrored
        case .left: .left
        case .leftMirrored: .leftMirrored
        case .right: .right
        case .rightMirrored: .rightMirrored
        @unknown default: .up
        }
    }
}
