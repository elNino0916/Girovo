// Only in a build with GIROVO_CARPLAY=1 (ios/project.yml); every other one does not even link CarPlay.
#if GIROVO_CARPLAY_YES
import CarPlay

/// Girovo on the car's screen: the PIN, then the Gesamtsaldo and the next
/// expected bookings the app last showed (GlanceStore). It asks no bank and
/// moves no money.
///
/// One template at a time, always the root: a driving task app may stack two
/// before iOS 26.4, and there is nothing here to go back to.
final class CarPlayScene: UIResponder, CPTemplateApplicationSceneDelegate {
    private weak var scene: CPTemplateApplicationScene?
    private var car: CPInterfaceController?
    private var grid: CPGridTemplate?
    private var delete: CPBarButton?
    /// What has been typed. Never shown, only how much of it.
    private var typed = ""
    private var checking = false
    private var unlocked = false
    /// Counts the screens shown, so that a check that comes back late opens nothing.
    private var round = 0

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didConnect controller: CPInterfaceController) {
        self.scene = scene
        car = controller
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(glanceChanged), name: .glanceChanged, object: nil)
        center.addObserver(self, selector: #selector(pinChanged), name: .carPinChanged, object: nil)
        lock()
    }

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didDisconnectInterfaceController controller: CPInterfaceController) {
        NotificationCenter.default.removeObserver(self)
        unlocked = false
        typed = ""
        round += 1
        grid = nil
        delete = nil
        car = nil
    }

    /// Left for another app or the car's home screen. Locked now, not on the
    /// way back, or the figures would show for a moment first. Siri or a
    /// message over it only makes it inactive, and that is not leaving.
    func sceneDidEnterBackground(_ scene: UIScene) { lock() }

    /// The car went from day to night, or back.
    func contentStyleDidChange(_ style: UIUserInterfaceStyle) { grid?.updateGridButtons(buttons()) }

    @objc private func glanceChanged() {
        DispatchQueue.main.async { [self] in
            // Half a PIN stays: the grid shows nothing of what has changed.
            if grid == nil || !GlanceStore.isOn { show() }
        }
    }

    @objc private func pinChanged() {
        DispatchQueue.main.async { [self] in lock() }
    }

    private func lock() {
        unlocked = false
        show()
    }

    // MARK: - Screens

    private func show() {
        guard let car else { return }
        typed = ""
        checking = false
        round += 1
        grid = nil
        delete = nil
        let screen: CPTemplate
        if !GlanceStore.isOn {
            screen = note("car.off.title", String(format: text("car.off.text %@"), Brand.name))
        } else if !CarPin.isSet {
            screen = note("car.nopin.title", String(format: text("car.nopin.text %@"), Brand.name))
        } else if CarPin.isLocked {
            screen = note("car.locked.title", String(format: text("car.locked.text %@"), Brand.name))
        } else if !unlocked {
            screen = pad()
        } else if let glance = GlanceStore.glance {
            screen = figures(glance)
        } else {
            screen = note("car.empty.title", String(format: text("car.empty.text %@"), Brand.name))
        }
        car.setRootTemplate(screen, animated: false, completion: nil)
    }

    private func text(_ key: String) -> String { NSLocalizedString(key, comment: "") }

    private func note(_ title: String, _ detail: String) -> CPTemplate {
        CPInformationTemplate(
            title: Brand.name, layout: .leading, items: [CPInformationItem(title: text(title), detail: detail)], actions: [])
    }

    private func figures(_ glance: Glance) -> CPTemplate {
        var sections = [CPListSection(items: [item(glance.amount, glance.title)], header: glance.stamp, sectionIndexTitle: nil)]
        if !glance.next.isEmpty {
            let next = glance.next.map { item($0.name, "\($0.day) · \($0.amount)") }
            sections.append(CPListSection(items: next, header: glance.nextTitle, sectionIndexTitle: nil))
        }
        return CPListTemplate(title: Brand.name, sections: sections)
    }

    /// A line to read: a tap on it does nothing.
    private func item(_ text: String, _ detail: String) -> CPListItem {
        let item = CPListItem(text: text, detailText: detail)
        item.handler = { _, done in done() }
        return item
    }

    // MARK: - The PIN

    private func buttons() -> [CPGridButton] {
        (1...8).map { digit in
            CPGridButton(titleVariants: [String(digit)], image: picture(digit)) { [weak self] _ in self?.press(digit) }
        }
    }

    private func pad() -> CPTemplate {
        let grid = CPGridTemplate(title: progress, gridButtons: buttons())
        let image = UIImage(systemName: "delete.left") ?? UIImage()
        image.accessibilityLabel = text("car.pin.delete")
        let delete = CPBarButton(image: image) { [weak self] _ in self?.deleteLast() }
        delete.isEnabled = false
        grid.trailingNavigationBarButtons = [delete]
        self.grid = grid
        self.delete = delete
        return grid
    }

    /// "PIN: ● ● ○ ○"
    private var progress: String {
        let dots = (0..<CarPinLock.length).map { $0 < typed.count ? "●" : "○" }
        return String(format: text("car.pin %@"), dots.joined(separator: " "))
    }

    private func typedChanged() {
        grid?.updateTitle(progress)
        delete?.isEnabled = !typed.isEmpty && !checking
    }

    private func deleteLast() {
        guard !checking, !typed.isEmpty else { return }
        typed.removeLast()
        typedChanged()
    }

    private func press(_ digit: Int) {
        guard grid != nil, !checking, typed.count < CarPinLock.length else { return }
        typed.append(String(digit))
        checking = typed.count == CarPinLock.length
        typedChanged()
        guard checking else { return }
        let pin = typed, asked = round
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let result = CarPin.check(pin)
            DispatchQueue.main.async {
                guard let self, self.round == asked else { return }
                self.answer(result)
            }
        }
    }

    private func answer(_ result: CarPin.Result) {
        checking = false
        typed = ""
        switch result {
        case .right:
            unlocked = true
            show()
        case .locked:
            show()
        case .wrong(let left):
            typedChanged()
            // Until the next digit; the dots are empty again anyway.
            grid?.updateTitle(left == 1 ? text("car.pin.wrong.last") : String(format: text("car.pin.wrong %lld"), left))
        case .unavailable:
            typedChanged()
            grid?.updateTitle(text("car.pin.unavailable"))
        }
    }

    /// The digit on a plate, for the car's screen as it is now: light or dark, and its scale.
    private func picture(_ digit: Int) -> UIImage {
        var size = CGSize(width: 40, height: 40)
        if #available(iOS 26.0, *) { size = CPGridTemplate.maximumGridButtonImageSize }
        let dark = scene?.contentStyle == .dark
        let format = UIGraphicsImageRendererFormat()
        format.scale = max(car?.carTraitCollection.displayScale ?? 0, 2)
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            let box = CGRect(origin: .zero, size: size)
            (dark ? UIColor.white : Brand.navy).setFill()
            UIBezierPath(roundedRect: box, cornerRadius: size.height * 0.24).fill()
            let text = NSAttributedString(string: String(digit), attributes: [
                .font: UIFont.systemFont(ofSize: size.height * 0.62, weight: .semibold),
                .foregroundColor: dark ? Brand.navy : UIColor.white,
            ])
            let room = text.size()
            text.draw(at: CGPoint(x: box.midX - room.width / 2, y: box.midY - room.height / 2))
        }
    }
}
#endif
