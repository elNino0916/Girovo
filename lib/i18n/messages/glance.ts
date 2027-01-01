// The iPhone app's "Siri & Apple Watch" (components/settings/Glance.tsx): the
// Gesamtsaldo and the next expected bookings for Siri and the watch.

export const de = {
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
  /** Over the bookings on the watch. */
  next: 'Als Nächstes',
  /** An amount that varies. */
  about: (amount: string) => `etwa ${amount}`,
};

export const en: typeof de = {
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
};
