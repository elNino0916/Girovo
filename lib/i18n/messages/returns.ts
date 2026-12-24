// Lastschriften, die noch zurückgehen können: the list on the Aufträge page and
// the dialog that returns one (components/DirectDebits.tsx), the booking's own
// way to it (components/transactions/TxDetail.tsx), and the answers of
// /api/direct-debits and /api/direct-debits/return.

import type { ReactNode } from 'react';

export const de = {
  title: 'Lastschriften',
  /** Under the title, before the list was read. */
  hint: 'Abbuchungen, die du noch zurückgeben kannst.',
  load: 'Lastschriften laden',
  reload: 'Aktualisieren',
  loading: 'Lastschriften werden geladen …',
  none: 'Deine Bank nennt keine Lastschriften, die noch zurückgehen können.',
  /** The day it was, or will be, collected; formatted. */
  on: (date: string) => `vom ${date}`,
  ahead: (date: string) => `wird am ${date} abgebucht`,
  incomplete: 'Unvollständig: Deine Bank hat nicht alle Lastschriften gesendet.',
  unreadable: (n: number) => (n === 1
    ? 'Eine Lastschrift fehlt, weil Girovo sie nicht lesen konnte.'
    : `${n} Lastschriften fehlen, weil Girovo sie nicht lesen konnte.`),
  failed: (reason: string) => `Die Lastschriften konnten nicht geladen werden: ${reason}`,
  more: (n: number) => `${n} weitere anzeigen`,
  unnamed: 'Unbekannter Empfänger',
  giveBack: 'Zurückgeben …',
  giveBackLabel: (name: string) => `Lastschrift von ${name} zurückgeben …`,
  returned: 'Zurückgegeben',
  returnedOn: (date: string) => `Zurückgegeben am ${date}`,
  /** The list is there, returning is not. */
  listOnly: 'Zurückgeben bietet deine Bank hier nicht an. Nutze ihr Online-Banking.',

  /** On a booking. */
  booking: {
    action: 'Lastschrift zurückgeben …',
    /** The bank's list has no entry the app can tie to this booking. */
    notListed: 'Deine Bank führt diese Lastschrift nicht als rückgabefähig. Frag im Zweifel direkt bei ihr nach.',
    /** An entry might be it, or part of the list is missing. */
    unclearMatch: 'Girovo kann diese Lastschrift nicht sicher zuordnen. Such sie in der Liste.',
    showList: 'Lastschriften ansehen',
  },

  dialog: {
    title: 'Lastschrift zurückgeben?',
    body: 'Deine Bank holt das Geld zurück auf dein Konto.',
    from: (name: string) => `von ${name}`,
    mandate: (id: string) => `Mandat ${id}`,
    reason: 'Grund',
    reasons: {
      MD06: { label: 'Ich widerspreche der Abbuchung', hint: 'Bis acht Wochen nach der Abbuchung.' },
      MD01: { label: 'Ich habe das nie erlaubt', hint: 'Bis 13 Monate nach der Abbuchung.' },
    },
    fee: (money: ReactNode): ReactNode[] => ['Deine Bank berechnet dafür ', money, '.'],
    /** What a return does not settle. */
    warning: 'Eine offene Rechnung bleibt offen. Der Empfänger kann dir Gebühren berechnen.',
    approval: 'Danach bittet dich deine Bank um die Freigabe.',
    keep: 'Abbrechen',
    confirm: 'Lastschrift zurückgeben',
  },
  doneToast: (name: string) => `Lastschrift von ${name} zurückgegeben.`,
  refused: 'Deine Bank hat die Rückgabe abgelehnt:',
  refusedPlain: 'Deine Bank hat die Rückgabe abgelehnt.',
  unclear: 'Ob deine Bank die Lastschrift zurückgegeben hat, ist unklar. Gib sie nicht noch einmal zurück, bevor du die Liste aktualisiert hast.',

  route: {
    unsupported: 'Deine Bank zeigt die Lastschriften dieses Kontos hier nicht.',
    listFailed: 'Deine Bank hat die Liste nicht geliefert.',
    unknownDebit: 'Girovo kennt diese Lastschrift nicht mehr. Bitte aktualisiere die Liste.',
    cannotReturn: 'Diese Lastschrift kannst du hier nicht zurückgeben.',
  },
};

export const en: typeof de = {
  title: 'Direct debits',
  hint: 'Debits you can still return.',
  load: 'Load direct debits',
  reload: 'Refresh',
  loading: 'Loading direct debits…',
  none: 'Your bank lists no direct debits that can still be returned.',
  on: (date) => `from ${date}`,
  ahead: (date) => `will be collected on ${date}`,
  incomplete: 'Incomplete: your bank did not send all direct debits.',
  unreadable: (n) => (n === 1
    ? 'One direct debit is missing because Girovo could not read it.'
    : `${n} direct debits are missing because Girovo could not read them.`),
  failed: (reason) => `Could not load the direct debits: ${reason}`,
  more: (n) => `Show ${n} more`,
  unnamed: 'Unknown recipient',
  giveBack: 'Return…',
  giveBackLabel: (name) => `Return direct debit from ${name}…`,
  returned: 'Returned',
  returnedOn: (date) => `Returned on ${date}`,
  listOnly: 'Your bank does not offer returns here. Use its online banking.',

  booking: {
    action: 'Return direct debit…',
    notListed: 'Your bank does not list this direct debit as returnable. If in doubt, ask your bank.',
    unclearMatch: 'Girovo cannot tell for sure which direct debit this is. Look for it in the list.',
    showList: 'View direct debits',
  },

  dialog: {
    title: 'Return direct debit?',
    body: 'Your bank brings the money back to your account.',
    from: (name) => `from ${name}`,
    mandate: (id) => `Mandate ${id}`,
    reason: 'Reason',
    reasons: {
      MD06: { label: 'I object to this debit', hint: 'Up to eight weeks after the debit.' },
      MD01: { label: 'I never allowed this', hint: 'Up to 13 months after the debit.' },
    },
    fee: (money) => ['Your bank charges ', money, ' for this.'],
    warning: 'An open bill stays open. The recipient may charge you fees.',
    approval: 'Your bank will then ask for your approval.',
    keep: 'Cancel',
    confirm: 'Return direct debit',
  },
  doneToast: (name) => `Direct debit from ${name} returned.`,
  refused: 'Your bank declined the return:',
  refusedPlain: 'Your bank declined the return.',
  unclear: 'It is unclear whether your bank returned the direct debit. Do not return it again until you have refreshed the list.',

  route: {
    unsupported: 'Your bank does not show this account’s direct debits here.',
    listFailed: 'Your bank did not deliver the list.',
    unknownDebit: 'Girovo no longer knows this direct debit. Please refresh the list.',
    cannotReturn: 'You cannot return this direct debit here.',
  },
};
