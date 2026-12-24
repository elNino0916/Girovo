// FinTS/Connect (Subsembly and BANKSapi, https://fintsconnect.com): a paid
// service that offers accounts without a FinTS access of their own (PayPal,
// Revolut, Austrian banks) behind one FinTS server. The user links the bank
// in the service's dashboard, approves it there every 180 days or so, and
// logs in here with the login details that dashboard shows. Read only.
//
// All of its providers therefore share one BLZ and one login: picking PayPal
// or BAWAG in the bank search picks FinTS/Connect, under that name.
//
// The providers are the service's own table (2026-12-24), without
//   - Commerzbank, DKB and BfW, which Girovo reaches directly, for free
//   - HETA, Hypo Group Alpe Adria and SIGMA Bank, no longer in the register
//     of Austrian banks (Oesterreichische Nationalbank, 2026-12-23)
// Towns are from that register and the Bundesbank's Bankleitzahlendatei; a
// provider in neither, and a group of many banks, has none.
//
// Pure, no imports: the browser asks viaFintsConnect() too.

// i18n-data-start

export const FINTS_CONNECT = {
  blz: '92020000',
  name: 'FinTS/Connect',
  url: 'https://banksapi.io/fints',
  site: 'https://fintsconnect.com/',
} as const;

/** Whether this login goes to FinTS/Connect rather than to a bank. */
export const viaFintsConnect = (blz: string | null | undefined): boolean => blz === FINTS_CONNECT.blz;

export type Country = 'DE' | 'AT';

export type ConnectBrand =
  | 'ing' | 'santander'
  | 'paypal' | 'amex' | 'bmwbank' | 'c24' | 'finom' | 'fnz' | 'kontist' | 'n26' | 'qonto' | 'revolut'
  | 'solaris' | 'tomorrow' | 'vivid'
  | 'aerztebank' | 'anadi' | 'bank99' | 'bankaustria' | 'bankwinter' | 'bawag' | 'bksbank' | 'btv'
  | 'burgenland' | 'dolomitenbank' | 'easybank' | 'erstebank' | 'generali' | 'hyponoe' | 'hypotirol'
  | 'hypovorarlberg' | 'marchfelder' | 'oberbank' | 'raiffeisenat' | 'schelhammer' | 'spaengler'
  | 'volksbankat';

export type ConnectProvider = {
  name: string;
  country: Country;
  town?: string;
  /** Its logo in public/logos. Its very own: Austria's Volksbanken are not the German ones. */
  brand?: ConnectBrand;
  /** Further words it is searched by. */
  also?: string;
};

/** A group with a bank in every region: found by the capitals of the Länder as well. */
const ALL_OVER_AUSTRIA = 'wien graz linz salzburg innsbruck klagenfurt bregenz eisenstadt st. poelten';

export const CONNECT_PROVIDERS: readonly ConnectProvider[] = [
  { name: 'PayPal', brand: 'paypal', country: 'DE' },
  { name: 'American Express', brand: 'amex', country: 'DE', also: 'amex' },
  { name: 'Amazon Visa (Zinia)', country: 'DE' },
  { name: 'BMW Bank', brand: 'bmwbank', country: 'DE', town: 'München' },
  { name: 'C24 Bank', brand: 'c24', country: 'DE', town: 'Frankfurt am Main' },
  { name: 'Finom', brand: 'finom', country: 'DE', town: 'Berlin' },
  { name: 'FNZ Bank', brand: 'fnz', country: 'DE', town: 'München' },
  { name: 'ING Geschäftskonto', country: 'DE', town: 'Frankfurt am Main', brand: 'ing', also: 'business' },
  { name: 'Kontist', brand: 'kontist', country: 'DE' },
  { name: 'N26 Bank', brand: 'n26', country: 'DE', town: 'Berlin' },
  { name: 'Qonto', brand: 'qonto', country: 'DE', town: 'Berlin' },
  { name: 'Revolut', brand: 'revolut', country: 'DE', town: 'Berlin' },
  { name: 'Santander Consumer Bank', country: 'DE', brand: 'santander' },
  { name: 'Solarisbank', brand: 'solaris', country: 'DE', town: 'Berlin' },
  { name: 'Tomorrow', brand: 'tomorrow', country: 'DE' },
  { name: 'Vivid (Banking Circle)', brand: 'vivid', country: 'DE', town: 'München' },
  { name: 'Austrian Anadi Bank', brand: 'anadi', country: 'AT', town: 'Klagenfurt' },
  { name: 'Bank Winter & Co.', brand: 'bankwinter', country: 'AT', town: 'Wien' },
  { name: 'bank99', brand: 'bank99', country: 'AT', town: 'Wien' },
  { name: 'Bankhaus Carl Spängler & Co.', brand: 'spaengler', country: 'AT', town: 'Salzburg' },
  { name: 'BAWAG', brand: 'bawag', country: 'AT', town: 'Wien', also: 'p.s.k. psk' },
  { name: 'BKS Bank', brand: 'bksbank', country: 'AT', town: 'Klagenfurt' },
  { name: 'BTV (Bank für Tirol und Vorarlberg)', brand: 'btv', country: 'AT', town: 'Innsbruck', also: 'vier laender bank' },
  { name: 'DolomitenBank', brand: 'dolomitenbank', country: 'AT', town: 'Lienz', also: 'gmuend' },
  { name: 'easybank', brand: 'easybank', country: 'AT', town: 'Wien', also: 'bawag' },
  { name: 'Erste Bank und Sparkassen', country: 'AT', brand: 'erstebank', also: `george oesterreichische sparkasse ${ALL_OVER_AUSTRIA}` },
  { name: 'Generali Bank', brand: 'generali', country: 'AT', town: 'Wien' },
  { name: 'Hello bank!', country: 'AT', town: 'Wien', also: 'bawag' },
  { name: 'HYPO NOE', brand: 'hyponoe', country: 'AT', town: 'St. Pölten', also: 'niederoesterreich wien' },
  { name: 'Hypo Tirol Bank', brand: 'hypotirol', country: 'AT', town: 'Innsbruck' },
  { name: 'Hypo Vorarlberg Bank', brand: 'hypovorarlberg', country: 'AT', town: 'Bregenz' },
  { name: 'HYPO-BANK BURGENLAND', brand: 'burgenland', country: 'AT', town: 'Eisenstadt' },
  { name: 'Marchfelder Bank', brand: 'marchfelder', country: 'AT', town: 'Gänserndorf' },
  { name: 'Oberbank', brand: 'oberbank', country: 'AT', town: 'Linz' },
  { name: 'Österreichische Ärzte- und Apothekerbank', brand: 'aerztebank', country: 'AT', town: 'Wien' },
  { name: 'Raiffeisenbanken', brand: 'raiffeisenat', country: 'AT', also: ALL_OVER_AUSTRIA },
  { name: 'Schelhammer Capital Bank', brand: 'schelhammer', country: 'AT', town: 'Wien' },
  { name: 'Schoellerbank', country: 'AT', town: 'Wien' },
  { name: 'UniCredit Bank Austria', brand: 'bankaustria', country: 'AT', town: 'Wien' },
  { name: 'Volksbanken', brand: 'volksbankat', country: 'AT', also: ALL_OVER_AUSTRIA },
  { name: 'VR-Bank Braunau', country: 'AT' },
];

/** What a country is searched by. */
export const COUNTRY_WORDS: Record<Country, string> = {
  DE: 'deutschland germany',
  AT: 'oesterreich austria',
};

// i18n-data-end
