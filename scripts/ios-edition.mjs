// The iPhone app's identity: Girovo's, or a source build's own
// (docs/source-builds.md). scripts/build-ios.mjs writes it where Xcode reads
// it; scripts/source-build.test.mjs holds the two apart.

import { SOURCE_NAME, editionOf, nameOf } from '../lib/edition.ts';

export const GIROVO_BUNDLE_ID = 'de.mtmedia.apple.girovo';
export const SOURCE_BUNDLE_ID = 'local.eigenerbuild.ios';

/**
 * CFBundleVersion as the Android app counts its versionCode
 * (android/app/build.gradle): 7.2.0 → 70200. A pre-release part has no place
 * in Apple's version numbers; the app shows the whole one (GirovoVersion).
 */
export function buildNumber(version) {
  const [major, minor, patch] = version.split('-')[0].split('.').map(Number);
  return major * 10000 + minor * 100 + patch;
}

export function iosEdition(official, version) {
  const bundleId = official ? GIROVO_BUNDLE_ID : SOURCE_BUNDLE_ID;
  const name = official ? nameOf(editionOf(version)) : SOURCE_NAME;
  const values = {
    GIROVO_BUNDLE_ID: bundleId,
    GIROVO_NAME: name,
    GIROVO_APP_GROUP: `group.${bundleId}`,
    GIROVO_VERSION: version,
    MARKETING_VERSION: version.split('-')[0],
    // Each upload to App Store Connect needs a higher one: GIROVO_BUILD in the environment adds a part.
    CURRENT_PROJECT_VERSION: process.env.GIROVO_BUILD ? `${buildNumber(version)}.${process.env.GIROVO_BUILD}` : String(buildNumber(version)),
    ASSETCATALOG_COMPILER_APPICON_NAME: official ? 'AppIcon' : 'AppIconSource',
    GIROVO_LAUNCH_SCREEN: official ? 'LaunchScreen' : 'LaunchScreenSource',
    // Girovo in the car, only with GIROVO_CARPLAY=1 in the environment: Apple grants CarPlay by category and
    // has none for banks. ios/project.yml picks the entitlements and the code by it.
    GIROVO_CARPLAY: process.env.GIROVO_CARPLAY === '1' ? 'YES' : 'NO',
  };
  const xcconfig = [
    '// Written by scripts/build-ios.mjs — not kept in git.',
    '#include? "Signing.xcconfig"',
    ...Object.entries(values).map(([k, v]) => `${k} = ${v}`),
    '',
  ].join('\n');
  return { bundleId, name, xcconfig };
}
