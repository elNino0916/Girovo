import BackgroundTasks
import Capacitor
#if GIROVO_CARPLAY_YES
import CarPlay
#endif
import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Before anything reads the keychain: what an earlier installation left there goes.
        Install.tidy()
        // iOS wants every background task named before the app has finished launching.
        BackgroundCheck.register()
        UNUserNotificationCenter.current().delegate = self
        WatchLink.shared.start()
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        #if GIROVO_CARPLAY_YES
        if CarPin.available, session.role == .carTemplateApplication {
            configuration.sceneClass = CPTemplateApplicationScene.self
            configuration.delegateClass = CarPlayScene.self
            return configuration
        }
        #endif
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    /// Only iOS's own keyboard types here. iOS keeps others off password fields
    /// by itself, but not off a login name, an IBAN, or a PIN that is being shown.
    func application(
        _ application: UIApplication,
        shouldAllowExtensionPointIdentifier point: UIApplication.ExtensionPointIdentifier
    ) -> Bool {
        point != .keyboard
    }

    /// With the app in front its own session reads the banks: nothing pops up over it.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.list]
    }
}
