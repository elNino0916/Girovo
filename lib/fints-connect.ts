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

export type ConnectProvider = {
  name: string;
  country: Country;
  town?: string;
  /** Only where lib/brands.ts holds this very brand's mark: Austria's Volksbanken are not the German ones. */
  brand?: 'ing' | 'santander' | 'sparkasse';
  /** Further words it is searched by. */
  also?: string;
};

/** A group with a bank in every region: found by the capitals of the Länder as well. */
const ALL_OVER_AUSTRIA = 'wien graz linz salzburg innsbruck klagenfurt bregenz eisenstadt st. poelten';

export const CONNECT_PROVIDERS: readonly ConnectProvider[] = [
  { name: 'PayPal', country: 'DE' },
  { name: 'American Express', country: 'DE', also: 'amex' },
  { name: 'Amazon Visa (Zinia)', country: 'DE' },
  { name: 'BMW Bank', country: 'DE', town: 'München' },
  { name: 'C24 Bank', country: 'DE', town: 'Frankfurt am Main' },
  { name: 'Finom', country: 'DE', town: 'Berlin' },
  { name: 'FNZ Bank', country: 'DE', town: 'München' },
  { name: 'ING Geschäftskonto', country: 'DE', town: 'Frankfurt am Main', brand: 'ing', also: 'business' },
  { name: 'Kontist', country: 'DE' },
  { name: 'N26 Bank', country: 'DE', town: 'Berlin' },
  { name: 'Qonto', country: 'DE', town: 'Berlin' },
  { name: 'Revolut', country: 'DE', town: 'Berlin' },
  { name: 'Santander Consumer Bank', country: 'DE', brand: 'santander' },
  { name: 'Solarisbank', country: 'DE', town: 'Berlin' },
  { name: 'Tomorrow', country: 'DE' },
  { name: 'Vivid (Banking Circle)', country: 'DE', town: 'München' },
  { name: 'Austrian Anadi Bank', country: 'AT', town: 'Klagenfurt' },
  { name: 'Bank Winter & Co.', country: 'AT', town: 'Wien' },
  { name: 'bank99', country: 'AT', town: 'Wien' },
  { name: 'Bankhaus Carl Spängler & Co.', country: 'AT', town: 'Salzburg' },
  { name: 'BAWAG', country: 'AT', town: 'Wien', also: 'p.s.k. psk' },
  { name: 'BKS Bank', country: 'AT', town: 'Klagenfurt' },
  { name: 'BTV (Bank für Tirol und Vorarlberg)', country: 'AT', town: 'Innsbruck', also: 'vier laender bank' },
  { name: 'DolomitenBank', country: 'AT', town: 'Lienz', also: 'gmuend' },
  { name: 'easybank', country: 'AT', town: 'Wien', also: 'bawag' },
  { name: 'Erste Bank und Sparkassen', country: 'AT', brand: 'sparkasse', also: `george oesterreichische sparkasse ${ALL_OVER_AUSTRIA}` },
  { name: 'Generali Bank', country: 'AT', town: 'Wien' },
  { name: 'Hello bank!', country: 'AT', town: 'Wien', also: 'bawag' },
  { name: 'HYPO NOE', country: 'AT', town: 'St. Pölten', also: 'niederoesterreich wien' },
  { name: 'Hypo Tirol Bank', country: 'AT', town: 'Innsbruck' },
  { name: 'Hypo Vorarlberg Bank', country: 'AT', town: 'Bregenz' },
  { name: 'HYPO-BANK BURGENLAND', country: 'AT', town: 'Eisenstadt' },
  { name: 'Marchfelder Bank', country: 'AT', town: 'Gänserndorf' },
  { name: 'Oberbank', country: 'AT', town: 'Linz' },
  { name: 'Österreichische Ärzte- und Apothekerbank', country: 'AT', town: 'Wien' },
  { name: 'Raiffeisenbanken', country: 'AT', also: ALL_OVER_AUSTRIA },
  { name: 'Schelhammer Capital Bank', country: 'AT', town: 'Wien' },
  { name: 'Schoellerbank', country: 'AT', town: 'Wien' },
  { name: 'UniCredit Bank Austria', country: 'AT', town: 'Wien' },
  { name: 'Volksbanken', country: 'AT', also: ALL_OVER_AUSTRIA },
  { name: 'VR-Bank Braunau', country: 'AT' },
];

/** What a country is searched by. */
export const COUNTRY_WORDS: Record<Country, string> = {
  DE: 'deutschland germany',
  AT: 'oesterreich austria',
};

// i18n-data-end
