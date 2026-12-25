// The Postfach at the bank, in the Mitteilungen (components/Mailbox.tsx), and
// the answers of /api/mailbox and /api/mailbox/read.

export const de = {
  title: 'Postfach bei der Bank',
  hint: 'Nachrichten und Dokumente deiner Bank.',
  load: 'Postfach laden',
  reload: 'Postfach neu laden',
  loading: 'Postfach wird geladen …',
  /** The bank answered without a message. Never "empty": its online banking may hold more. */
  none: 'Deine Bank hat keine Nachrichten gesendet.',
  bankSays: (text: string) => `Deine Bank schreibt: ${text}`,
  noneHint: 'Im Online-Banking kann trotzdem etwas liegen.',
  /** Where the bank hands out Kontoauszüge: the menu entry of messages/docs.ts, in the export menu of the Umsätze. */
  statementsHint: 'Kontoauszüge lädst du bei den Umsätzen: Export, dann „Auszüge deiner Bank“.',
  unread: '(ungelesen)',
  noSubject: 'Ohne Betreff',
  incomplete: 'Unvollständig: Deine Bank hat nicht alle Nachrichten gesendet.',
  unreadable: (n: number) => (n === 1
    ? 'Eine Nachricht fehlt, weil Girovo sie nicht lesen konnte.'
    : `${n} Nachrichten fehlen, weil Girovo sie nicht lesen konnte.`),
  keptUntil: (date: string) => `Abrufbar bis ${date}`,
  /** The bank waits for the customer to confirm the message; the app does not do that. */
  receipt: 'Deine Bank wartet auf eine Bestätigung. Das geht nur in ihrem Online-Banking.',
  receiptUntil: (date: string) => `Deine Bank wartet bis ${date} auf eine Bestätigung. Das geht nur in ihrem Online-Banking.`,
  open: 'Öffnen',
  /** Under the list, while one is unread. */
  openNote: 'Öffnest du eine Nachricht, gilt sie bei deiner Bank als abgerufen.',
  opening: 'Nachricht wird geladen …',
  empty: 'Diese Nachricht hat keinen Inhalt.',
  save: 'Speichern',
  saveLabel: (name: string) => `${name} speichern`,
  saved: 'Gespeichert',
  saveFailed: 'Die Datei konnte nicht gespeichert werden.',
  /** The file's name when the bank gives none. */
  fileName: 'Nachricht',
  /** `ext`: "PDF". */
  file: (ext: string) => `Dokument (${ext})`,
  failed: (reason: string) => `Das Postfach konnte nicht geladen werden: ${reason}`,

  route: {
    unsupported: 'Deine Bank öffnet ihr Postfach hier nicht.',
    listFailed: 'Deine Bank hat das Postfach nicht geliefert.',
    unknownMail: 'Girovo kennt diese Nachricht nicht mehr. Bitte lade das Postfach neu.',
    readFailed: 'Deine Bank hat die Nachricht nicht geliefert.',
  },
};

export const en: typeof de = {
  title: 'The bank’s mailbox',
  hint: 'Messages and documents from your bank.',
  load: 'Load mailbox',
  reload: 'Load mailbox again',
  loading: 'Loading mailbox…',
  none: 'Your bank sent no messages.',
  bankSays: (text) => `Your bank says: ${text}`,
  noneHint: 'There may still be some in its online banking.',
  statementsHint: 'You can load statements in Transactions: Export, then “Your bank’s statements”.',
  unread: '(unread)',
  noSubject: 'No subject',
  incomplete: 'Incomplete: your bank did not send all messages.',
  unreadable: (n) => (n === 1
    ? 'One message is missing because Girovo could not read it.'
    : `${n} messages are missing because Girovo could not read them.`),
  keptUntil: (date) => `Available until ${date}`,
  receipt: 'Your bank is waiting for a confirmation. You can only give it in its online banking.',
  receiptUntil: (date) => `Your bank is waiting for a confirmation until ${date}. You can only give it in its online banking.`,
  open: 'Open',
  openNote: 'Once you open a message, your bank counts it as collected.',
  opening: 'Loading message…',
  empty: 'This message has no content.',
  save: 'Save',
  saveLabel: (name) => `Save ${name}`,
  saved: 'Saved',
  saveFailed: 'The file could not be saved.',
  fileName: 'Message',
  file: (ext) => `Document (${ext})`,
  failed: (reason) => `Could not load the mailbox: ${reason}`,

  route: {
    unsupported: 'Your bank does not open its mailbox here.',
    listFailed: 'Your bank did not deliver the mailbox.',
    unknownMail: 'Girovo no longer knows this message. Please load the mailbox again.',
    readFailed: 'Your bank did not deliver the message.',
  },
};
