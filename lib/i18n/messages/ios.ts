// The iPhone app's words, where they differ from the Android app's.
//
// It is the same page (lib/platform.ts), so nearly every text is the phone's
// own. What names a part of Android has its iPhone counterpart here, laid
// over the texts by key (index.ts): the fingerprint is Face ID or Touch ID,
// Gemini Nano is Apple Intelligence, Google Play is the App Store. And the
// device is an iPhone, not "ein Telefon": iphoneWords() does that in one pass,
// as phone.ts does for the Rechner.
//
// messages/ios.test.ts builds every text this way and fails on one that still
// says Android, so a new text of the Android app's asks for its line here.

import type { Locale } from '../locale.ts';
import type { deTexts } from './index.ts';

type Texts = typeof deTexts;
/** Any part of the texts: groups may be partial, a text or a text function is whole. */
type Part<T> = T extends (...args: never[]) => unknown ? T : T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: Part<T[K]> } : T;

/**
 * Face ID or Touch ID, as this iPhone has it: the app says so before the page
 * loads (ios/App/Girovo/GirovoViewController.swift). Face ID where nobody
 * said: in the exported page, in the server's worker, in the tests.
 */
export const BIOMETRY: string = (globalThis as { __girovoBiometry?: unknown }).__girovoBiometry === 'Touch ID' ? 'Touch ID' : 'Face ID';
const B = BIOMETRY;

const de: Part<Texts> = {
  android: {
    biometric: {
      label: `Mit ${B} anmelden`,
      hint: `Deine PINs bleiben geschützt auf dem iPhone. Nur ${B} öffnet sie.`,
      unavailable: {
        'none-enrolled': `Richte ${B} zuerst in den iPhone-Einstellungen ein und erlaube es dort für Girovo.`,
        'no-hardware': 'Dieses iPhone hat weder Face ID noch Touch ID.',
        'security-update': `${B} braucht ein Update von iOS.`,
        unavailable: `${B} ist gerade nicht verfügbar. Entsperre das iPhone einmal mit deinem Code.`,
      },
      enrollTitle: `${B} für Girovo`,
      unlockSubtitle: (bank: string) => `${bank} · mit ${B}`,
      loginButton: `Mit ${B} anmelden`,
      nowOn: `Die Anmeldung mit ${B} ist eingeschaltet.`,
      nowOff: `Die Anmeldung mit ${B} ist ausgeschaltet.`,
      enrollFailed: `Die Anmeldung mit ${B} ließ sich nicht einschalten.`,
      invalidated: `${B} wurde auf diesem iPhone geändert. Melde dich mit deiner PIN an und schalte ${B} wieder ein.`,
      sealTitle: `PIN mit ${B} sichern`,
      sealSubtitle: (bank: string) => `Dann meldet dich ${B} auch bei ${bank} an.`,
      sealed: (bank: string) => `Die PIN für ${bank} ist jetzt mit ${B} gesichert.`,
    },
    categories: {
      title: 'Kategorien mit Apple Intelligence',
      downloading: 'iOS lädt Apple Intelligence',
      downloadable: 'iOS lädt Apple Intelligence bald, oft erst im WLAN.',
      notStartedHint: 'Das kann dauern. Oft hilft es, das iPhone im WLAN zu laden.',
      unsupported: 'Nicht verfügbar',
      aicoreSaid: 'Antwort von iOS',
      unsupportedHint: 'Dieses iPhone hat kein Apple Intelligence. Hier ordnen nur die Regeln zu.',
      update: 'Dafür braucht es iOS 26 oder neuer.',
      aicore: 'Apple Intelligence ist aus. Schalte es in den iPhone-Einstellungen unter „Apple Intelligence & Siri“ ein.',
      waiting: 'Wartet auf Apple Intelligence',
    },
    integrity: {
      trusted: 'Girovo hat keine Anzeichen für einen Jailbreak gefunden. Beweisen kann ein iPhone das einer App nicht.',
      custom: 'Auf diesem iPhone läuft ein eigenes System.',
      modified: 'Auf diesem iPhone gibt es Anzeichen für einen Jailbreak. Andere Apps könnten dann mitlesen, was du eintippst, auch deine PIN.',
      unknown: 'Girovo konnte dieses iPhone nicht prüfen.',
      inconclusive: 'Auf diesem iPhone gibt es Anzeichen für einen Jailbreak, die Girovo nicht prüfen kann.',
      inconclusiveManager: 'Gefunden: eine App zum Verwalten eines Jailbreaks.',
      foreign: 'Diese App stammt nicht von Girovo. Lade Girovo nur aus dem App Store.',
      short: {
        trusted: 'Kein Jailbreak gefunden',
        custom: 'Eigenes System',
        modified: 'Anzeichen für einen Jailbreak',
        inconclusive: 'Vielleicht mit Jailbreak',
        unknown: 'Nicht geprüft',
      },
      keepsNothingLogin: 'Dieses iPhone ist nicht als sicher erkannt. Deine Bank fragt jedes Mal nach einer Freigabe, und alles gilt nur bis zum Abmelden.',
      notKept: 'Girovo speichert hier nichts, weil dieses iPhone nicht als sicher erkannt ist (Einstellungen → Gerätesicherheit).',
      modifiedTitle: 'Dieses iPhone hat vielleicht einen Jailbreak',
      modifiedLogin: 'Mit einem Jailbreak könnten andere Apps deine PIN mitlesen. Melde dich nur an, wenn du diesem iPhone vertraust.',
      foreignLogin: 'Sie könnte deine PIN weitergeben. Gib sie hier nicht ein und lade Girovo aus dem App Store.',
      saveAnyway: {
        title: 'Daten auf einem unsicheren iPhone speichern?',
        leadModified: 'Auf diesem iPhone gibt es Anzeichen für einen Jailbreak. Damit können andere Apps alles lesen, was Girovo hier ablegt.',
        leadUnknown: 'Girovo konnte dieses iPhone nicht prüfen. Hat es einen Jailbreak, können andere Apps alles lesen, was Girovo hier ablegt.',
        leadInconclusive: 'Auf diesem iPhone gibt es Anzeichen für einen Jailbreak. Damit können andere Apps alles lesen, was Girovo hier ablegt.',
        risks: [
          'Kontostände, Umsätze, IBANs, Notizen und Dokumente können dann andere Apps lesen.',
          'Ein gemerktes Gerät erspart die Freigabe beim Anmelden, dir und jedem, der dein iPhone samt PIN in die Hände bekommt.',
          `Mit der Anmeldung per ${B} liegt auch deine PIN verschlüsselt auf dem iPhone. Eine fremde App kann sie beim Tippen mitlesen.`,
        ],
        still: 'Erlaube das nur, wenn du weißt, was auf diesem iPhone läuft, und dem vertraust.',
      },
    },
    updates: {
      install: 'Installieren',
      installs: 'iOS installiert die neue Version. Girovo startet danach neu.',
      permission: 'Updates kommen über den App Store.',
      needsAndroid: (version: string) => `Diese Version braucht iOS ${version} oder neuer. Hier bleibt Girovo bei der aktuellen Version.`,
      play: 'Updates kommen über den App Store.',
      playAvailable: 'Im App Store gibt es eine neue Version von Girovo.',
      playUpdate: 'Im App Store aktualisieren',
    },
  },
  ask: {
    reading: 'Apple Intelligence liest die Frage …',
    failed: 'Apple Intelligence hat gerade nicht geantwortet. Versuch es gleich noch einmal.',
    notUnderstood: 'Das hat Apple Intelligence nicht verstanden. Frag etwa „Tanken im August“.',
    unsupported: {
      tag: 'Nicht verfügbar',
      tooOld: () => 'Girovo AI kann das Modell auf diesem iPhone noch nicht nutzen.',
      unnamed: () => 'Girovo AI kann das Modell auf diesem iPhone noch nicht nutzen.',
      loading: 'iOS lädt Apple Intelligence noch. Danach kannst du hier fragen.',
      systemUpdate: 'Dafür braucht es iOS 26 oder neuer.',
      aicore: 'Apple Intelligence ist aus. Du schaltest es in den iPhone-Einstellungen unter „Apple Intelligence & Siri“ ein.',
      none: 'Dieses iPhone hat kein Apple Intelligence.',
      hint: 'Apple Intelligence gibt es ab dem iPhone 15 Pro.',
      update: 'Einstellungen öffnen',
    },
  },
  background: {
    hint: 'Girovo sieht regelmäßig nach und meldet, was neu ist. Wann, bestimmt iOS.',
    askText:
      'Girovo meldet sich dafür mehrmals am Tag selbst bei deinen Banken an, wenn iOS es zulässt. Deine PIN liegt dazu geschützt auf diesem Gerät, ohne Finger oder Gesicht davor. Lehnt eine Bank sie ab, wird sie sofort gelöscht.',
    noPermission: 'Mitteilungen sind für Girovo aus. Erlaube sie in den iPhone-Einstellungen und schalte es dann ein.',
  },
  plus: {
    terms: 'Jederzeit im App Store kündbar.',
    failed: 'Der App Store hat den Kauf nicht geöffnet.',
    unavailable: 'Käufe über den App Store gehen auf diesem iPhone gerade nicht.',
    askTeaser: 'Stell Fragen zu deinen Umsätzen. Apple Intelligence beantwortet sie auf dem iPhone.',
  },
  profile: {
    unlock: { fingerprint: `Mit ${B} entsperren`, fingerprintFailed: `${B} hat nicht geklappt. Gib dein Passwort ein.` },
    create: { fingerprint: `Auch mit ${B} entsperren`, fingerprintLater: `Profil angelegt. ${B} kannst du in den Einstellungen einschalten.` },
    settings: {
      fingerprint: `Mit ${B} entsperren`,
      fingerprintHint: `${B} statt des Passworts.`,
      fingerprintOn: `${B} entsperrt jetzt dein Profil.`,
      fingerprintOff: `${B} ist aus.`,
      fingerprintFailed: `${B} ließ sich nicht einrichten.`,
    },
    prompt: { enrollTitle: `${B} einrichten` },
  },
  settings: {
    summary: { fingerprint: B },
    ask: {
      needsModel: () => 'Geht, sobald Apple Intelligence bereit ist.',
      nano: 'Apple Intelligence',
      nanoDownloading: 'iOS lädt es gerade',
    },
  },
  shell: {
    newInSeven: { profile: { phone: `Ein Passwort oder ${B} öffnet Girovo und meldet dich bei allen Banken an.` } },
  },
} as Part<Texts>;

const en: Part<Texts> = {
  android: {
    biometric: {
      label: `Log in with ${B}`,
      hint: `Your PINs stay protected on the iPhone. Only ${B} opens them.`,
      unavailable: {
        'none-enrolled': `Set up ${B} in the iPhone’s settings first and allow it for Girovo there.`,
        'no-hardware': 'This iPhone has neither Face ID nor Touch ID.',
        'security-update': `${B} needs an update of iOS.`,
        unavailable: `${B} isn’t available right now. Unlock the iPhone with your passcode once.`,
      },
      enrollTitle: `${B} for Girovo`,
      unlockSubtitle: (bank: string) => `${bank} · with ${B}`,
      loginButton: `Log in with ${B}`,
      nowOn: `Login with ${B} is on.`,
      nowOff: `Login with ${B} is off.`,
      enrollFailed: `Login with ${B} couldn’t be turned on.`,
      invalidated: `${B} was changed on this iPhone. Log in with your PIN and turn ${B} back on.`,
      sealTitle: `Secure PIN with ${B}`,
      sealSubtitle: (bank: string) => `${B} will then log you in to ${bank} too.`,
      sealed: (bank: string) => `Your PIN for ${bank} is now secured with ${B}.`,
    },
    categories: {
      title: 'Categories with Apple Intelligence',
      downloading: 'iOS is downloading Apple Intelligence',
      downloadable: 'iOS downloads Apple Intelligence soon, often only on Wi-Fi.',
      notStartedHint: 'This can take a while. It often helps to charge the iPhone on Wi-Fi.',
      unsupported: 'Not available',
      aicoreSaid: 'iOS reported',
      unsupportedHint: 'This iPhone doesn’t have Apple Intelligence. Only the rules sort here.',
      update: 'This needs iOS 26 or later.',
      aicore: 'Apple Intelligence is off. Turn it on in the iPhone’s settings under “Apple Intelligence & Siri”.',
      waiting: 'Waiting for Apple Intelligence',
    },
    integrity: {
      trusted: 'Girovo found no signs of a jailbreak. An iPhone can’t prove that to an app.',
      custom: 'This iPhone runs its own system.',
      modified: 'There are signs of a jailbreak on this iPhone. Other apps could then read what you type, including your PIN.',
      unknown: 'Girovo couldn’t check this iPhone.',
      inconclusive: 'There are signs of a jailbreak on this iPhone that Girovo can’t check.',
      inconclusiveManager: 'Found: an app that manages a jailbreak.',
      foreign: 'This app doesn’t come from Girovo. Only get Girovo from the App Store.',
      short: {
        trusted: 'No jailbreak found',
        custom: 'Own system',
        modified: 'Signs of a jailbreak',
        inconclusive: 'Maybe jailbroken',
        unknown: 'Not checked',
      },
      keepsNothingLogin: 'This iPhone isn’t recognised as safe. Your bank asks for an approval every time, and everything lasts only until you log out.',
      notKept: 'Girovo keeps nothing here, because this iPhone isn’t recognised as safe (Settings → Device security).',
      modifiedTitle: 'This iPhone may be jailbroken',
      modifiedLogin: 'With a jailbreak, other apps could read your PIN. Only log in if you trust this iPhone.',
      foreignLogin: 'It could pass your PIN on. Don’t enter it here, and get Girovo from the App Store.',
      saveAnyway: {
        title: 'Keep data on an unsafe iPhone?',
        leadModified: 'There are signs of a jailbreak on this iPhone. With one, other apps can read everything Girovo keeps here.',
        leadUnknown: 'Girovo couldn’t check this iPhone. If it is jailbroken, other apps can read everything Girovo keeps here.',
        leadInconclusive: 'There are signs of a jailbreak on this iPhone. With one, other apps can read everything Girovo keeps here.',
        risks: [
          'Other apps can then read balances, transactions, IBANs, notes and documents.',
          'A remembered device skips the approval at login, for you and for anyone who gets hold of your iPhone and your PIN.',
          `With ${B} login, your PIN is kept encrypted on the iPhone too. Another app can read it as you type it.`,
        ],
        still: 'Only allow this if you know what runs on this iPhone and trust it.',
      },
    },
    updates: {
      install: 'Install',
      installs: 'iOS installs the new version. Girovo restarts afterwards.',
      permission: 'Updates come through the App Store.',
      needsAndroid: (version: string) => `This version needs iOS ${version} or later. Girovo stays at the current version here.`,
      play: 'Updates come through the App Store.',
      playAvailable: 'A new version of Girovo is on the App Store.',
      playUpdate: 'Update in the App Store',
    },
  },
  ask: {
    reading: 'Apple Intelligence is reading the question …',
    failed: 'Apple Intelligence didn’t answer just now. Try again in a moment.',
    notUnderstood: 'Apple Intelligence didn’t understand that. Try something like “fuel in August”.',
    unsupported: {
      tag: 'Not available',
      tooOld: () => 'Girovo AI can’t use the model on this iPhone yet.',
      unnamed: () => 'Girovo AI can’t use the model on this iPhone yet.',
      loading: 'iOS is still downloading Apple Intelligence. Then you can ask here.',
      systemUpdate: 'This needs iOS 26 or later.',
      aicore: 'Apple Intelligence is off. Turn it on in the iPhone’s settings under “Apple Intelligence & Siri”.',
      none: 'This iPhone doesn’t have Apple Intelligence.',
      hint: 'Apple Intelligence needs an iPhone 15 Pro or later.',
      update: 'Open Settings',
    },
  },
  background: {
    hint: 'Girovo looks regularly and tells you what’s new. iOS decides when.',
    askText:
      'For this, Girovo logs in to your banks by itself several times a day, whenever iOS allows it. Your PIN is kept protected on this device, with no finger or face check. If a bank refuses it, it is deleted at once.',
    noPermission: 'Notifications are off for Girovo. Allow them in the iPhone’s settings, then turn this on.',
  },
  plus: {
    terms: 'Cancel anytime in the App Store.',
    failed: 'The App Store didn’t open the purchase.',
    unavailable: 'Purchases through the App Store don’t work on this iPhone right now.',
    askTeaser: 'Ask about your transactions. Apple Intelligence answers on the iPhone.',
  },
  profile: {
    unlock: { fingerprint: `Unlock with ${B}`, fingerprintFailed: `${B} didn’t work. Enter your password.` },
    create: { fingerprint: `Also unlock with ${B}`, fingerprintLater: `Profile created. You can turn on ${B} in Settings.` },
    settings: {
      fingerprint: `Unlock with ${B}`,
      fingerprintHint: `${B} instead of the password.`,
      fingerprintOn: `${B} now unlocks your profile.`,
      fingerprintOff: `${B} is off.`,
      fingerprintFailed: `${B} couldn’t be set up.`,
    },
    prompt: { enrollTitle: `Set up ${B}` },
  },
  settings: {
    summary: { fingerprint: B },
    ask: {
      needsModel: () => 'Works once Apple Intelligence is ready.',
      nano: 'Apple Intelligence',
      nanoDownloading: 'iOS is downloading it',
    },
  },
  shell: {
    newInSeven: { profile: { phone: `A password or ${B} opens Girovo and logs you in to all your banks.` } },
  },
} as Part<Texts>;

const OVER: Record<Locale, Part<Texts>> = { de, en };

const group = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

function lay(base: unknown, over: unknown): unknown {
  if (!group(base) || !group(over)) return over;
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) out[key] = lay(base[key], value);
  return out;
}

/** The keys of `over` that `base` does not have: a text renamed or gone since (the test's). */
export function strays(base: unknown, over: unknown = null, path = ''): string[] {
  if (!group(over)) return [];
  return Object.entries(over).flatMap(([key, value]) => {
    if (!group(base) || !(key in base)) return [`${path}${key}`];
    return strays(base[key], value, `${path}${key}.`);
  });
}
export const overridesOf = (locale: Locale): unknown => OVER[locale];

/** `texts` with the iPhone's own laid over them. */
export function forIphone<T>(texts: T, locale: Locale): T {
  return lay(texts, OVER[locale]) as T;
}

// "dieses Telefon", "auf dem Telefon": the one in the hand. A "Telefon"
// without its article is another one, or a phone number, and stays.
const DE = /\b([Dd]ieses|[Dd]iesem|[Dd]ein|[Dd]einem|[Dd]eines|[Dd]as|[Dd]em|[Dd]es|vom|am) Telefon(s?)\b/g;
const EN = /\b([Tt]his|[Yy]our|[Tt]he) phone\b/g;

function words(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(DE, '$1 iPhone$2').replace(EN, '$1 iPhone');
  if (typeof value === 'function') {
    const fn = value as (...args: unknown[]) => unknown;
    return (...args: unknown[]) => words(fn(...args));
  }
  if (Array.isArray(value)) return value.map(words);
  if (group(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, words(v)]));
  return value;
}

/** Every text of `messages`, calling the phone an iPhone. After onPhone (phone.ts). */
export function iphoneWords<T>(messages: T): T {
  return words(messages) as T;
}
