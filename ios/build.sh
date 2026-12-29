#!/bin/bash
# On a Mac: makes the Xcode project and builds the app for the simulator.
#
#   ios/build.sh [Debug|Release]          build
#   ios/build.sh test [simulator name]    unit tests, optimised as the app that ships
#
# Needs Xcode 26 or later and XcodeGen; what scripts/build-ios.mjs writes has to be there.
set -o pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
XCODEGEN=${XCODEGEN:-$(command -v xcodegen)}
[ -x "$XCODEGEN" ] || { echo "✗ XcodeGen is missing (brew install xcodegen, or XCODEGEN=<path>)"; exit 1; }
[ -f App/Edition.xcconfig ] && [ -d App/public ] || { echo "✗ node scripts/build-ios.mjs has to run first"; exit 1; }
mkdir -p build
"$XCODEGEN" generate --quiet || exit 1

# Signed for nobody ("-"): enough for the simulator, whose keychain and app group want some signature.
common=(-project Girovo.xcodeproj -scheme Girovo -derivedDataPath build/dd CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO DEVELOPMENT_TEAM=)
say() { grep -E "error:|warning: |Test Case.*(passed|failed)|\*\* .* \*\*" "$1" | grep -v "/Packages/\|appintentsmetadataprocessor\|^ld: warning" | sed "s|$PWD/||g" | awk '!seen[$0]++' | head -80; }

# A simulator of our own, so that nobody else's is touched: made the first time.
simulator() {
  local name="Girovo ${1:-iPhone 18 Pro}" udid
  udid=$(xcrun simctl list devices available | grep -F "    $name (" | grep -oE '[0-9A-F-]{36}' | head -1)
  [ -n "$udid" ] || udid=$(xcrun simctl create "$name" "${1:-iPhone 18 Pro}")
  xcrun simctl bootstatus "$udid" -b > /dev/null
  echo "$udid"
}

case "${1:-Debug}" in
  test)
    xcodebuild build-for-testing "${common[@]}" -configuration Release -destination 'generic/platform=iOS Simulator' > build/test-build.log 2>&1 || { say build/test-build.log; exit 1; }
    say build/test-build.log
    udid=$(simulator "$2")
    # Straight in the simulator: the tests need no app around them, and `xcodebuild test`
    # refuses where the Mac's simulator service is older than Xcode.
    agents="$DEVELOPER_DIR/Platforms/iPhoneSimulator.platform/Developer/Library/Xcode/Agents"
    products="$PWD/build/dd/Build/Products/Release-iphonesimulator"
    SIMCTL_CHILD_GIROVO_BACKGROUND_JS="$PWD/App/public/mobile-background.js" SIMCTL_CHILD_DYLD_FRAMEWORK_PATH="$products" \
      xcrun simctl spawn "$udid" "$agents/xctest" -XCTest All "$products/GirovoTests.xctest" > build/test.log 2>&1
    status=$?
    grep -E "error:|passed|failed|skipped|Executed|scrypt|background:|crash" build/test.log | head -80
    exit $status
    ;;
  *)
    xcodebuild build "${common[@]}" -configuration "${1:-Debug}" -destination 'generic/platform=iOS Simulator' > build/build.log 2>&1
    status=$?
    say build/build.log
    exit $status
    ;;
esac
