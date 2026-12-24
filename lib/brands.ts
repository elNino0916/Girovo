// Bank brand marks — abstract chips in each group's brand color, used wherever
// a real logo file isn't present under public/logos.

export type BrandMark = {
  bg: string;
  mark: string;
  /** Foreground for the monogram; defaults to white. */
  fg?: string;
  /** Optional accent bar along the bottom edge. */
  accent?: string;
};

export const BRANDS: Record<string, BrandMark> = {
  sparkasse: { bg: '#e8412c', mark: 'S' },
  deutschebank: { bg: '#0018a8', mark: 'slash' },
  commerzbank: { bg: '#ffcc33', mark: 'C', fg: '#1a1a1a' },
  postbank: { bg: '#ffcc00', mark: 'P', fg: '#0066b3' },
  ing: { bg: '#ff6200', mark: 'i' },
  dkb: { bg: '#1482c8', mark: 'DKB' },
  comdirect: { bg: '#fff04b', mark: 'c', fg: '#00376c' },
  hypovereinsbank: { bg: '#e20015', mark: 'HV' },
  targobank: { bg: '#00549f', mark: 'T' },
  norisbank: { bg: '#d51130', mark: 'n' },
  consorsbank: { bg: '#002e5c', mark: 'C', accent: '#21e6c1' },
  sparda: { bg: '#e3001b', mark: 'S' },
  psd: { bg: '#00589c', mark: 'PSD' },
  apobank: { bg: '#003366', mark: 'a' },
  gls: { bg: '#7ab41d', mark: 'GLS', fg: '#173d0a' },
  triodos: { bg: '#008996', mark: 't' },
  ethikbank: { bg: '#5a8f22', mark: 'e' },
  oldenburgische: { bg: '#0f2d5a', mark: 'OLB' },
  degussa: { bg: '#1c3f94', mark: 'D' },
  santander: { bg: '#ec0000', mark: 'S' },
  bbbank: { bg: '#0066b3', mark: 'BB' },
  '1822direkt': { bg: '#0a2f6b', mark: '1822' },
  bwbank: { bg: '#10304f', mark: 'BW' },
  umweltbank: { bg: '#2b8a6b', mark: 'U' },
  oberbank: { bg: '#cc0000', mark: 'O' },
  btv: { bg: '#e3001b', mark: 'BTV' },
  generic: { bg: '#4c5f57', mark: '€' },
};

// Marks that are too dark to sit on the dark theme directly (navy/black
// wordmarks, measured per file) get an invert+hue-rotate in dark mode.
// Colorful marks (Sparkasse red, comdirect yellow, DKB blue, …) render as-is.
// Deutsche Bank's deep blue square sits at well under 3:1 on the navy-black
// surfaces and all but vanishes, so it is flipped too.
export const DARK_INVERT = new Set([
  'vrbank', 'ing', 'gls', 'apobank', 'norisbank',
  'commerzbank', 'hypovereinsbank', 'degussa', 'targobank', 'deutschebank',
  'bbbank', '1822direkt', 'bwbank', 'umweltbank', 'ethikbank',
  // Through FinTS/Connect (lib/fints-connect.ts).
  'paypal', 'bmwbank', 'finom', 'fnz', 'kontist', 'n26', 'qonto', 'revolut', 'solaris', 'tomorrow',
  'anadi', 'bankwinter', 'spaengler', 'bawag', 'bksbank', 'generali', 'hyponoe', 'burgenland',
  'marchfelder', 'oberbank', 'schelhammer', 'bankaustria', 'volksbankat',
]);

// Logo files drawn for a dark ground: comdirect's yellow wordmark all but
// disappears on white, C24's and Erste Bank's are white. In light mode they are set in one dark colour, the way
// a brand prints its single-colour logo (globals.css) — not on a plate of the
// masthead's navy, which is the app's own identity. On the dark theme they
// show as drawn.
export const ON_DARK = new Set(['comdirect', 'c24', 'erstebank']);

/**
 * Brands whose logo file is a compact mark (public/logos, about as tall as it
 * is wide) that still reads at a booking's avatar size, 32–56px. Every other
 * file is a wordmark, unreadable that small; there the brand's chip stands in
 * (BankChip in components/BankLogo.tsx).
 */
export const COMPACT_LOGO = new Set(['sparkasse', 'deutschebank', 'consorsbank', 'triodos', 'psd']);

/**
 * Brands whose logo file is a wordmark but whose own compact mark sits beside
 * it in public/logos, cut from that same file: drawn where COMPACT_LOGO's
 * files are, in place of a chip. Coloured as the brand draws it, so never
 * flipped in dark mode.
 */
export const MARK_FILE: Record<string, string> = {
  vrbank: 'vrbank-mark.svg',
};

/**
 * What a bank's mark is drawn from at a few pixels (a booking's avatar, an
 * account's corner): its compact file, and whether to flip it in dark mode —
 * or null, for the brand's chip. `logoFile` is the brand's file from
 * public/logos, absent where there is none.
 */
export function compactMark(brand: string, logoFile: string | undefined): { file: string; invert: boolean; onDark: boolean } | null {
  if (!logoFile) return null;
  if (COMPACT_LOGO.has(brand)) return { file: logoFile, invert: DARK_INVERT.has(brand), onDark: ON_DARK.has(brand) };
  const mark = MARK_FILE[brand];
  return mark ? { file: mark, invert: false, onDark: false } : null;
}

/**
 * The app a brand's customers approve in, where one name holds for the whole
 * brand — the login form names it as an example ("z. B. S-pushTAN") before
 * the PIN is typed. Brands whose banks differ, or whose app is not known for
 * certain, are left out on purpose: the form then just says "Banking-App".
 */
/**
 * The Android packages of those apps, for "Freigabe-App öffnen" (the approval
 * wait opens the one that is installed). Each must also be listed in the
 * manifest's <queries>, or Android hides it from the app. A brand whose
 * package is not known for certain is left out: no button is better than a
 * wrong app.
 */
export const APPROVAL_PACKAGES: Record<string, readonly string[]> = {
  sparkasse: ['com.starfinanz.mobile.android.pushtan'],
  vrbank: ['de.fiduciagad.securego.wl', 'de.fiduciagad.securego.vr'],
  gls: ['de.fiduciagad.securego.wl', 'de.fiduciagad.securego.vr'],
  ing: ['de.ingdiba.bankingapp'],
  dkb: ['de.dkb.portalapp'],
  postbank: ['de.postbank.bestsign'],
  commerzbank: ['com.commerzbank.photoTAN'],
  comdirect: ['com.comdirect.phototan'],
  deutschebank: ['com.db.pbc.phototan.db'],
  norisbank: ['com.db.pbc.phototan.nb'],
};

export const APPROVAL_APP: Record<string, string> = {
  sparkasse: 'S-pushTAN',
  vrbank: 'SecureGo plus',
  gls: 'SecureGo plus',
  ing: 'Banking to go',
  dkb: 'DKB-App',
  postbank: 'BestSign',
  commerzbank: 'photoTAN',
  comdirect: 'photoTAN',
  deutschebank: 'photoTAN',
  norisbank: 'photoTAN',
  consorsbank: 'SecurePlus',
};
