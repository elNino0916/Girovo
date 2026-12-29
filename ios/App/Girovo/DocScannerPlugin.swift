import AVFoundation
import Capacitor
import UIKit
import VisionKit

/// iOS's own document scanner: "Beleg fotografieren", "Rechnung scannen". The
/// pages come back cut out and straightened, as JPEGs and, when asked, as one PDF.
@objc(GirovoDocScannerPlugin)
final class DocScannerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoDocScannerPlugin"
    let jsName = "GirovoDocScanner"
    let pluginMethods = promises("scan")

    private var scanning: Scanning?

    @objc func scan(_ call: CAPPluginCall) {
        let most = max(1, min(call.getInt("pages") ?? 1, 10))
        let wantsPdf = call.getBool("pdf") ?? false
        DispatchQueue.main.async { [self] in
            guard VNDocumentCameraViewController.isSupported, let presenter else {
                call.reject("no scanner", "unavailable")
                return
            }
            if [.denied, .restricted].contains(AVCaptureDevice.authorizationStatus(for: .video)) {
                CameraDenied.show(over: presenter) { call.resolve(["canceled": true]) }
                return
            }
            let camera = VNDocumentCameraViewController()
            let scanning = Scanning { [weak self] result in
                self?.scanning = nil
                switch result {
                case .success(nil): call.resolve(["canceled": true])
                case .failure: call.reject("the scan failed", "unavailable")
                case .success(let scan?):
                    DispatchQueue.global(qos: .userInitiated).async { Self.answer(call, scan, most, wantsPdf) }
                }
            }
            self.scanning = scanning
            camera.delegate = scanning
            presenter.present(camera, animated: true)
        }
    }

    private static func answer(_ call: CAPPluginCall, _ scan: VNDocumentCameraScan, _ most: Int, _ wantsPdf: Bool) {
        let pages = (0..<min(scan.pageCount, most)).compactMap { index in autoreleasepool { Picture.jpeg(scan.imageOfPage(at: index)) } }
        guard !pages.isEmpty else { return call.resolve(["canceled": true]) }
        var out: JSObject = ["pages": pages.map { $0.base64EncodedString() }]
        if wantsPdf { out["pdf"] = Picture.pdf(pages).base64EncodedString() }
        call.resolve(out)
    }

    private final class Scanning: NSObject, VNDocumentCameraViewControllerDelegate {
        private let done: (Result<VNDocumentCameraScan?, Error>) -> Void
        init(_ done: @escaping (Result<VNDocumentCameraScan?, Error>) -> Void) { self.done = done }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            controller.dismiss(animated: true) { [done] in done(.success(scan)) }
        }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
            controller.dismiss(animated: true) { [done] in done(.success(nil)) }
        }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            controller.dismiss(animated: true) { [done] in done(.failure(error)) }
        }
    }
}

enum Picture {
    /// Enough for small print on an A4 page, and a file that can be kept and sent.
    private static let longest: CGFloat = 2400

    static func jpeg(_ image: UIImage) -> Data? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let shrink = min(1, longest / max(pixels.width, pixels.height, 1))
        let size = CGSize(width: (pixels.width * shrink).rounded(), height: (pixels.height * shrink).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    /// One page per picture, each A4 at its longer side.
    static func pdf(_ pages: [Data]) -> Data {
        UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 595, height: 842)).pdfData { context in
            for page in pages {
                guard let image = UIImage(data: page) else { continue }
                let scale = 842 / max(image.size.width, image.size.height)
                let sheet = CGRect(x: 0, y: 0, width: image.size.width * scale, height: image.size.height * scale)
                context.beginPage(withBounds: sheet, pageInfo: [:])
                image.draw(in: sheet)
            }
        }
    }
}
