// Girovo's own pages on girovo.de, in the language the app is shown in. One
// place for them: Einstellungen → Über Girovo and the login's privacy notes
// both link the privacy policy; the step before the bank links the terms.

import type { Locale } from './i18n/locale';

export const WEBSITE_URL = 'https://girovo.de';
/** Questions, bugs and wishes go to GitHub's issue forms (.github/ISSUE_TEMPLATE); only a security hole goes by mail (SECURITY.md). */
export const SUPPORT_URL = 'https://github.com/elNino0916/Girovo/issues/new/choose';
/** A donation: Über Girovo and the login (owner, 2026-12-20). */
export const SPONSOR_URL = 'https://github.com/sponsors/elNino0916';

/** The privacy policy (girovo-website pages/privacy.vue). */
export const privacyUrl = (locale: Locale): string =>
  locale === 'de' ? `${WEBSITE_URL}/datenschutz` : `${WEBSITE_URL}/en/privacy`;

/** The terms of use (girovo-website pages/terms.vue), agreed to at the first start (lib/terms.ts). */
export const termsUrl = (locale: Locale): string =>
  locale === 'de' ? `${WEBSITE_URL}/nutzungsbedingungen` : `${WEBSITE_URL}/en/terms`;

/** Where a FinTS product ID is requested, for a source build (docs/source-builds.md). */
export const PRODUCT_ID_URL = 'https://www.fints.org/de/hersteller/produktregistrierung';

/** The Impressum. */
export const imprintUrl = (locale: Locale): string =>
  locale === 'de' ? `${WEBSITE_URL}/impressum` : `${WEBSITE_URL}/en/legal-notice`;
