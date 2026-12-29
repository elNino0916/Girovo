// The iPhone app's "Siri & Apple Watch" (components/settings/Glance.tsx): the
// Gesamtsaldo and the next expected bookings for Siri, the watch and CarPlay,
// and the PIN CarPlay asks for.

export const de = {
  /** The page's name with the CarPlay app in the build; without it settings.pages.glance. */
  titleCar: 'Siri, Watch & CarPlay',
  /** Under the page's name in the list, while it is on. */
  summaryOn: 'Gesamtsaldo und nächste Buchungen',
  summaryOff: 'Aus',
  label: 'Kontostand freigeben',
  hint: 'Girovo legt dann den Gesamtsaldo und die nächsten erwarteten Buchungen auf dem iPhone und der Watch ab. Siri sagt sie nur, wenn das iPhone entsperrt ist.',
  failed: 'Das hat nicht geklappt. Versuch es noch einmal.',
  /** Under the switch when "Letzte Salden behalten" is off. */
  needsBalances: (setting: string) => `„${setting}“ ist aus. Darum legt Girovo hier nichts ab.`,
  /** Under the switch in the demo. */
  demo: 'Die ausgedachten Konten der Demo gehen nicht an Siri.',
  say: {
    title: 'Das kannst du Siri sagen',
    balance: '„Kontostand in Girovo“',
    next: '„Nächste Buchungen in Girovo“',
    transfer: '„Überweisen mit Girovo“',
    scan: '„GiroCode scannen mit Girovo“',
    request: '„Geld anfordern mit Girovo“',
  },
  /** Over the bookings on the watch and in the car. */
  next: 'Als Nächstes',
  /** An amount that varies. */
  about: (amount: string) => `etwa ${amount}`,
  pin: {
    title: 'PIN für CarPlay',
    set: 'Festgelegt',
    none: 'Noch keine PIN',
    note: 'Ohne PIN zeigt CarPlay keine Beträge.',
    intro: 'Girovo fragt danach, wenn du es im Auto öffnest. Nimm nicht die PIN deiner Karte.',
    field: 'PIN',
    fieldNew: 'Neue PIN',
    fieldHint: 'Vier Ziffern von 1 bis 8. Im Auto gibt es nur acht Tasten.',
    again: 'PIN wiederholen',
    digits: 'Die PIN braucht genau vier Ziffern von 1 bis 8.',
    mismatch: 'Die beiden PINs sind nicht gleich.',
    remove: 'Entfernen',
    saved: 'PIN für CarPlay festgelegt.',
    removed: 'PIN für CarPlay entfernt.',
  },
};

export const en: typeof de = {
  titleCar: 'Siri, Watch & CarPlay',
  summaryOn: 'Total balance and next bookings',
  summaryOff: 'Off',
  label: 'Share your balance',
  hint: 'Girovo then keeps your total balance and the next expected bookings on the iPhone and the watch. Siri only says them while the iPhone is unlocked.',
  failed: 'That didn’t work. Try again.',
  needsBalances: (setting) => `“${setting}” is off, so Girovo keeps nothing here.`,
  demo: 'The demo’s made-up accounts don’t go to Siri.',
  say: {
    title: 'What you can say to Siri',
    balance: '“Balance in Girovo”',
    next: '“Upcoming payments in Girovo”',
    transfer: '“Transfer with Girovo”',
    scan: '“Scan GiroCode with Girovo”',
    request: '“Request money with Girovo”',
  },
  next: 'Up next',
  about: (amount) => `about ${amount}`,
  pin: {
    title: 'PIN for CarPlay',
    set: 'Set',
    none: 'No PIN yet',
    note: 'Without a PIN, CarPlay shows no amounts.',
    intro: 'Girovo asks for it when you open it in the car. Don’t use your card’s PIN.',
    field: 'PIN',
    fieldNew: 'New PIN',
    fieldHint: 'Four digits from 1 to 8. The car only has eight buttons.',
    again: 'Repeat PIN',
    digits: 'The PIN needs exactly four digits from 1 to 8.',
    mismatch: 'The two PINs aren’t the same.',
    remove: 'Remove',
    saved: 'PIN for CarPlay set.',
    removed: 'PIN for CarPlay removed.',
  },
};
