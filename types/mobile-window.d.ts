export {};

declare global {
  /**
   * What the Android app's runtime (mobile/runtime.ts) adds to the page;
   * undefined on the desktop and the website. Only the Android build's own
   * controls use it — everything the desktop shell offers the page as well
   * (saving files, PDFs) the runtime provides under the same names as the
   * shell does (types/electron-window.d.ts).
   */
  interface GirovoMobile {
    /** Resolves once the route handlers in the page answer (lib/client-api.ts waits for it). */
    ready: Promise<void>;
    /** Hands a file to another app through Android's share sheet. */
    share(name: string, blob: Blob, title?: string): Promise<void>;
    /** The iPhone app only: its tab bar is iOS's own, over the page (mobile/bridges/tabs.ts). */
    tabs?: {
      show(labels: string[], current: number): void;
      hide(): void;
      onPick(fn: (index: number) => void): () => void;
    };
    /** "Screenshots sperren", in the iPhone app only: on, screenshots and recordings show Girovo empty. */
    screenshots?: {
      state(): Promise<{ supported: boolean; secure: boolean }>;
      /** False when it could not be changed. */
      block(on: boolean): Promise<boolean>;
    };
    /** Fingerprint login (mobile/bridges/biometric.ts). */
    biometric: {
      state(): Promise<GirovoBiometricState>;
      /**
       * `on`: a fingerprint opens this login's PIN, sealed for it or as a further bank of another login;
       * `dropped`: the PIN went because the bank turned it down in the check for new Umsätze (said once).
       */
      enrolled(blz: string, userId: string): Promise<{ on: boolean; dropped: boolean }>;
      /** Whether fingerprint login is on for this login itself — its switch. */
      isOn(blz: string, userId: string): Promise<boolean>;
      /** Seals the PIN of this session's login, and those of the further banks' sessions beside it, behind a fingerprint. */
      /** `notYet`: the bank has not taken this session's PIN yet (its first answer is still out). */
      enroll(sessionId: string, linkedSessionIds: readonly string[], texts: GirovoPromptTexts): Promise<'enrolled' | 'canceled' | 'failed' | 'notYet'>;
      /** Seals further banks' PINs beside this session's login, after a fingerprint; `off` when it has no fingerprint login. */
      seal(sessionId: string, linkedSessionIds: readonly string[], texts: GirovoPromptTexts): Promise<'sealed' | 'canceled' | 'failed' | 'off'>;
      /** The PIN after a fingerprint, with the further banks' sealed beside it. */
      unlock(blz: string, userId: string, texts: GirovoPromptTexts): Promise<{
        result: 'unlocked' | 'canceled' | 'invalidated' | 'missing'; pin?: string; linked?: GirovoSealedLogin[];
      }>;
      /** Everything sealed for this login, and its PIN wherever it is kept beside another login. */
      forget(blz: string, userId: string): Promise<void>;
      /** "Bank entfernen": a further bank's PIN kept beside this login's. */
      forgetLinked(blz: string, userId: string, linkedBlz: string, linkedUserId: string): Promise<void>;
      /** Girovo 7: the profile's key behind the fingerprint (lib/profile.ts), made, opened, forgotten. */
      profileEnroll(texts: GirovoPromptTexts): Promise<{ result: 'enrolled'; key: string } | { result: 'canceled' | 'failed' }>;
      profileUnlock(texts: GirovoPromptTexts): Promise<{ result: 'unlocked'; key: string } | { result: 'canceled' | 'invalidated' | 'missing' | 'failed' }>;
      profileForget(): Promise<void>;
      /** Of these logins, the ones whose PIN the check for new Umsätze saw refused. */
      profileRefused(logins: readonly { blz: string; userId: string }[]): Promise<{ blz: string; userId: string }[]>;
    };
    /**
     * The category guess: Gemini Nano through AICore (mobile/bridges/categories.ts)
     * — whether this phone has it, AICore's download, and how far the bookings
     * waiting for it are.
     */
    categories: {
      status(): Promise<GirovoNanoStatus>;
      onStatus(fn: (s: GirovoNanoStatus) => void): () => void;
      download(): Promise<GirovoNanoStatus>;
      progress(): Promise<GirovoNanoProgress>;
      onProgress(fn: (p: GirovoNanoProgress) => void): () => void;
    };
    /**
     * Whether this phone is one a PIN is safe on, and whether this is Girovo
     * as elNino0916 builds it (mobile/bridges/integrity.ts). Checked once per
     * start; null when the check itself failed.
     */
    integrity(): Promise<GirovoIntegrity | null>;
    /**
     * On an unsafe phone: lets Girovo keep its data anyway, for the verdict
     * the warning showed (null: keep nothing again), and restarts the app.
     */
    chooseSaving(verdict: import('../lib/device-integrity').DeviceVerdict | null): void;
    /**
     * Girovo Plus (lib/plus.ts, mobile/bridges/plus.ts): the Play build's
     * subscription — its state, Play's offers, the purchase, the gold icon.
     */
    plus: {
      status(): Promise<import('../lib/plus').PlusStatus>;
      onChange(fn: (s: import('../lib/plus').PlusStatus) => void): () => void;
      buy(plan: import('../lib/plus').PlusPlan): Promise<boolean>;
      manage(): Promise<void>;
      setIcon(icon: import('../lib/plus').PlusIcon): Promise<import('../lib/plus').PlusStatus | null>;
      /** The owner key (scripts/owner-key.mjs): this installation's ID, and whether a key opens Plus here. */
      ownerInfo(): Promise<{ installId: string; owner: boolean } | null>;
      /** Null when the key is not this installation's. */
      setOwnerKey(key: string): Promise<import('../lib/plus').PlusStatus | null>;
      clearOwnerKey(): Promise<import('../lib/plus').PlusStatus | null>;
      openGitHub(): Promise<void>;
    };
    /**
     * One question to Gemini Nano, on a worker of its own ("Frag deine
     * Umsätze", lib/nano-ask.ts): its answer, or null when AICore gave none.
     */
    ask(system: string, text: string, maxTokens?: number): Promise<string | null>;
    /** What the other devices of a sync group call this phone: its name in the settings, else its model. */
    deviceName: () => Promise<string | null>;
    /** Opens Android AICore in Google Play, where Nano is missing or too old for questions. */
    openAICore(): Promise<void>;
    /** The Google Play build: whether Play has a newer version, and Play's own update flow. */
    playUpdate(): Promise<{ available: boolean; start: () => Promise<'started' | 'canceled' | 'failed'> }>;
    /**
     * Google Play's rating card (mobile/bridges/review.ts): what just
     * happened. The Play build asks Play after a good moment, at most once
     * per version (lib/play-review.ts); elsewhere nothing happens.
     */
    review: {
      note(moment: import('../lib/play-review').ReviewMoment): void;
    };
    /**
     * While an approval in the bank's app is awaited: keeps the app's network
     * when the user switches to that app (Android 15 cuts it off otherwise).
     */
    approval: {
      hold(texts: { title: string; text: string }): Promise<boolean>;
      release(): Promise<void>;
      /** Which of these approval apps (lib/brands.ts APPROVAL_PACKAGES) is installed; null for none. */
      app(packages: readonly string[]): Promise<string | null>;
      /** Opens it ("Freigabe-App öffnen"); false when it could not be opened. */
      open(packages: readonly string[]): Promise<boolean>;
    };
    /**
     * Google's document scanner (Play services): photographed pages, cropped
     * and straightened, as JPEG files, and as one PDF when asked.
     */
    docScanner: {
      scan(opts?: { pages?: number; pdf?: boolean }): Promise<
        { pages: File[]; pdf?: File } | { canceled: true } | { unavailable: true } | { failed: true }
      >;
    };
    /**
     * The text in a picture, read on the phone (Play services' text
     * recognition): its lines, each with its box in the picture's pixels, and
     * the picture's size; null when it could not be read.
     */
    readText(image: Blob): Promise<{
      text: string;
      lines: { text: string; box?: [number, number, number, number] }[];
      width: number;
      height: number;
    } | { unavailable: true } | null>;
    /**
     * How the app was opened beyond its icon: a shortcut (Überweisen, GiroCode
     * scannen, Geld anfordern) or an invoice shared with it. The launch that
     * opened the app is kept until something listens.
     */
    /**
     * "Neue Umsätze melden" (BackgroundPlugin.java): the secret the PINs' box
     * is sealed with (base64, null when it cannot be had), the six-hourly job
     * (answers whether it is planned), and the permission to notify.
     */
    background: {
      secret(): Promise<string | null>;
      schedule(on: boolean): Promise<boolean>;
      notifications(): Promise<boolean>;
      requestNotifications(): Promise<boolean>;
      /** The iPhone's: notifications planned for their moment (`at`, ms), instead of those planned before. */
      plan?(channel: string, notices: { key: string; title: string; text: string; lines: string[]; at: number }[]): Promise<void>;
    };
    /**
     * The home screen widget (BalanceWidget.java): the Gesamtsaldo, formatted
     * as the app shows it, and since when it stands — kept only while a
     * widget is on the home screen (`update` answers whether it was).
     */
    widget: {
      update(amount: string, stamp: string, title: string): Promise<boolean>;
      clear(): Promise<void>;
    };
    /**
     * The iPhone app's only (GlancePlugin.swift): the Gesamtsaldo and the next
     * expected bookings for Siri, the Apple Watch and CarPlay, kept only while
     * the user has it on (`update` answers whether they were). `state` is null
     * when the app gave no answer; `setOn` and `setCarPin` answer whether they
     * worked. Off deletes what was kept, `clear` only the figures. The PIN is
     * four digits from 1 to 8; an empty one removes it.
     */
    glance?: {
      state(): Promise<GirovoGlanceState | null>;
      setOn(on: boolean): Promise<boolean>;
      update(snapshot: import('../lib/glance').GlanceSnapshot): Promise<boolean>;
      clear(): Promise<void>;
      setCarPin(pin: string): Promise<boolean>;
    };
    launch: {
      on(fn: (launch: GirovoLaunch) => void): () => void;
      /** A shared file, read through Android's content provider. */
      readShared(uri: string, mime?: string): Promise<File>;
    };
    /** A PDF's first pages as PNG images, for reading a GiroCode off them. */
    pdfPages(pdf: Blob): Promise<Blob[]>;
    /** Google's code scanner: a QR code's text. */
    scanner: {
      scan(): Promise<{ value: string } | { canceled: true } | { unavailable: true } | { failed: true }>;
    };
    /** A short system touch; follows the phone's touch-feedback setting. */
    haptic(kind: 'confirm' | 'reject' | 'threshold' | 'select'): void;
  }

  type GirovoLaunch =
    | { kind: 'transfer' | 'scan' | 'request' }
    | { kind: 'file'; uri: string; mime?: string };

  type GirovoBiometricState = { available: boolean; reason?: 'none-enrolled' | 'no-hardware' | 'unavailable' | 'security-update' };
  type GirovoPromptTexts = { title: string; subtitle: string; cancel: string };
  /** A further bank's login as a fingerprint opened it: its BLZ, login name and PIN. */
  type GirovoSealedLogin = { blz: string; userId: string; pin: string };
  type GirovoIntegrity = import('../lib/device-integrity').Integrity;
  type GirovoGlanceState = import('../mobile/native').GlanceState;
  type GirovoNanoStatus = import('../mobile/native').NanoStatus;
  type GirovoNanoProgress = import('../mobile/native').NanoProgress;

  interface Window {
    girovoMobile?: GirovoMobile;
  }
}
