# Girovo for iPhone

The iPhone app is built like the [Android app](../android/README.md): Girovo's
own page in a web view, Girovo's own route handlers in a worker beside it, and
the phone talking to the bank directly. No server in between.

- **The page** is exported for the phone (`GIROVO_TARGET=ios`, `.next-ios/`).
  In the page `IS_ANDROID` means "the phone's shell" and is true here as well;
  `IS_IOS` (`lib/platform.ts`) marks what only the iPhone does.
- **The plugins** (`App/Girovo/*Plugin.swift`) carry the names and answers of
  the Android ones; `mobile/native.ts` describes both. What the iPhone has no
  counterpart for is in `AbsentPlugins.swift` and says so.
- **Capacitor** comes from npm and is copied to `Packages/`; a build needs no
  network.

```
project.yml        the Xcode project, for XcodeGen (Girovo.xcodeproj is not kept in git)
App/Girovo/        the app
App/GirovoWidget/  the home screen widget; App/Shared/ is what it and the app share
App/Watch/         the Apple Watch app
App/Glance/        what the app keeps for Siri, the watch and CarPlay
App/GirovoTests/   unit tests
build.sh           build and test on a Mac; remote.sh does it over SSH
store/             the pictures for App Store Connect, and what draws them
```

## Building

Needs Xcode 26 or later and [XcodeGen](https://github.com/yonaskolb/XcodeGen)
(`brew install xcodegen`).

```bash
npm run ios:build                  # on a Mac: all of it, for the simulator
ios/build.sh test                  # unit tests, in a simulator of their own

npm run ios:web                    # on any computer: the page and the project's values
ios/remote.sh <ssh host> Debug     # …and the rest on a Mac over SSH
ios/remote.sh <ssh host> test
```

Without the official values it is a source build: "Eigener Build",
`local.eigenerbuild.ios`, demo only
([docs/source-builds.md](../docs/source-builds.md)).

After a change to JavaScript run `npm run ios:web` again; the app and its
background check carry copies.

## Onto a phone, and to the App Store

1. In the Apple Developer account of the team: the App IDs
   `de.mtmedia.apple.girovo` and `de.mtmedia.apple.girovo.widget`, both with
   the app group `group.de.mtmedia.apple.girovo`, and
   `de.mtmedia.apple.girovo.watchkitapp` for the watch, without one.
2. `App/Signing.xcconfig` (not kept in git):

   ```
   DEVELOPMENT_TEAM = ABCDE12345
   CODE_SIGN_STYLE = Automatic
   ```
3. `node scripts/build-ios.mjs --official --web-only` with `official.json` in
   place. It fails without the values, so no source build gets uploaded.
4. `xcodegen generate` in `ios/`, open `Girovo.xcodeproj`, *Product → Archive*.
   Every upload needs a higher build number: `GIROVO_BUILD=2` in step 3 makes
   70200.2 of 70200.

Left to the account's owner, on purpose:

- **Encryption.** `ITSAppUsesNonExemptEncryption` is not set, so App Store
  Connect asks at every upload. The app uses HTTPS and seals its own data with
  published algorithms (AES-GCM, scrypt).
- **App privacy.** `PrivacyInfo.xcprivacy` declares the official build's error
  reports and, after a yes, usage with a random install ID
  ([Telemetry](../README.md#telemetry)). The answers in App Store Connect have
  to say the same.
- **For the review:** *Ohne Bank ausprobieren* on the login needs no account.

`store/` has the pictures; `node ios/store/quelle/bilder.mjs` draws them again.
The screens are the demo's, with made-up accounts, and show names and logos of
banks and shops.

## What differs from Android

| | Here |
|---|---|
| Fingerprint login | Face ID or Touch ID; the PIN sealed under a key in the keychain that only a face or finger enrolled at that time opens |
| Approval in the bank's app | iOS stops an app about 30 seconds after it leaves the screen. The request goes on when Girovo is back |
| Check for new Umsätze | when iOS allows it, not on a fixed schedule, and never after the app was swiped away |
| Gemini Nano | Apple Intelligence (iOS 26, iPhone 15 Pro or later): categories and *Frag deine Umsätze*. It cleans no payee names, it shortens and invents too many |
| Girovo's own model (Gemma) | not there |
| Updates, Girovo Plus, review prompt | not there; the App Store updates the app |
| Screenshots | blocked until *Einstellungen → Sicherheit → Screenshots sperren* is turned off: they, recordings and a mirrored screen show Girovo empty. iOS has no official way for that, so `ScreenGuard.swift` draws the page inside a password field's view, and offers no switch where a future iOS has none. Check it on a real iPhone with every new iOS. The app switcher always shows a cover |
| Device check | signs of a jailbreak only. An iPhone attests nothing an app could check without a server |
| Kontoauszug, Belege | a PDF in the share sheet, which prints as well |
| Material You | Girovo's green |
| Any keyboard | iOS's own only (`AppDelegate.swift`): a keyboard from another company would read login names and a PIN being shown |
| Material 3 | Liquid Glass (DESIGN.md, *The iPhone*): `app/ios.css` for the page, `components/ui/ios.tsx` and `app/ios-controls.css` for its controls, `Symbols.swift` for its icons, `TabBar.swift` for the tab bar, which is iOS's own over the web view. Before iOS 26 the tab bar is the translucent one |

## Siri, Apple Watch, CarPlay

*Einstellungen → Siri & Apple Watch* is off at first. On, the app keeps one
small file (`App/Glance/GlanceStore.swift`): the Gesamtsaldo and the next
expected bookings, as the page last showed them. Nobody who reads it asks a
bank, and turning it off, *Gerät vergessen* and wiping the data delete it.

- **Siri** (`Intents.swift`): balance and next bookings are said only while the
  iPhone is unlocked. Überweisen, GiroCode scannen and Geld anfordern open the
  form behind the login; no action sends money.
- **Apple Watch** (`App/Watch/`, `WatchLink.swift`): the same figures, covered
  until tapped and again after 15 seconds. The watch has no login. Notices of
  the iPhone show on it by themselves, as iOS does for every app.
- **CarPlay** (`CarPlayScene.swift`, `CarPin.swift`): the same figures behind a
  PIN of its own. Not in the normal build: Apple grants CarPlay by category,
  has none for banks, and without its grant the app cannot be signed.
  `GIROVO_CARPLAY=1 node scripts/build-ios.mjs` builds it, for the simulator.
  The home screen widget shows in CarPlay without any of this (iOS 26).

## The background check

`BackgroundCheck.swift` runs `mobile-background.js` in JavaScriptCore, without
a web view. What JavaScriptCore lacks (`fetch`, `TextEncoder`, `URL` …) comes
from `mobile/background/web.ts`, scrypt from `Scrypt.swift`.
`mobile/background/web.test.ts` runs the same bundle in an empty context.
