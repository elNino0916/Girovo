import AVFoundation
import Capacitor
import UIKit

/// "GiroCode scannen": the camera, until it sees a QR code. Android asks
/// Google's scanner; here it is a screen of the app's own.
@objc(GirovoScannerPlugin)
final class ScannerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GirovoScannerPlugin"
    let jsName = "GirovoScanner"
    let pluginMethods = promises("scan")

    @objc func scan(_ call: CAPPluginCall) {
        guard AVCaptureDevice.default(for: .video) != nil else {
            call.reject("no camera", "unavailable")
            return
        }
        AVCaptureDevice.requestAccess(for: .video) { allowed in
            DispatchQueue.main.async { [self] in
                guard let presenter else { return call.resolve(["canceled": true]) }
                guard allowed else {
                    CameraDenied.show(over: presenter) { call.resolve(["canceled": true]) }
                    return
                }
                let screen = ScannerScreen { value in
                    call.resolve(value.map { ["value": $0] } ?? ["canceled": true])
                }
                screen.modalPresentationStyle = .fullScreen
                presenter.present(screen, animated: true)
            }
        }
    }
}

/// iOS asks for the camera once. After a no, only Einstellungen changes it.
@MainActor
enum CameraDenied {
    static func show(over presenter: UIViewController, _ done: @escaping () -> Void) {
        let alert = UIAlertController(
            title: String(localized: "camera.denied.title"), message: String(localized: "camera.denied.text \(Brand.name)"), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "cancel"), style: .cancel) { _ in done() })
        alert.addAction(UIAlertAction(title: String(localized: "settings"), style: .default) { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            done()
        })
        presenter.present(alert, animated: true)
    }
}

private final class ScannerScreen: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "girovo.scanner")
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private let frame = UIView()
    private var done: ((String?) -> Void)?

    init(_ done: @escaping (String?) -> Void) {
        self.done = done
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)

        frame.layer.borderColor = UIColor.white.cgColor
        frame.layer.borderWidth = 3
        frame.layer.cornerRadius = 24
        frame.layer.cornerCurve = .continuous
        frame.isUserInteractionEnabled = false

        let hint = UILabel()
        hint.text = String(localized: "scan.hint")
        hint.font = .preferredFont(forTextStyle: .headline)
        hint.adjustsFontForContentSizeCategory = true
        hint.textColor = .white
        hint.textAlignment = .center
        hint.numberOfLines = 0
        hint.layer.shadowOpacity = 0.6
        hint.layer.shadowOffset = .zero

        var look = UIButton.Configuration.filled()
        look.image = UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(weight: .semibold))
        look.baseBackgroundColor = UIColor.black.withAlphaComponent(0.5)
        look.baseForegroundColor = .white
        look.cornerStyle = .capsule
        let close = UIButton(configuration: look, primaryAction: UIAction { [weak self] _ in self?.finish(nil) })
        close.accessibilityLabel = String(localized: "cancel")

        for item in [frame, hint, close] {
            item.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(item)
        }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            frame.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            frame.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            frame.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.68),
            frame.heightAnchor.constraint(equalTo: frame.widthAnchor),
            hint.topAnchor.constraint(equalTo: frame.bottomAnchor, constant: 28),
            hint.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 32),
            hint.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -32),
            close.topAnchor.constraint(equalTo: safe.topAnchor, constant: 12),
            close.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            close.widthAnchor.constraint(equalToConstant: 44),
            close.heightAnchor.constraint(equalToConstant: 44),
        ])
        queue.async { [self] in start() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        queue.async { [session] in session.stopRunning() }
        // Closed some other way: the page still gets its answer.
        done?(nil)
        done = nil
    }

    private func start() {
        guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else {
            return DispatchQueue.main.async { self.finish(nil) }
        }
        session.addInput(input)
        let codes = AVCaptureMetadataOutput()
        guard session.canAddOutput(codes) else { return DispatchQueue.main.async { self.finish(nil) } }
        session.addOutput(codes)
        codes.setMetadataObjectsDelegate(self, queue: .main)
        codes.metadataObjectTypes = [.qr]
        if (try? camera.lockForConfiguration()) != nil {
            if camera.isAutoFocusRangeRestrictionSupported { camera.autoFocusRangeRestriction = .near }
            camera.unlockForConfiguration()
        }
        session.startRunning()
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let value = objects.lazy.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first else { return }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        finish(value)
    }

    private func finish(_ value: String?) {
        guard let done else { return }
        self.done = nil
        // Answered once the screen is gone: what the page opens next must not land under it.
        dismiss(animated: true) { done(value) }
    }
}
