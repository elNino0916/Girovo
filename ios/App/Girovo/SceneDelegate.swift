import UIKit

/// The app's one window, and the ways into it beyond the icon: a shortcut on
/// the icon, or a file handed over by another app (LaunchPlugin).
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var root: RootViewController?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        if let shortcut = options.shortcutItem { LaunchInbox.shared.add(shortcut: shortcut) }
        for context in options.urlContexts { LaunchInbox.shared.add(file: context.url) }

        let root = RootViewController()
        let window = UIWindow(windowScene: scene)
        window.rootViewController = root
        window.backgroundColor = Brand.navy
        window.makeKeyAndVisible()
        self.window = window
        self.root = root
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        for context in contexts { LaunchInbox.shared.add(file: context.url) }
    }

    func windowScene(_ scene: UIWindowScene, performActionFor item: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(LaunchInbox.shared.add(shortcut: item))
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        AppState.inFront = true
        root?.cover(false)
        WidgetStore.clearIfNotPlaced()
    }

    /// The app switcher shows the app from here on; Face ID's question over it does not count.
    func sceneWillResignActive(_ scene: UIScene) {
        AppState.inFront = false
        if !AppState.prompting { root?.cover(true) }
    }

    /// iOS takes the picture it keeps for the app switcher right after this.
    func sceneDidEnterBackground(_ scene: UIScene) {
        AppState.inFront = false
        root?.cover(true)
        BackgroundState.scheduleIfOn()
    }
}
