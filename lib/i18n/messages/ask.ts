// Girovo AI, formerly "Frag deine Umsätze" (Android, Gemini Nano — components/insights/Ask.tsx; the desktop with its own model, `desktop`):
// a question about the loaded bookings, turned into a search by Gemini Nano
// and answered by Girovo on the phone (lib/nano-ask.ts).

import type { ReactNode } from 'react';

/** The count of bookings after an answer's figure (Länge: Ausführlich), or the sentence's end. */
const tailDe = (count: ReactNode | null, n: number): ReactNode[] => (count === null ? ['.'] : [', bei ', count, n === 1 ? ' Umsatz.' : ' Umsätzen.']);
const plainTailDe = (count: ReactNode | null, n: number): ReactNode[] => (count === null ? ['.'] : [', ', count, n === 1 ? ' Umsatz.' : ' Umsätze.']);
const tailEn = (count: ReactNode | null, n: number): ReactNode[] => (count === null ? ['.'] : [' across ', count, n === 1 ? ' transaction.' : ' transactions.']);
const plainTailEn = (count: ReactNode | null, n: number): ReactNode[] => (count === null ? ['.'] : [', ', count, n === 1 ? ' transaction.' : ' transactions.']);

export const de = {
  title: 'Girovo AI',
  placeholder: 'Wie viel ging an Amazon?',
  ask: 'Fragen',
  /** Questions to start from, tapped to ask. */
  suggestions: ['Lebensmittel letzten Monat', 'Größte Ausgabe dieses Jahr', 'Essen gehen pro Monat'],
  reading: 'Gemini Nano liest die Frage …',
  failed: 'Gemini Nano hat gerade nicht geantwortet. Versuch es gleich noch einmal.',
  notUnderstood: 'Das hat Gemini Nano nicht verstanden. Frag etwa „Tanken im August“.',
  /** What the question was read as, before the answer. */
  understood: 'Gesucht',
  dir: { out: 'Ausgaben', in: 'Eingänge', all: 'Ausgaben und Eingänge' },
  period: {
    all: 'alle geladenen Umsätze',
    today: 'heute',
    days: (n: number) => `letzte ${n} Tage`,
    months: (n: number) => `letzte ${n} Monate`,
    since: (month: string) => `seit ${month}`,
  },
  /** In "Gesucht": what a ranking ranks, and what a comparison is set against. */
  rankBy: { category: 'nach Kategorie', payee: 'nach Empfänger' },
  versus: (period: string) => `gegenüber ${period}`,
  /** Above a ranking's rows. */
  rankTitle: {
    category: {
      sum: { out: 'Am meisten ausgegeben für', in: 'Am meisten bekommen als' },
      count: { out: 'Am häufigsten bezahlt für', in: 'Am häufigsten bekommen als' },
    },
    payee: {
      sum: { out: 'Am meisten ausgegeben bei', in: 'Am meisten bekommen von' },
      count: { out: 'Am häufigsten bezahlt an', in: 'Am häufigsten bekommen von' },
    },
  },
  /** A comparison's difference, after the amount. */
  more: 'mehr',
  less: 'weniger',
  same: 'Genau gleich viel',
  compareMissing: 'Für einen der Zeiträume sind keine Umsätze geladen.',
  /** On a phone without Gemini Nano v4: the tile says why, and where an update may help. */
  unsupported: {
    tag: 'Nicht unterstützt',
    tooOld: (model: string, min: number) => `Dafür braucht es Gemini Nano v${min}. Dieses Telefon hat ${model}.`,
    unnamed: (min: number) => `Dafür braucht es Gemini Nano v${min}. Welche Version dieses Telefon hat, ist unklar.`,
    loading: 'Android lädt Gemini Nano noch. Danach kannst du hier fragen.',
    systemUpdate: 'Gemini Nano braucht ein Systemupdate. Installiere die neuesten Updates.',
    aicore: 'Gemini Nano braucht ein Update von AICore.',
    none: 'Dieses Telefon bietet Gemini Nano nicht an.',
    hint: 'Oft hilft es, AICore und Private Compute Services im Play Store zu aktualisieren.',
    update: 'AICore aktualisieren',
  },
  /** On a phone without Gemini Nano v4 that can run Girovo's own model: the tile sends to its download. */
  needsModel: {
    text: 'Girovo AI braucht ein Modell auf diesem Telefon. Du lädst es einmal.',
    open: 'Modell laden',
  },
  /** The figure's name. */
  spent: 'Ausgegeben',
  received: 'Bekommen',
  times: (n: number) => (n === 1 ? '1-mal' : `${n}-mal`),
  together: (amount: ReactNode): ReactNode[] => ['zusammen ', amount],
  bookings: (n: number) => (n === 1 ? '1 Umsatz' : `${n} Umsätze`),
  largestOut: 'Größte Ausgabe',
  largestIn: 'Größter Eingang',
  last: (day: string) => `Zuletzt am ${day}`,
  /** Before an estimate in whole euros. */
  approx: 'ca.',
  perMonth: 'pro Monat',
  averageBasis: (n: number) => (n === 1 ? 'aus 1 vollen Monat' : `aus ${n} vollen Monaten`),
  perYear: 'pro Jahr',
  /** Per year with 12 or more whole months loaded: their real sum, not an estimate. */
  last12: 'aus den letzten 12 vollen Monaten',
  noWholeMonth: 'Noch kein voller Monat geladen. Das ist die Summe.',
  none: 'Keine passenden Umsätze',
  noneHint: (range: string) => `Keiner der geladenen Umsätze (${range}) passt.`,
  /** "Von wann ist das?": the days the answer before covers. */
  span: (range: string) => `Das gilt für ${range}.`,
  outside: 'Für diesen Zeitraum sind keine Umsätze geladen.',
  partial: (day: string) => `Erst ab ${day} geladen. Es kann mehr gewesen sein.`,
  atLeast: 'mind.',
  show: 'Umsätze zeigen',
  /** The desktop reads the question with the app's own category model, not Gemini Nano. */
  desktop: {
    reading: 'Girovo liest die Frage …',
    notUnderstood: 'Das hat Girovo nicht verstanden. Frag etwa „Tanken im August“.',
  },
  /**
   * Girovo Next, "Fragen" (components/insights/AskThread.tsx): the conversation.
   * Until the on-device writer lands, Girovo says each answer with these
   * sentences; every figure in them is the app's own and opens its bookings.
   */
  thread: {
    title: 'Girovo AI',
    conversations: 'Gespräche',
    newConversation: 'Neues Gespräch',
    noConversations: 'Noch keine Gespräche.',
    placeholder: 'Frag etwas zu deinen Umsätzen',
    followUp: 'Weiter fragen',
    send: 'Fragen',
    empty: 'Frag etwas zu deinen Umsätzen. Girovo antwortet in ganzen Sätzen.',
    /** The empty conversation with the user's first name (Einstellungen → Girovo AI → Anrede). */
    emptyNamed: (name: string) => `Hallo ${name}, was möchtest du wissen? Girovo antwortet in ganzen Sätzen.`,
    you: 'Du:',
    girovo: 'Girovo:',
    /** Under every answer of Girovo AI, small. */
    mistakes: 'Girovo AI kann Fehler machen.',
    show: (n: number) => (n === 1 ? 'Umsatz zeigen' : `${n} Umsätze zeigen`),
    copy: 'Antwort kopieren',
    copied: 'Antwort kopiert',
    notLoaded: 'Die Umsätze werden noch geladen.',
    /** While Girovo works on an answer: what it is doing, so it never looks stuck. */
    thinking: {
      starting: 'Girovo AI startet',
      reading: 'Liest deine Frage',
      writing: 'Schreibt die Antwort',
      seconds: (n: number) => `${n} s`,
    },
    deleteConversation: 'Gespräch löschen',
    deleteAll: 'Alle Gespräche löschen',
    /** Small talk, or anything that is not about the bookings. */
    /** The empty conversation's first chip: what Girovo AI can do (help). */
    helpChip: 'Was kannst du?',
    offTopic: 'Dazu kann Girovo nichts sagen. Frag etwas zu deinen Umsätzen, etwa „Was ging im Oktober an Rewe?“',
    /** The chips over the field: the next questions. */
    next: {
      /** Asked as it reads: the month by its name, so the question is read the same way a typed one is. */
      monthBefore: (month: string) => `Und im ${month}?`,
      perMonth: 'Pro Monat',
      perYear: 'Pro Jahr',
      largest: 'Größte Ausgabe',
    },
    say: {
      /** How a sentence opens on the period a question named (null: every loaded booking, no opening). */
      when: {
        month: (month: string) => `Im ${month}`,
        year: (year: string) => `Im Jahr ${year}`,
        days: (n: number) => `In den letzten ${n} Tagen`,
        months: (n: number) => `In den letzten ${n} Monaten`,
        since: (month: string) => `Seit ${month}`,
        today: 'Heute',
        range: (range: string) => `Im Zeitraum ${range}`,
      },
      // The count after the figure only in a long answer (Länge: Ausführlich); null ends the sentence there.
      outCategory: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => (when
        ? [when, ' hast du für ', topic, ' ', amount, ' ausgegeben', ...tailDe(count, n)]
        : ['Für ', topic, ' hast du ', amount, ' ausgegeben', ...tailDe(count, n)]),
      outName: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => (when
        ? [when, ' hast du bei ', topic, ' ', amount, ' ausgegeben', ...tailDe(count, n)]
        : ['Bei ', topic, ' hast du ', amount, ' ausgegeben', ...tailDe(count, n)]),
      out: (when: string | null, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => (when
        ? [when, ' hast du ', amount, ' ausgegeben', ...tailDe(count, n)]
        : ['Du hast ', amount, ' ausgegeben', ...tailDe(count, n)]),
      inCategory: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => (when
        ? [when, ' hast du als ', topic, ' ', amount, ' bekommen', ...tailDe(count, n)]
        : ['Als ', topic, ' hast du ', amount, ' bekommen', ...tailDe(count, n)]),
      inName: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => (when
        ? [when, ' hast du von ', topic, ' ', amount, ' bekommen', ...tailDe(count, n)]
        : ['Von ', topic, ' hast du ', amount, ' bekommen', ...tailDe(count, n)]),
      in: (when: string | null, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => (when
        ? [when, ' hast du ', amount, ' bekommen', ...tailDe(count, n)]
        : ['Du hast ', amount, ' bekommen', ...tailDe(count, n)]),
      /** Ton: Sachlich. The same facts as short lines: "Im Oktober: 312,40 € an Rewe." */
      plain: {
        outCategory: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => [when ? `${when}: ` : '', amount, ' für ', topic, ...plainTailDe(count, n)],
        outName: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => [when ? `${when}: ` : '', amount, ' an ', topic, ...plainTailDe(count, n)],
        out: (when: string | null, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => [when ? `${when}: ` : '', amount, ' ausgegeben', ...plainTailDe(count, n)],
        inCategory: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => [when ? `${when}: ` : '', amount, ' als ', topic, ...plainTailDe(count, n)],
        inName: (when: string | null, topic: ReactNode, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => [when ? `${when}: ` : '', amount, ' von ', topic, ...plainTailDe(count, n)],
        in: (when: string | null, amount: ReactNode, count: ReactNode | null, n: number): ReactNode[] => [when ? `${when}: ` : '', amount, ' bekommen', ...plainTailDe(count, n)],
      },
      /** Länge: Ausführlich. The month before, against the answer's figure. */
      before: {
        friendly: (month: string, diff: ReactNode | null, more: boolean): ReactNode[] => (diff
          ? ['Das sind ', diff, more ? ' mehr' : ' weniger', ' als im ', month, '.']
          : ['Genauso viel wie im ', month, '.']),
        plain: (month: string, amount: ReactNode): ReactNode[] => ['Im ', month, ': ', amount, '.'],
      },
      /** Länge: Ausführlich. The largest booking among those counted. */
      top: {
        friendlyOut: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Der größte Betrag waren ', amount, ' bei ', name, ' am ', day, '.'],
        friendlyIn: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Der größte Eingang waren ', amount, ' von ', name, ' am ', day, '.'],
        plain: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Größter Umsatz: ', amount, ', ', name, ', ', day, '.'],
      },
      both: (when: string | null, out: ReactNode, inn: ReactNode): ReactNode[] => (when
        ? [when, ' hast du ', out, ' ausgegeben und ', inn, ' bekommen.']
        : ['Ausgegeben hast du ', out, ', bekommen ', inn, '.']),
      count: (when: string | null, count: ReactNode, amount: ReactNode, topic: ReactNode | null): ReactNode[] => (when
        ? (topic ? [when, ' waren es bei ', topic, ' ', count, ', zusammen ', amount, '.'] : [when, ' waren es ', count, ', zusammen ', amount, '.'])
        : (topic ? ['Bei ', topic, ' waren es ', count, ', zusammen ', amount, '.'] : ['Es waren ', count, ', zusammen ', amount, '.'])),
      average: (amount: ReactNode, basis: string): ReactNode[] => ['Im Schnitt sind es etwa ', amount, ' im Monat, ', basis, '.'],
      /** Per year: the monthly average times 12, with how many whole months it comes from. */
      averageYear: (amount: ReactNode, basis: string): ReactNode[] => ['Auf ein Jahr gerechnet sind es etwa ', amount, ', ', basis, '.'],
      /** Per year with 12 or more whole months loaded: the real sum of the last 12. */
      averageLast12: (amount: ReactNode): ReactNode[] => ['In den letzten 12 vollen Monaten waren es ', amount, '.'],
      largestOut: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Die größte Ausgabe war ', name, ' mit ', amount, ' am ', day, '.'],
      largestIn: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Der größte Eingang war ', name, ' mit ', amount, ' am ', day, '.'],
      last: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Zuletzt am ', day, ': ', name, ' mit ', amount, '.'],
      compare: (a: string, aAmount: ReactNode, b: string, bAmount: ReactNode): ReactNode[] => [a, ': ', aAmount, '. ', b, ': ', bAmount, '.'],
      diff: (amount: ReactNode, more: boolean): ReactNode[] => ['Das sind ', amount, more ? ' mehr.' : ' weniger.'],
      same: 'Genau gleich viel.',
      rank: (title: string, name: string, amount: ReactNode): ReactNode[] => [title, ' ', name, ': ', amount, '.'],
    },
  },
  /**
   * Girovo Next: the moment Girovo AI is ready (components/insights/ai/AiReady.tsx),
   * once and again each time it is switched on. Its three questions come from
   * the user's own bookings (lib/ai-welcome.ts).
   */
  welcome: {
    /** The name is Girovo AI's wordmark (components/shell/BrandMark.tsx). */
    title: (name: ReactNode): ReactNode[] => [name, ' ist bereit'],
    lead: 'Frag etwas zu deinen Umsätzen. Jeden Betrag rechnet Girovo selbst aus.',
    /** The lead with the user's first name. */
    leadNamed: (name: string) => `Hallo ${name}. Frag etwas zu deinen Umsätzen. Jeden Betrag rechnet Girovo selbst aus.`,
    examples: 'Zum Beispiel',
    fine: 'Girovo AI kann Fehler machen.',
    ask: 'Selbst fragen',
    skip: 'Überspringen',
    /** The questions, asked as written when tapped. */
    q: {
      payee: (month: string, name: string) => `Wie viel ging im ${month} an ${name}?`,
      cancelSoon: 'Was kann ich bis Ende des Monats kündigen?',
      subscriptions: 'Welche Abos habe ich?',
      dining: (month: string) => `Wo war ich im ${month} essen?`,
      /** When the bookings say too little for the questions above, in this order. */
      fallbacks: ['Größte Ausgabe dieses Jahr', 'Lebensmittel letzten Monat', 'Wofür gebe ich am meisten aus?'],
    },
  },
  /** Girovo Next: the month recap at the head of the Analyse (components/insights/MonthRecap.tsx). */
  recap: {
    title: (month: string) => `Dein ${month}`,
    /** When the Analyse below counts fewer accounts than the recap. */
    titleAll: (month: string) => `Dein ${month}, alle Konten`,
    spent: (amount: ReactNode, diff: ReactNode | null, more: boolean): ReactNode[] => (diff
      ? ['Du hast ', amount, ' ausgegeben, ', diff, more ? ' mehr als im Monat davor.' : ' weniger als im Monat davor.']
      : ['Du hast ', amount, ' ausgegeben.']),
    top: (name: string, amount: ReactNode): ReactNode[] => ['Am meisten ging an ', name, ': ', amount, '.'],
    more: 'Weiter fragen',
    show: (name: string) => `${name} zeigen`,
    hide: 'Rückblick ausblenden',
    /** The conversation "Weiter fragen" starts, as the sidebar names it. */
    conversation: (month: string) => `Rückblick ${month}`,
  },
  /**
   * Girovo Next: what Fragen does besides sums (lib/ask-intents.ts): Verträge &
   * Abos, the settings as they are, and changes, each asked first.
   */
  actions: {
    contracts: (n: number, monthly: ReactNode): ReactNode[] => (n === 1
      ? ['Du hast einen Vertrag oder ein Abo, ', monthly, ' im Monat.']
      : ['Du hast ', String(n), ' Verträge und Abos, zusammen ', monthly, ' im Monat.']),
    noContracts: 'Girovo hat in deinen Umsätzen noch keine Verträge oder Abos gefunden.',
    openContracts: 'Verträge & Abos öffnen',
    theme: { light: 'Hell', dark: 'Dunkel', system: 'Wie das System' },
    readTheme: (value: string) => `Darstellung: ${value}.`,
    readPrivacy: (hidden: boolean): string => (hidden ? 'Beträge sind ausgeblendet.' : 'Beträge sind sichtbar.'),
    readLanguage: (name: string) => `Sprache: ${name}.`,
    readIdle: (minutes: number) => `Girovo meldet dich nach ${minutes} Minuten ohne Eingabe ab.`,
    askTheme: { light: 'Soll Girovo das helle Design einschalten?', dark: 'Soll Girovo das dunkle Design einschalten?', system: 'Soll Girovo die Darstellung dem System überlassen?' },
    askPrivacy: (hide: boolean): string => (hide ? 'Soll Girovo alle Beträge ausblenden?' : 'Soll Girovo die Beträge wieder zeigen?'),
    askLanguage: (name: string) => `Soll Girovo auf ${name} umstellen?`,
    askRefresh: 'Soll Girovo alle Konten aktualisieren?',
    refreshNote: 'Kann eine Freigabe erfordern.',
    yes: 'Ja, bitte',
    no: 'Abbrechen',
    done: 'Erledigt.',
    /** What a change made, said after the yes. */
    doneTheme: { light: 'Erledigt, das helle Design ist an.', dark: 'Erledigt, das dunkle Design ist an.', system: 'Erledigt, die Darstellung folgt jetzt dem System.' },
    donePrivacy: (hidden: boolean): string => (hidden ? 'Erledigt, die Beträge sind ausgeblendet.' : 'Erledigt, die Beträge sind wieder sichtbar.'),
    doneLanguage: 'Erledigt, Girovo ist jetzt auf Deutsch.',
    refreshing: 'Girovo ruft alle Konten ab.',
    cancelled: 'Abgebrochen, nichts geändert.',
    already: 'Das ist schon so eingestellt.',
  },
  /**
   * Girovo Next: the chips under an answer that say how Girovo read the
   * question (components/insights/ask/ReadingChips.tsx, labels in lib/ask-chips.ts).
   * Each one opens a menu that changes that part, and the answer follows.
   */
  chips: {
    title: 'Verstanden als',
    /** A chip's name for a screen reader: what it changes, then what it says now. */
    aria: (change: string, value: string) => `${change}, ${value}`,
    change: {
      topic: 'Thema ändern',
      dir: 'Ausgaben oder Eingänge ändern',
      period: 'Zeitraum ändern',
      against: 'Vergleich ändern',
      rankBy: 'Nach Ort oder Kategorie ordnen',
      metric: 'Nach Betrag oder Häufigkeit ordnen',
      per: 'Pro Monat oder pro Jahr',
    },
    allCategories: 'alle Kategorien',
    removeName: (name: string) => `„${name}“ entfernen`,
    period: {
      thisMonth: 'diesen Monat',
      lastMonth: 'letzten Monat',
      thisYear: 'dieses Jahr',
      lastYear: 'letztes Jahr',
      all: 'alles',
    },
    rankBy: { payee: 'nach Ort', category: 'nach Kategorie' },
    metric: { sum: 'nach Betrag', count: 'nach Häufigkeit' },
    per: { month: 'pro Monat', year: 'pro Jahr' },
  },

  /**
   * Girovo Next: "Was ist das für eine Zahlung?", one booking explained
   * (components/insights/ask/ExplainAnswer.tsx, lib/ask-explain.ts). The first
   * suggestion in a booking's "Frag zu diesem Umsatz"; typed, it is understood too.
   */
  explain: {
    question: 'Was ist das für eine Zahlung?',
    /** The conversation it starts, as Gespräche name it. */
    title: (name: string) => `${name}, erklärt`,
    /** Asked with no booking to go by. */
    noBooking: 'Öffne zuerst einen Umsatz und frag dort.',
    /** Who it is and what kind of booking, in one line (lib/categorize.ts BookingKind; sepa: a Lastschrift with its mandate). */
    kind: {
      lastschrift: (name: string, credit: boolean) => (credit ? `Eine Lastschrift von ${name}.` : `${name} hat das per Lastschrift abgebucht.`),
      sepa: (name: string, credit: boolean) => (credit ? `Eine SEPA-Lastschrift von ${name}.` : `${name} hat das per SEPA-Lastschrift abgebucht.`),
      karte: (name: string, credit: boolean) => (credit ? `Eine Erstattung von ${name} auf deine Karte.` : `Eine Kartenzahlung bei ${name}.`),
      ueberweisung: (name: string, credit: boolean) => (credit ? `Eine Überweisung von ${name}.` : `Eine Überweisung an ${name}.`),
      echtzeit: (name: string, credit: boolean) => (credit ? `Eine Echtzeitüberweisung von ${name}.` : `Eine Echtzeitüberweisung an ${name}.`),
      dauerauftrag: (name: string, credit: boolean) => (credit ? `Ein Dauerauftrag von ${name}.` : `Ein Dauerauftrag an ${name}.`),
      gutschrift: (name: string, credit: boolean) => (credit ? `Eine Gutschrift von ${name}.` : `Eine Zahlung an ${name}.`),
      gehalt: (name: string, credit: boolean) => (credit ? `Gehalt oder Rente von ${name}.` : `Eine Zahlung an ${name}.`),
      bargeld: (_name: string, credit: boolean): string => (credit ? 'Eine Bareinzahlung.' : 'Bargeld vom Geldautomaten.'),
      entgelt: (_name: string, credit: boolean): string => (credit ? 'Deine Bank hat ein Entgelt erstattet.' : 'Ein Entgelt deiner Bank.'),
      zinsen: (_name: string, credit: boolean): string => (credit ? 'Zinsen von deiner Bank.' : 'Zinsen, die deine Bank berechnet hat.'),
      ruecklastschrift: (name: string, credit: boolean) => (credit ? `Eine Lastschrift von ${name} ging zurück, das Geld ist wieder da.` : `Eine Rücklastschrift mit ${name}.`),
      sonstige: (name: string, credit: boolean) => (credit ? `Geld von ${name}.` : `Eine Zahlung an ${name}.`),
    },
    /** The purpose, tidied; the bank's own text stays in the booking's details. */
    purpose: (text: string) => `Verwendungszweck: „${text}“`,
    /** It belongs to a contract in Verträge & Abos; the rhythm as Verträge & Abos says it ("monatlich", "alle 4 Wochen"). */
    repeats: (cadence: string) => `Kommt ${cadence}, steht bei deinen Verträgen & Abos.`,
    /** A Lastschrift or a Dauerauftrag that no contract holds. */
    noContract: 'Girovo kennt das noch nicht als Vertrag oder Abo.',
    mandate: 'Mandatsreferenz',
    creditorId: 'Gläubiger-ID',
    open: 'Umsatz öffnen',
  },

  /**
   * Girovo Next, Girovo AI: answers that are lists (components/insights/ask/ListAnswer.tsx).
   * A ranking says in one line how many places or categories and the first;
   * every one follows as a row. `when` opens the line (null: every loaded booking);
   * `often`: ranked by how often, else by money.
   */
  /**
   * "Was kannst du?", "Hilfe" (components/insights/ask/HelpAnswer.tsx): what Girovo AI can do,
   * in short groups. Every example is asked as it reads when tapped, so each must be read
   * as the question it shows (lib/ask-help.test.ts). `shown`: the groups before "Mehr zeigen".
   */
  help: {
    intro: 'Das kannst du Girovo AI fragen. Tipp auf eine Frage, um sie zu stellen.',
    shown: 3,
    groups: [
      {
        title: 'Ausgaben und Einnahmen',
        text: 'Summen, pro Monat oder Jahr, Vergleiche, größte und letzte Zahlung, wie oft.',
        examples: ['Lebensmittel letzten Monat', 'Essen gehen pro Monat', 'Wie oft war ich dieses Jahr tanken?'],
      },
      {
        title: 'Listen',
        text: 'Wo du warst, wen du bezahlst, wofür am meisten draufgeht.',
        examples: ['Wo war ich im Oktober essen?', 'Wofür gebe ich am meisten aus?', 'Zeig alle Zahlungen an Amazon'],
      },
      {
        title: 'Kontostand',
        text: 'Jetzt, an einem früheren Tag, am Monatsende und ob du dir etwas leisten kannst.',
        examples: ['Wie viel Geld habe ich?', 'Reicht es bis Monatsende?', 'Kann ich mir 800 € leisten?'],
      },
      {
        title: 'Verträge & Abos',
        text: 'Was läuft, was du bis wann kündigen kannst, was teurer geworden ist.',
        examples: ['Welche Abos habe ich?', 'Was kann ich bald kündigen?', 'Welche Abos sind teurer geworden?'],
      },
      {
        title: 'Budgets und Sparziele',
        text: 'Was im Budget übrig ist, wo es nicht reicht, wie weit deine Ziele sind.',
        examples: ['Wo bin ich über dem Budget?', 'Wie viel ist noch im Lebensmittel-Budget?', 'Wie stehen meine Sparziele?'],
      },
      {
        title: 'Geld von anderen',
        text: 'Wer dir aus Aufteilen noch etwas schuldet und wann das Gehalt kommt.',
        examples: ['Wer schuldet mir noch Geld?', 'Wann kommt das Gehalt?'],
      },
      {
        title: 'Dinge erledigen',
        text: 'Empfänger zuordnen, Budget oder Sparziel anlegen, an Kündigungen erinnern. Girovo tut das erst nach deinem „Ja, bitte“. Überweisung und Kündigungsschreiben bereitet Girovo vor, senden tust du selbst.',
        examples: ['Leg für Essen ein Budget von 300 € an', 'Erinner mich vor der Verlängerung von Netflix', 'Überweise Lea 20 € für Pizza'],
      },
      {
        title: 'Erklären',
        text: 'Öffne einen Umsatz und tipp auf „Was ist das für eine Zahlung?“',
        examples: [] as string[],
      },
    ],
    how: 'Jeden Betrag rechnet Girovo selbst aus deinen Umsätzen aus.',
    /** Before the way to Einstellungen → Girovo AI, a link. */
    style: 'Ton, Länge und Anrede:',
    styleLink: 'Einstellungen → Girovo AI',
    more: 'Mehr zeigen',
    less: 'Weniger zeigen',
  },
  list: {
    rank: {
      dining: (when: string | null, n: number, first: string, often: boolean) => (n === 1
        ? `${when ? `${when} warst du` : 'Du warst'} nur bei ${first} essen.`
        : `${when ? `${when} warst du` : 'Du warst'} in ${n} Restaurants, ${often ? 'am häufigsten bei' : 'das meiste ging an'} ${first}.`),
      shops: (when: string | null, n: number, first: string, often: boolean) => (n === 1
        ? `${when ? `${when} hast du` : 'Du hast'} nur bei ${first} eingekauft.`
        : `${when ? `${when} hast du` : 'Du hast'} in ${n} Läden eingekauft, ${often ? 'am häufigsten bei' : 'das meiste ging an'} ${first}.`),
      payeeOut: (when: string | null, n: number, first: string, often: boolean) => (n === 1
        ? `${when ? `${when} hast du` : 'Du hast'} nur an ${first} gezahlt.`
        : `${when ? `${when} hast du` : 'Du hast'} an ${n} Empfänger gezahlt, ${often ? 'am häufigsten' : 'das meiste'} an ${first}.`),
      payeeIn: (when: string | null, n: number, first: string, often: boolean) => (n === 1
        ? `${when ? `${when} hast du` : 'Du hast'} nur von ${first} Geld bekommen.`
        : `${when ? `${when} hast du` : 'Du hast'} von ${n} Absendern Geld bekommen, ${often ? 'am häufigsten' : 'das meiste'} von ${first}.`),
      categoryOut: (when: string | null, n: number, first: string, often: boolean) => (n === 1
        ? `${when ? `${when} hast du` : 'Du hast'} nur für ${first} ausgegeben.`
        : `${when ? `${when} hast du` : 'Du hast'} in ${n} Kategorien ausgegeben, ${often ? 'am häufigsten' : 'das meiste'} für ${first}.`),
      categoryIn: (when: string | null, n: number, first: string, often: boolean) => (n === 1
        ? `${when ? `${when} hast du` : 'Du hast'} nur als ${first} Geld bekommen.`
        : `${when ? `${when} hast du` : 'Du hast'} Geld aus ${n} Kategorien bekommen, ${often ? 'am häufigsten' : 'das meiste'} als ${first}.`),
    },
    /** Under a long ranking: the rest, in place. */
    showAll: (n: number) => `Alle ${n} zeigen`,
    showLess: 'Weniger zeigen',
    /** "Zeig alle Zahlungen an Amazon": one line over the newest bookings. `count` is "23 Umsätze". */
    withName: (when: string | null, count: ReactNode, topic: ReactNode, amount: ReactNode | null): ReactNode[] => [
      when ? `${when} hattest du ` : 'Du hast ', count, ' mit ', topic, ...(amount ? [', zusammen ', amount] : []), '.',
    ],
    withCategory: (when: string | null, count: ReactNode, topic: ReactNode, amount: ReactNode | null, income: boolean): ReactNode[] => [
      when ? `${when} hattest du ` : 'Du hast ', count, income ? ' als ' : ' für ', topic, ...(amount ? [', zusammen ', amount] : []), '.',
    ],
    plain: (when: string | null, count: ReactNode, amount: ReactNode | null): ReactNode[] => [
      when ? `${when} hattest du ` : 'Du hast ', count, ...(amount ? [', zusammen ', amount] : []), '.',
    ],
    /** Over the rows when there are more bookings than rows. */
    newest: (n: number) => `Die ${n} neuesten`,
  },

  /**
   * Girovo Next: answers from the app's own figures (lib/ask-facts.ts,
   * components/insights/ask/FactAnswers.tsx): the balances, the month-end
   * forecast, Verträge & Abos, the salary, Aufteilen and Sparziele.
   */
  facts: {
    noAccounts: 'Noch sind keine Konten geladen.',
    balanceOne: (account: string, amount: ReactNode): ReactNode[] => ['Auf ', account, ' hast du ', amount, '.'],
    balanceTotal: (amount: ReactNode, n: number): ReactNode[] => ['Auf deinen ', String(n), ' Konten hast du zusammen ', amount, '.'],
    balanceOpen: 'Noch sind nicht alle Kontostände da.',
    balanceWithout: (names: string) => `Nicht mitgezählt: ${names}.`,
    balanceKept: 'Manche Stände sind nicht von heute.',
    openAccounts: 'Konten öffnen',
    monthEnd: (month: string, amount: ReactNode, account: string | null): ReactNode[] => (account
      ? ['Ende ', month, ' hast du auf ', account, ' voraussichtlich etwa ', amount, '.']
      : ['Ende ', month, ' hast du voraussichtlich etwa ', amount, '.']),
    monthEndFine: 'Es reicht also bis zum Monatsende.',
    monthEndZero: (day: string) => `Am ${day} könnte das Konto ins Minus gehen.`,
    /** It dips below zero, then money comes in before the month ends. */
    monthEndDip: (day: string) => `Am ${day} könnte das Konto kurz ins Minus gehen, bevor wieder Geld kommt.`,
    monthEndLimit: (day: string) => `Am ${day} könnte der Dispo nicht reichen.`,
    noForecast: 'Für eine Prognose fehlt noch der heutige Kontostand.',
    staleForecast: 'Der Kontostand ist nicht von heute. Aktualisiere zuerst dein Konto.',
    noGiro: 'Für eine Prognose braucht Girovo ein Girokonto.',
    forecastPlus: 'Die Prognose gibt es mit Girovo Plus.',
    openForecast: 'Prognose ansehen',
    /** "Kann ich mir 800 € leisten?": the forecast's lowest balance less the amount (lib/ask-afford.ts). day: the lowest day, null when it is today. */
    affordFits: (amount: ReactNode, left: ReactNode, day: string | null): ReactNode[] => (day
      ? ['Das passt. Nach ', amount, ' blieben dir am knappsten Tag, dem ', day, ', noch etwa ', left, '.']
      : ['Das passt. Nach ', amount, ' blieben dir noch etwa ', left, '.']),
    affordTight: (amount: ReactNode, left: ReactNode, day: string | null): ReactNode[] => (day
      ? ['Das wird knapp. Nach ', amount, ' blieben dir am knappsten Tag, dem ', day, ', nur noch etwa ', left, '.']
      : ['Das wird knapp. Nach ', amount, ' blieben dir nur noch etwa ', left, '.']),
    affordShort: (amount: ReactNode, under: ReactNode, day: string | null): ReactNode[] => (day
      ? ['Das passt nicht. Mit ', amount, ' wärst du am ', day, ' etwa ', under, ' im Minus.']
      : ['Das passt nicht. Mit ', amount, ' wärst du etwa ', under, ' im Minus.']),
    /** Below zero, within the Dispositionsrahmen. */
    affordDispo: (amount: ReactNode, under: ReactNode, day: string | null): ReactNode[] => (day
      ? ['Das passt nur mit dem Dispo. Mit ', amount, ' wärst du am ', day, ' etwa ', under, ' im Minus.']
      : ['Das passt nur mit dem Dispo. Mit ', amount, ' wärst du etwa ', under, ' im Minus.']),
    affordOverDispo: (amount: ReactNode, over: ReactNode, day: string | null): ReactNode[] => (day
      ? ['Das passt nicht, auch nicht mit dem Dispo. Mit ', amount, ' wärst du am ', day, ' etwa ', over, ' über dem Dispo.']
      : ['Das passt nicht, auch nicht mit dem Dispo. Mit ', amount, ' wärst du etwa ', over, ' über dem Dispo.']),
    affordAlready: 'Auch ohne diese Ausgabe könnte das Konto ins Minus gehen.',
    /** What the answer counts: the Girokonto of the forecast, the payments due, and the usual spending where it is known. */
    affordBasis: (account: string, month: string, usual: boolean) => (usual
      ? `Gerechnet mit ${account}, den fälligen Zahlungen bis Ende ${month} und deinen üblichen Ausgaben.`
      : `Gerechnet mit ${account} und den fälligen Zahlungen bis Ende ${month}.`),
    affordAsk: 'Um wie viel Geld geht es? Schreib zum Beispiel: „Kann ich mir 300 € leisten?“',
    affordThisMonthOnly: (month: string) => `Girovo schaut nur bis Ende ${month} voraus.`,
    contractYear: (name: string, year: ReactNode, month: ReactNode): ReactNode[] => [name, ' kostet dich ', year, ' im Jahr, also ', month, ' im Monat.'],
    contractRose: (month: string, delta: ReactNode): ReactNode[] => ['Seit ', month, ' zahlst du ', delta, ' mehr.'],
    contractMore: (names: string) => `Dazu passt auch: ${names}.`,
    contractNone: (name: string) => `„${name}“ ist nicht unter deinen Verträgen & Abos.`,
    contractsYear: (year: ReactNode, n: number): ReactNode[] => (n === 1
      ? ['Dein Vertrag kostet dich ', year, ' im Jahr.']
      : ['Deine ', String(n), ' Verträge und Abos kosten dich zusammen ', year, ' im Jahr.']),
    risesNone: 'Keins deiner Abos ist im letzten Jahr teurer geworden.',
    riseOne: (name: string, month: string, delta: ReactNode, year: ReactNode): ReactNode[] => [name, ' kostet seit ', month, ' ', delta, ' mehr, das sind ', year, ' im Jahr.'],
    risesMany: (n: number, year: ReactNode): ReactNode[] => [String(n), ' Verträge sind teurer geworden, zusammen ', year, ' mehr im Jahr.'],
    riseSince: (month: string) => `seit ${month}`,
    salaryNext: (name: string, day: string | null, amount: ReactNode, approx: boolean): ReactNode[] => [
      'Dein Gehalt von ', name, day ? ` kommt voraussichtlich am ${day}, ` : ' kommt voraussichtlich heute, ', approx ? 'etwa ' : '', amount, '.',
    ],
    salaryLate: (name: string, day: string) => `Das Gehalt von ${name} war am ${day} erwartet und ist noch nicht da.`,
    salaryDue: (name: string, day: string) => `Das Gehalt von ${name} war am ${day} erwartet und kommt bald.`,
    noSalary: 'Girovo hat in deinen Umsätzen noch kein regelmäßiges Gehalt gefunden.',
    owedNoRecord: 'Girovo merkt sich nicht, was du mit Aufteilen anforderst.',
    owedLast: (name: string, amount: ReactNode, day: string): ReactNode[] => ['Zuletzt kamen von „', name, '“ ', amount, ' am ', day, '.'],
    owedNothing: (name: string) => `Von „${name}“ kam in den geladenen Umsätzen kein Geld.`,
    owedShow: (name: string) => `Umsätze von ${name} zeigen`,
    goalPlus: 'Sparziele gibt es mit Girovo Plus.',
    noGoals: 'Du hast noch kein Sparziel. Leg eins bei einem Sparkonto an.',
    goalNotFound: (name: string) => `Ein Sparziel „${name}“ gibt es nicht.`,
    goalProgress: (name: string, have: ReactNode, target: ReactNode, percent: number): ReactNode[] => ['Für „', name, '“ hast du ', have, ' von ', target, ', also ', `${percent} %.`],
    goalMissing: (missing: ReactNode): ReactNode[] => ['Es fehlen noch ', missing, '.'],
    goalPerMonth: (amount: ReactNode, month: string): ReactNode[] => ['Bis ', month, ' sind das ', amount, ' im Monat.'],
    goalReached: (name: string) => `Dein Ziel „${name}“ ist erreicht.`,
    goalNoBalance: (name: string) => `Für „${name}“ fehlt noch der Kontostand.`,
    openGoal: 'Sparkonto öffnen',
    openGoals: 'Sparziele ansehen',
    /** "Kontostand am 1. Oktober": rebuilt from today's balance and the bookings since. */
    balanceAtOne: (account: string, day: string, amount: ReactNode): ReactNode[] => ['Am ', day, ' hattest du auf ', account, ' ', amount, '.'],
    balanceAtTotal: (day: string, amount: ReactNode, n: number): ReactNode[] => ['Am ', day, ' hattest du auf deinen ', String(n), ' Konten zusammen ', amount, '.'],
    balanceAtTooFar: (from: string | null) => (from
      ? `So weit zurück sieht Girovo nicht. Deine Umsätze beginnen am ${from}.`
      : 'So weit zurück sieht Girovo nicht.'),
    balanceAtSome: 'Bei manchen Konten reichen die Umsätze nicht so weit zurück.',
    /** "Wie viel schuldet mir Lea noch?": what Aufteilen asked for and what came. */
    owedOpenOne: (name: string, amount: ReactNode): ReactNode[] => [name, ' schuldet dir noch ', amount, '.'],
    owedOpenAll: (amount: ReactNode, n: number): ReactNode[] => (n === 1
      ? ['Eine Person schuldet dir noch ', amount, '.']
      : [String(n), ' Personen schulden dir zusammen noch ', amount, '.']),
    owedPaidOne: (name: string, amount: ReactNode): ReactNode[] => [name, ' hat dir schon ', amount, ' gezahlt.'],
    owedPaidAll: (amount: ReactNode): ReactNode[] => ['Zurückgezahlt sind schon ', amount, '.'],
    owedAllPaid: (name: string) => `${name} hat alles bezahlt.`,
    owedNobody: 'Niemand schuldet dir noch etwas.',
    owedNoRequests: 'Mit Aufteilen hast du noch nichts angefordert.',
    owedNoneFor: (name: string) => `Von „${name}“ hast du mit Aufteilen nichts angefordert.`,
    /** A request's row: the booking it came from, "seit 10. November". */
    owedSince: (day: string) => `seit ${day}`,
    owedOpenCount: (n: number) => `${n} offen`,
    owedRequest: 'Aufteilen',
    /** "Was ist noch im Lebensmittel-Budget?": this month against the Monatsbudgets (lib/ask-budgets.ts). */
    budgetNone: (category: string) => `Für ${category} hast du kein Budget.`,
    budgetNamedNone: (name: string) => `Ein Budget für „${name}“ gibt es nicht.`,
    budgetsNone: 'Du hast noch keine Budgets.',
    budgetNoData: 'Für diesen Monat sind noch keine Umsätze geladen.',
    budgetLeft: (category: string, budget: ReactNode, spent: ReactNode, rest: ReactNode): ReactNode[] =>
      ['Für ', category, ' hast du diesen Monat ', budget, ' eingeplant. Ausgegeben hast du ', spent, ', es bleiben ', rest, '.'],
    budgetPerDay: (amount: ReactNode): ReactNode[] => ['Das sind ', amount, ' am Tag bis zum Monatsende.'],
    budgetOver: (category: string, budget: ReactNode, spent: ReactNode, over: ReactNode): ReactNode[] =>
      ['Für ', category, ' hast du diesen Monat ', budget, ' eingeplant und schon ', spent, ' ausgegeben. Du bist ', over, ' drüber.'],
    budgetExact: (category: string, budget: ReactNode): ReactNode[] => ['Dein Budget für ', category, ' von ', budget, ' ist diesen Monat genau aufgebraucht.'],
    /** Not every day of the month is loaded: what was spent is a floor. */
    budgetFloor: (category: string, budget: ReactNode, spent: ReactNode): ReactNode[] =>
      ['Für ', category, ' hast du diesen Monat ', budget, ' eingeplant und mindestens ', spent, ' ausgegeben.'],
    budgetFloorNote: 'Es sind nicht alle Umsätze dieses Monats geladen.',
    budgetsAll: 'So stehen deine Budgets diesen Monat.',
    budgetsTight: (n: number) => (n === 1
      ? 'Ein Budget ist diesen Monat drüber oder fast aufgebraucht.'
      : `${n} Budgets sind diesen Monat drüber oder fast aufgebraucht.`),
    budgetsFine: 'Alle Budgets reichen diesen Monat noch.',
    budgetUsed: (percent: number) => `${percent} % verbraucht`,
    budgetIsOver: 'drüber',
    openBudget: 'Budget ansehen',
    openBudgets: 'Budgets ansehen',
    /** "Was kann ich bis Ende des Monats noch kündigen?": the "Kündbar bis" days of Verträge & Abos (lib/ask-contracts.ts). */
    cancelNoDates: 'Bei keinem Vertrag ist eine Kündigungsfrist eingetragen.',
    cancelNone: (day: string) => `Bis zum ${day} endet keine Kündigungsfrist.`,
    cancelNoneAhead: 'Gerade steht keine Kündigungsfrist an.',
    cancelNext: (name: string, day: string) => `Als Nächstes: ${name}, kündbar bis ${day}.`,
    cancelSome: (n: number, day: string) => (n === 1
      ? `Bis zum ${day} kannst du einen Vertrag kündigen.`
      : `Bis zum ${day} kannst du ${n} Verträge kündigen.`),
    cancelAhead: (n: number) => (n === 1
      ? 'Diesen Vertrag kannst du als Nächstes kündigen.'
      : `Diese ${n} Verträge kannst du als Nächstes kündigen.`),
    /** "Wann verlängert sich mein Handyvertrag?": its last day to cancel and its next payment. */
    renewalBy: (name: string, day: string) => `Kündigen kannst du ${name} bis zum ${day}, sonst verlängert sich der Vertrag.`,
    renewalToday: (name: string) => `Heute ist der letzte Tag, um ${name} zu kündigen.`,
    renewalUnknown: (name: string) => `Für ${name} kennt Girovo keine Kündigungsfrist.`,
    renewalNext: (day: string, amount: ReactNode): ReactNode[] => ['Die nächste Zahlung ist am ', day, ', ', amount, '.'],
  },
  /**
   * Girovo Next: what stands out, unasked (lib/ask-notes.ts), under the month
   * recap and at the head of a fresh conversation. At most three; a close each.
   */
  notes: {
    label: 'Hinweise',
    thisMonth: 'Diesen Monat',
    inMonth: (month: string) => `Im ${month}`,
    /** A payee (`at`) or a category, a whole two or three times its usual. */
    times: (when: string, name: string, times: number, at: boolean) =>
      `${when} ${times === 3 ? 'dreimal' : 'doppelt'} so viel ${at ? 'bei' : 'für'} ${name} wie sonst.`,
    more: (when: string, name: string, at: boolean, now: ReactNode, usual: ReactNode): ReactNode[] =>
      [when, ' deutlich mehr ', at ? 'bei ' : 'für ', name, ' als sonst: ', now, ' statt im Schnitt ', usual, '.'],
    newContract: (name: string, amount: ReactNode, per: string, approx: boolean): ReactNode[] =>
      ['Neu bei deinen Abos: ', name, ', ', approx ? 'etwa ' : '', amount, ' ', per, '.'],
    per: {
      weekly: 'in der Woche', monthly: 'im Monat', fourWeekly: 'alle vier Wochen', quarterly: 'im Quartal',
      halfyearly: 'im Halbjahr', yearly: 'im Jahr',
    },
    double: (amount: ReactNode, name: string, days: string): ReactNode[] =>
      ['Zweimal ', amount, ' an ', name, ' ', days, '. Prüf, ob das stimmt.'],
    oneDay: (day: string) => `am ${day}`,
    twoDays: (a: string, b: string) => `am ${a} und ${b}`,
    show: 'Umsätze zeigen',
    hide: 'Hinweis ausblenden',
    /** A Monatsbudget over in the month (`past`: a month that is over). */
    budgetOver: (when: string, category: string, over: ReactNode, past: boolean): ReactNode[] =>
      [when, past ? ' warst du beim Budget für ' : ' bist du beim Budget für ', category, ' ', over, ' drüber.'],
    /** …or nearly used up before the 20th. */
    budgetNear: (category: string, rest: ReactNode): ReactNode[] =>
      ['Dein Budget für ', category, ' ist fast aufgebraucht. Bis zum Monatsende bleiben noch ', rest, '.'],
    showBudget: 'Budget ansehen',
    /**
     * The desktop Übersicht's one line (components/overview/AiNoteLine.tsx): the
     * most pressing note in one short sentence, how many more, and its cross.
     */
    line: {
      more: (when: string, name: string, at: boolean) => `${when} deutlich mehr ${at ? 'bei' : 'für'} ${name} als sonst.`,
      newContract: (name: string, amount: ReactNode, per: string, approx: boolean): ReactNode[] =>
        ['Neues Abo: ', name, ', ', approx ? 'etwa ' : '', amount, ' ', per, '.'],
      double: (amount: ReactNode, name: string): ReactNode[] => ['Du hast zweimal ', amount, ' an ', name, ' gezahlt.'],
      budgetOver: (category: string, over: ReactNode): ReactNode[] => ['Beim Budget für ', category, ' bist du ', over, ' drüber.'],
      budgetNear: (category: string, rest: ReactNode): ReactNode[] =>
        ['Dein Budget für ', category, ' ist fast aufgebraucht, noch ', rest, '.'],
      /** The count beside the sentence, and what it says to a screen reader. */
      count: (n: number) => `+${n}`,
      countLabel: (n: number) => (n === 1 ? 'Noch ein Hinweis' : `Noch ${n} Hinweise`),
      hide: 'Hinweise ausblenden',
    },
  },
  /**
   * Girovo Next: what Girovo AI does for you after "Ja, bitte" (lib/ask-actions.ts,
   * components/insights/ask/ActionAnswers.tsx): a payee's category, a Sparziel,
   * a budget, a contract's reminder, a transfer filled in. The buttons "Ja, bitte"
   * and "Abbrechen" and "Abgebrochen" are `actions`'.
   */
  tasks: {
    fileNoName: 'Welchen Empfänger meinst du? Schreib etwa: Ordne Shell Mobilität zu.',
    fileNoCategory: (name: string) => `Zu welcher Kategorie soll ${name} kommen?`,
    fileNotFound: (name: string) => `„${name}“ findet Girovo nicht in deinen Umsätzen.`,
    fileHandFiled: (name: string) => `Die Umsätze von ${name} hast du selbst einsortiert. Daran ändert Girovo nichts.`,
    fileAsk: (n: number, name: string, category: string) => (n === 1
      ? `Der Umsatz von ${name} kommt zu ${category}, auch künftige.`
      : `Alle ${n} Umsätze von ${name} kommen zu ${category}, auch künftige.`),
    fileNames: (names: string) => `Dazu gehören: ${names}.`,
    fileSkipped: 'Was du selbst einsortiert hast, bleibt, wie es ist.',
    fileDone: (name: string, category: string) => `Erledigt, ${name} ist jetzt unter ${category}.`,
    fileAlready: (name: string, category: string) => `${name} ist schon unter ${category}.`,
    goalNoAmount: 'Wie viel willst du sparen? Schreib etwa: Sparziel über 500 € bis Juni.',
    goalNoAccount: 'Für ein Sparziel brauchst du ein Sparkonto.',
    goalAllTaken: 'Jedes deiner Sparkonten hat schon ein Ziel. Du kannst es beim Sparkonto ändern.',
    goalTooHigh: 'So hoch kann ein Sparziel nicht sein.',
    goalLocked: 'Sparziele lassen sich gerade nicht speichern.',
    goalName: 'Sparziel',
    goalAsk: (name: string, amount: ReactNode, month: string | null, account: string): ReactNode[] => [
      'Soll Girovo für ', account, ' das Sparziel „', name, '“ über ', amount, month ? ` bis ${month}` : '', ' anlegen?',
    ],
    goalDone: (name: string) => `Erledigt, dein Sparziel „${name}“ ist angelegt.`,
    budgetNoCategory: 'Für welche Kategorie? Schreib etwa: Budget für Lebensmittel 250 €.',
    budgetNotFor: (category: string) => `Für ${category} gibt es kein Budget.`,
    budgetTooHigh: 'So hoch kann ein Budget nicht sein.',
    budgetTooLow: 'So weit lässt sich das Budget nicht senken.',
    budgetAsk: (category: string, amount: ReactNode, before: ReactNode | null): ReactNode[] => (before
      ? ['Soll Girovo das Budget für ', category, ' von ', before, ' auf ', amount, ' im Monat ändern?']
      : ['Soll Girovo für ', category, ' ein Budget von ', amount, ' im Monat anlegen?']),
    budgetDone: (category: string, amount: ReactNode): ReactNode[] => ['Erledigt, ', category, ' hat jetzt ', amount, ' im Monat.'],
    budgetRemoveAsk: (category: string, amount: ReactNode): ReactNode[] => ['Soll Girovo das Budget für ', category, ' über ', amount, ' löschen?'],
    budgetRemoved: (category: string) => `Erledigt, das Budget für ${category} ist gelöscht.`,
    budgetNone: (category: string) => `Für ${category} ist kein Budget gesetzt.`,
    openBudgets: 'Budgets ansehen',
    remindNoName: 'Für welchen Vertrag? Schreib etwa: Erinner mich an die Kündigung von Spotify.',
    remindSeveral: (names: string) => `Dazu passen mehrere: ${names}. Nenn einen davon.`,
    remindPick: 'Dazu passen mehrere Verträge. Welchen meinst du?',
    remindUnknown: (name: string) => `Für ${name} kennt Girovo keine Kündigungsfrist.`,
    remindPast: 'Dieser Tag ist schon vorbei.',
    remindLead: { 7: 'eine Woche', 14: 'zwei Wochen', 30: 'einen Monat' } as Record<number, string>,
    remindAsk: (name: string, day: string, lead: string) => `Soll Girovo dich ${lead} vor dem ${day} an die Kündigung von ${name} erinnern?`,
    remindDone: (name: string, day: string) => `Erledigt, Girovo erinnert dich rechtzeitig vor dem ${day} an ${name}.`,
    remindAlready: (name: string, day: string, lead: string) => `Girovo erinnert dich schon ${lead} vor dem ${day} an ${name}.`,
    /** "Kündige mein Fitnessstudio": the letter, opened in Verträge & Abos' dialog (components/insights/CancelLetter.tsx). */
    letterNoName: 'Für welchen Vertrag? Schreib etwa: Kündige Netflix.',
    letterPick: 'Dazu passen mehrere Verträge. Für welchen ist das Schreiben?',
    letterReady: (name: string) => `Dein Kündigungsschreiben an ${name} ist fertig. Girovo schickt es nicht ab.`,
    letterOpen: 'Kündigungsschreiben öffnen',
    transferAsk: (name: string, amount: ReactNode | null): ReactNode[] => (amount
      ? ['Soll Girovo eine Überweisung an ', name, ' über ', amount, ' vorbereiten?']
      : ['Soll Girovo eine Überweisung an ', name, ' vorbereiten?']),
    transferPurpose: (purpose: string) => `Verwendungszweck: ${purpose}.`,
    transferNote: 'Du prüfst sie und gibst sie selbst frei.',
    transferOpen: 'Überweisung öffnen',
    transferNoName: 'An wen soll das Geld gehen? Das trägst du im Formular ein.',
    transferNoIban: (name: string) => `Für ${name} findet Girovo keine IBAN in deinen Umsätzen.`,
    transferSeveral: (name: string, names: string) => `Mehrere Empfänger heißen ${name}: ${names}.`,
    transferForm: 'Formular öffnen',
    transferOpened: 'Das Formular ist offen. Prüf alles und gib die Überweisung selbst frei.',
  },
};

export const en: typeof de = {
  title: 'Girovo AI',
  placeholder: 'How much went to Amazon?',
  ask: 'Ask',
  suggestions: ['Groceries last month', 'Largest expense this year', 'Eating out per month'],
  reading: 'Gemini Nano is reading the question …',
  failed: "Gemini Nano didn't answer just now. Try again in a moment.",
  notUnderstood: 'Gemini Nano didn’t understand that. Try something like “fuel in August”.',
  understood: 'Searched for',
  dir: { out: 'Spending', in: 'Income', all: 'Spending and income' },
  period: {
    all: 'all loaded transactions',
    today: 'today',
    days: (n) => `last ${n} days`,
    months: (n) => `last ${n} months`,
    since: (month) => `since ${month}`,
  },
  rankBy: { category: 'by category', payee: 'by payee' },
  versus: (period) => `against ${period}`,
  rankTitle: {
    category: {
      sum: { out: 'Most spent on', in: 'Most received as' },
      count: { out: 'Most often paid for', in: 'Most often received as' },
    },
    payee: {
      sum: { out: 'Most spent at', in: 'Most received from' },
      count: { out: 'Most often paid to', in: 'Most often received from' },
    },
  },
  more: 'more',
  less: 'less',
  same: 'Exactly the same',
  compareMissing: 'No transactions are loaded for one of the periods.',
  unsupported: {
    tag: 'Not supported',
    tooOld: (model, min) => `This needs Gemini Nano v${min}. This phone has ${model}.`,
    unnamed: (min) => `This needs Gemini Nano v${min}. It’s unclear which version this phone has.`,
    loading: 'Android is still downloading Gemini Nano. Then you can ask here.',
    systemUpdate: 'Gemini Nano needs a system update. Install the latest updates.',
    aicore: 'Gemini Nano needs an AICore update.',
    none: 'This phone doesn’t offer Gemini Nano.',
    hint: 'Updating AICore and Private Compute Services in the Play Store often helps.',
    update: 'Update AICore',
  },
  needsModel: {
    text: 'Girovo AI needs a model on this phone. You download it once.',
    open: 'Download model',
  },
  spent: 'Spent',
  received: 'Received',
  times: (n) => (n === 1 ? 'once' : `${n} times`),
  together: (amount) => [amount, ' in total'],
  bookings: (n) => (n === 1 ? '1 transaction' : `${n} transactions`),
  largestOut: 'Largest expense',
  largestIn: 'Largest payment in',
  last: (day) => `Last on ${day}`,
  approx: 'approx.',
  perMonth: 'a month',
  averageBasis: (n) => (n === 1 ? 'from 1 whole month' : `from ${n} whole months`),
  perYear: 'a year',
  last12: 'from the last 12 whole months',
  noWholeMonth: 'No whole month loaded yet. This is the total.',
  none: 'No matching transactions',
  noneHint: (range) => `None of the loaded transactions (${range}) match.`,
  span: (range) => `That covers ${range}.`,
  outside: 'No transactions are loaded for this period.',
  partial: (day) => `Only loaded from ${day}. There may have been more.`,
  atLeast: 'at least',
  show: 'Show transactions',
  desktop: {
    reading: 'Girovo is reading the question …',
    notUnderstood: 'Girovo didn’t understand that. Try something like “fuel in August”.',
  },
  thread: {
    title: 'Girovo AI',
    conversations: 'Conversations',
    newConversation: 'New conversation',
    noConversations: 'No conversations yet.',
    placeholder: 'Ask about your transactions',
    followUp: 'Ask a follow-up',
    send: 'Ask',
    empty: 'Ask something about your transactions. Girovo answers in full sentences.',
    emptyNamed: (name) => `Hi ${name}, what would you like to know? Girovo answers in full sentences.`,
    you: 'You:',
    girovo: 'Girovo:',
    mistakes: 'Girovo AI can make mistakes.',
    show: (n) => (n === 1 ? 'Show transaction' : `Show ${n} transactions`),
    copy: 'Copy answer',
    copied: 'Answer copied',
    notLoaded: 'Your transactions are still loading.',
    thinking: {
      starting: 'Girovo AI is starting',
      reading: 'Reading your question',
      writing: 'Writing the answer',
      seconds: (n) => `${n} s`,
    },
    deleteConversation: 'Delete conversation',
    deleteAll: 'Delete all conversations',
    helpChip: 'What can you do?',
    offTopic: 'Girovo can\u2019t help with that. Ask about your transactions, like \u201cWhat went to Rewe in October?\u201d',
    next: {
      monthBefore: (month) => `And in ${month}?`,
      perMonth: 'Per month',
      perYear: 'Per year',
      largest: 'Largest expense',
    },
    say: {
      when: {
        month: (month) => `In ${month}`,
        year: (year) => `In ${year}`,
        days: (n) => `In the last ${n} days`,
        months: (n) => `In the last ${n} months`,
        since: (month) => `Since ${month}`,
        today: 'Today',
        range: (range) => `Between ${range}`,
      },
      outCategory: (when, topic, amount, count, n) => [when ? `${when}, you` : 'You', ' spent ', amount, ' on ', topic, ...tailEn(count, n)],
      outName: (when, topic, amount, count, n) => [when ? `${when}, you` : 'You', ' spent ', amount, ' at ', topic, ...tailEn(count, n)],
      out: (when, amount, count, n) => [when ? `${when}, you` : 'You', ' spent ', amount, ...tailEn(count, n)],
      inCategory: (when, topic, amount, count, n) => [when ? `${when}, you` : 'You', ' received ', amount, ' as ', topic, ...tailEn(count, n)],
      inName: (when, topic, amount, count, n) => [when ? `${when}, you` : 'You', ' received ', amount, ' from ', topic, ...tailEn(count, n)],
      in: (when, amount, count, n) => [when ? `${when}, you` : 'You', ' received ', amount, ...tailEn(count, n)],
      plain: {
        outCategory: (when, topic, amount, count, n) => [when ? `${when}: ` : '', amount, ' on ', topic, ...plainTailEn(count, n)],
        outName: (when, topic, amount, count, n) => [when ? `${when}: ` : '', amount, ' at ', topic, ...plainTailEn(count, n)],
        out: (when, amount, count, n) => [when ? `${when}: ` : '', amount, ' spent', ...plainTailEn(count, n)],
        inCategory: (when, topic, amount, count, n) => [when ? `${when}: ` : '', amount, ' as ', topic, ...plainTailEn(count, n)],
        inName: (when, topic, amount, count, n) => [when ? `${when}: ` : '', amount, ' from ', topic, ...plainTailEn(count, n)],
        in: (when, amount, count, n) => [when ? `${when}: ` : '', amount, ' received', ...plainTailEn(count, n)],
      },
      before: {
        friendly: (month, diff, more) => (diff ? ['That is ', diff, more ? ' more' : ' less', ' than in ', month, '.'] : ['The same as in ', month, '.']),
        plain: (month, amount) => ['In ', month, ': ', amount, '.'],
      },
      top: {
        friendlyOut: (name, amount, day) => ['The largest single payment was ', amount, ' at ', name, ' on ', day, '.'],
        friendlyIn: (name, amount, day) => ['The largest payment in was ', amount, ' from ', name, ' on ', day, '.'],
        plain: (name, amount, day) => ['Largest transaction: ', amount, ', ', name, ', ', day, '.'],
      },
      both: (when, out, inn) => [when ? `${when}, you` : 'You', ' spent ', out, ' and received ', inn, '.'],
      count: (when, count, amount, topic) => (topic
        ? [when ? `${when}, at ` : 'At ', topic, ' it was ', count, ', ', amount, ' in total.']
        : [when ? `${when}, it was ` : 'It was ', count, ', ', amount, ' in total.']),
      average: (amount, basis) => ['On average that is about ', amount, ' a month, ', basis, '.'],
      averageYear: (amount, basis) => ['Over a year that is about ', amount, ', ', basis, '.'],
      averageLast12: (amount) => ['In the last 12 whole months it was ', amount, '.'],
      largestOut: (name, amount, day) => ['The largest expense was ', name, ' at ', amount, ' on ', day, '.'],
      largestIn: (name, amount, day) => ['The largest payment in was ', name, ' at ', amount, ' on ', day, '.'],
      last: (name, amount, day) => ['Last on ', day, ': ', name, ' at ', amount, '.'],
      compare: (a, aAmount, b, bAmount) => [a, ': ', aAmount, '. ', b, ': ', bAmount, '.'],
      diff: (amount, more) => ['That is ', amount, more ? ' more.' : ' less.'],
      same: 'Exactly the same.',
      rank: (title, name, amount) => [title, ' ', name, ': ', amount, '.'],
    },
  },
  welcome: {
    title: (name) => [name, ' is ready'],
    lead: 'Ask something about your transactions. Girovo works out every amount itself.',
    leadNamed: (name) => `Hi ${name}. Ask something about your transactions. Girovo works out every amount itself.`,
    examples: 'For example',
    fine: 'Girovo AI can make mistakes.',
    ask: 'Ask a question',
    skip: 'Skip',
    q: {
      payee: (month, name) => `How much went to ${name} in ${month}?`,
      cancelSoon: 'What can I cancel by the end of the month?',
      subscriptions: 'Which subscriptions do I have?',
      dining: (month) => `Where did I eat out in ${month}?`,
      fallbacks: ['Largest expense this year', 'Groceries last month', 'What do I spend the most on?'],
    },
  },
  recap: {
    title: (month) => `Your ${month}`,
    titleAll: (month) => `Your ${month}, all accounts`,
    spent: (amount, diff, more) => (diff
      ? ['You spent ', amount, ', ', diff, more ? ' more than the month before.' : ' less than the month before.']
      : ['You spent ', amount, '.']),
    top: (name, amount) => ['Most went to ', name, ': ', amount, '.'],
    more: 'Ask a follow-up',
    show: (name) => `Show ${name}`,
    hide: 'Hide recap',
    conversation: (month) => `Recap ${month}`,
  },
  actions: {
    contracts: (n, monthly) => (n === 1
      ? ['You have one contract or subscription, ', monthly, ' a month.']
      : ['You have ', String(n), ' contracts and subscriptions, ', monthly, ' a month in total.']),
    noContracts: 'Girovo hasn\u2019t found any contracts or subscriptions in your transactions yet.',
    openContracts: 'Open contracts & subscriptions',
    theme: { light: 'Light', dark: 'Dark', system: 'Same as the system' },
    readTheme: (value) => `Appearance: ${value}.`,
    readPrivacy: (hidden) => (hidden ? 'Amounts are hidden.' : 'Amounts are visible.'),
    readLanguage: (name) => `Language: ${name}.`,
    readIdle: (minutes) => `Girovo logs you out after ${minutes} minutes without input.`,
    askTheme: { light: 'Should Girovo switch to the light theme?', dark: 'Should Girovo switch to the dark theme?', system: 'Should Girovo follow the system\u2019s appearance?' },
    askPrivacy: (hide) => (hide ? 'Should Girovo hide all amounts?' : 'Should Girovo show the amounts again?'),
    askLanguage: (name) => `Should Girovo switch to ${name}?`,
    askRefresh: 'Should Girovo refresh all accounts?',
    refreshNote: 'May need an approval.',
    yes: 'Yes, please',
    no: 'Cancel',
    done: 'Done.',
    doneTheme: { light: 'Done, the light theme is on.', dark: 'Done, the dark theme is on.', system: 'Done, the appearance now follows the system.' },
    donePrivacy: (hidden) => (hidden ? 'Done, amounts are hidden.' : 'Done, amounts are visible again.'),
    doneLanguage: 'Done, Girovo is now in English.',
    refreshing: 'Girovo is refreshing all accounts.',
    cancelled: 'Cancelled, nothing changed.',
    already: 'That\u2019s already set.',
  },
  chips: {
    title: 'Read as',
    aria: (change, value) => `${change}, ${value}`,
    change: {
      topic: 'Change topic',
      dir: 'Change spending or income',
      period: 'Change period',
      against: 'Change comparison',
      rankBy: 'Order by place or category',
      metric: 'Order by amount or frequency',
      per: 'Per month or per year',
    },
    allCategories: 'all categories',
    removeName: (name) => `Remove \u201c${name}\u201d`,
    period: {
      thisMonth: 'this month',
      lastMonth: 'last month',
      thisYear: 'this year',
      lastYear: 'last year',
      all: 'everything',
    },
    rankBy: { payee: 'by place', category: 'by category' },
    metric: { sum: 'by amount', count: 'by frequency' },
    per: { month: 'per month', year: 'per year' },
  },
  explain: {
    question: 'What is this payment?',
    title: (name) => `${name}, explained`,
    noBooking: 'Open a transaction first and ask there.',
    kind: {
      lastschrift: (name, credit) => (credit ? `A direct debit from ${name}.` : `${name} collected this by direct debit.`),
      sepa: (name, credit) => (credit ? `A SEPA direct debit from ${name}.` : `${name} collected this by SEPA direct debit.`),
      karte: (name, credit) => (credit ? `A refund from ${name} to your card.` : `A card payment at ${name}.`),
      ueberweisung: (name, credit) => (credit ? `A transfer from ${name}.` : `A transfer to ${name}.`),
      echtzeit: (name, credit) => (credit ? `An instant transfer from ${name}.` : `An instant transfer to ${name}.`),
      dauerauftrag: (name, credit) => (credit ? `A standing order from ${name}.` : `A standing order to ${name}.`),
      gutschrift: (name, credit) => (credit ? `A credit from ${name}.` : `A payment to ${name}.`),
      gehalt: (name, credit) => (credit ? `Salary or pension from ${name}.` : `A payment to ${name}.`),
      bargeld: (_name, credit) => (credit ? 'A cash deposit.' : 'Cash from a cash machine.'),
      entgelt: (_name, credit) => (credit ? 'Your bank refunded a fee.' : 'A fee from your bank.'),
      zinsen: (_name, credit) => (credit ? 'Interest from your bank.' : 'Interest your bank charged.'),
      ruecklastschrift: (name, credit) => (credit ? `A direct debit from ${name} came back, the money is back.` : `A returned direct debit with ${name}.`),
      sonstige: (name, credit) => (credit ? `Money from ${name}.` : `A payment to ${name}.`),
    },
    purpose: (text) => `Payment reference: \u201c${text}\u201d`,
    repeats: (cadence) => `Comes ${cadence}, listed in your contracts & subscriptions.`,
    noContract: 'Girovo doesn\u2019t know this as a contract or subscription yet.',
    mandate: 'Mandate reference',
    creditorId: 'Creditor ID',
    open: 'Open transaction',
  },
  help: {
    intro: 'Here’s what you can ask Girovo AI. Tap a question to ask it.',
    shown: 3,
    groups: [
      {
        title: 'Spending and income',
        text: 'Totals, per month or year, comparisons, largest and latest payment, how often.',
        examples: ['Groceries last month', 'Eating out per month', 'How often did I get fuel this year?'],
      },
      {
        title: 'Lists',
        text: 'Where you went, who you pay, what takes the most money.',
        examples: ['Where did I eat out in October?', 'What do I spend the most on?', 'Show all payments to Amazon'],
      },
      {
        title: 'Balance',
        text: 'Now, on an earlier day, at the end of the month and whether you can afford something.',
        examples: ['How much money do I have?', 'Will it last until the end of the month?', 'Can I afford €800?'],
      },
      {
        title: 'Contracts & subscriptions',
        text: 'What runs, what you can cancel by when, what got more expensive.',
        examples: ['Which subscriptions do I have?', 'What can I cancel soon?', 'Which subscriptions got more expensive?'],
      },
      {
        title: 'Budgets and savings goals',
        text: 'What’s left in a budget, where it falls short, how far your goals are.',
        examples: ['Where am I over budget?', 'How much is left in the groceries budget?', 'How are my savings goals?'],
      },
      {
        title: 'Money from others',
        text: 'Who still owes you from Split and when your salary comes.',
        examples: ['Who still owes me money?', 'When does my salary come?'],
      },
      {
        title: 'Getting things done',
        text: 'File a payee, set a budget or savings goal, get reminded to cancel. Girovo does it only after your “Yes, please”. Girovo prepares transfers and cancellation letters, you send them yourself.',
        examples: ['Set a budget of €300 for eating out', 'Remind me before Netflix renews', 'Send Lea €20 for pizza'],
      },
      {
        title: 'Explaining',
        text: 'Open a transaction and tap “What is this payment?”',
        examples: [],
      },
    ],
    how: 'Girovo works out every amount itself, from your transactions.',
    style: 'Tone, length and name:',
    styleLink: 'Settings → Girovo AI',
    more: 'Show more',
    less: 'Show less',
  },
  list: {
    rank: {
      dining: (when, n, first, often) => (n === 1
        ? `${when ? `${when}, you` : 'You'} only ate at ${first}.`
        : `${when ? `${when}, you` : 'You'} ate at ${n} restaurants, ${often ? 'most often at' : 'the most went to'} ${first}.`),
      shops: (when, n, first, often) => (n === 1
        ? `${when ? `${when}, you` : 'You'} only shopped at ${first}.`
        : `${when ? `${when}, you` : 'You'} shopped at ${n} stores, ${often ? 'most often at' : 'the most went to'} ${first}.`),
      payeeOut: (when, n, first, often) => (n === 1
        ? `${when ? `${when}, you` : 'You'} only paid ${first}.`
        : `${when ? `${when}, you` : 'You'} paid ${n} payees, ${often ? 'most often' : 'the most went to'} ${first}.`),
      payeeIn: (when, n, first, often) => (n === 1
        ? `${when ? `${when}, you` : 'You'} only got money from ${first}.`
        : `${when ? `${when}, you` : 'You'} got money from ${n} senders, ${often ? 'most often' : 'the most'} from ${first}.`),
      categoryOut: (when, n, first, often) => (n === 1
        ? `${when ? `${when}, you` : 'You'} only spent on ${first}.`
        : `${when ? `${when}, you` : 'You'} spent in ${n} categories, ${often ? 'most often' : 'the most'} on ${first}.`),
      categoryIn: (when, n, first, often) => (n === 1
        ? `${when ? `${when}, you` : 'You'} only got money as ${first}.`
        : `${when ? `${when}, you` : 'You'} got money in ${n} categories, ${often ? 'most often' : 'the most'} as ${first}.`),
    },
    showAll: (n) => `Show all ${n}`,
    showLess: 'Show fewer',
    withName: (when, count, topic, amount) => [
      when ? `${when}, you had ` : 'You have ', count, ' with ', topic, ...(amount ? [', ', amount, ' in total'] : []), '.',
    ],
    withCategory: (when, count, topic, amount, income) => [
      when ? `${when}, you had ` : 'You have ', count, income ? ' as ' : ' for ', topic, ...(amount ? [', ', amount, ' in total'] : []), '.',
    ],
    plain: (when, count, amount) => [
      when ? `${when}, you had ` : 'You have ', count, ...(amount ? [', ', amount, ' in total'] : []), '.',
    ],
    newest: (n) => `The ${n} newest`,
  },
  facts: {
    noAccounts: 'No accounts are loaded yet.',
    balanceOne: (account, amount) => ['You have ', amount, ' in ', account, '.'],
    balanceTotal: (amount, n) => ['You have ', amount, ' across your ', String(n), ' accounts.'],
    balanceOpen: 'Not all balances are in yet.',
    balanceWithout: (names) => `Not counted: ${names}.`,
    balanceKept: 'Some balances aren’t from today.',
    openAccounts: 'Open accounts',
    monthEnd: (month, amount, account) => (account
      ? ['At the end of ', month, ', ', account, ' will likely be at about ', amount, '.']
      : ['At the end of ', month, ', you’ll likely have about ', amount, '.']),
    monthEndFine: 'So it lasts until the end of the month.',
    monthEndZero: (day) => `On ${day} the account could go below zero.`,
    monthEndDip: (day) => `On ${day} the account could briefly go below zero before money comes in again.`,
    monthEndLimit: (day) => `On ${day} your overdraft might not be enough.`,
    noForecast: 'A forecast needs today’s balance first.',
    staleForecast: 'The balance isn’t from today. Refresh your account first.',
    noGiro: 'A forecast needs a current account.',
    forecastPlus: 'The forecast comes with Girovo Plus.',
    openForecast: 'See forecast',
    affordFits: (amount, left, day) => (day
      ? ['That fits. After ', amount, ' you’d still have about ', left, ' on your tightest day, ', day, '.']
      : ['That fits. After ', amount, ' you’d still have about ', left, '.']),
    affordTight: (amount, left, day) => (day
      ? ['That’s tight. After ', amount, ' you’d have only about ', left, ' left on your tightest day, ', day, '.']
      : ['That’s tight. After ', amount, ' you’d have only about ', left, ' left.']),
    affordShort: (amount, under, day) => (day
      ? ['That doesn’t fit. With ', amount, ' you’d be about ', under, ' below zero on ', day, '.']
      : ['That doesn’t fit. With ', amount, ' you’d be about ', under, ' below zero.']),
    affordDispo: (amount, under, day) => (day
      ? ['That only fits with your overdraft. With ', amount, ' you’d be about ', under, ' below zero on ', day, '.']
      : ['That only fits with your overdraft. With ', amount, ' you’d be about ', under, ' below zero.']),
    affordOverDispo: (amount, over, day) => (day
      ? ['That doesn’t fit, not even with your overdraft. With ', amount, ' you’d be about ', over, ' past it on ', day, '.']
      : ['That doesn’t fit, not even with your overdraft. With ', amount, ' you’d be about ', over, ' past it.']),
    affordAlready: 'The account could go below zero even without it.',
    affordBasis: (account, month, usual) => (usual
      ? `Counted: ${account}, the payments due by the end of ${month} and your usual spending.`
      : `Counted: ${account} and the payments due by the end of ${month}.`),
    affordAsk: 'How much is it? For example: “Can I afford €300?”',
    affordThisMonthOnly: (month) => `Girovo only looks ahead to the end of ${month}.`,
    contractYear: (name, year, month) => [name, ' costs you ', year, ' a year, that’s ', month, ' a month.'],
    contractRose: (month, delta) => ['Since ', month, ' you pay ', delta, ' more.'],
    contractMore: (names) => `Also matching: ${names}.`,
    contractNone: (name) => `“${name}” isn’t among your contracts & subscriptions.`,
    contractsYear: (year, n) => (n === 1
      ? ['Your contract costs you ', year, ' a year.']
      : ['Your ', String(n), ' contracts and subscriptions cost you ', year, ' a year in total.']),
    risesNone: 'None of your subscriptions got more expensive in the last year.',
    riseOne: (name, month, delta, year) => [name, ' costs ', delta, ' more since ', month, ', that’s ', year, ' a year.'],
    risesMany: (n, year) => [String(n), ' contracts got more expensive, ', year, ' more a year in total.'],
    riseSince: (month) => `since ${month}`,
    salaryNext: (name, day, amount, approx) => [
      'Your salary from ', name, day ? ` should arrive on ${day}, ` : ' should arrive today, ', approx ? 'about ' : '', amount, '.',
    ],
    salaryLate: (name, day) => `Your salary from ${name} was expected on ${day} and hasn’t arrived yet.`,
    salaryDue: (name, day) => `Your salary from ${name} was expected on ${day} and should arrive soon.`,
    noSalary: 'Girovo hasn’t found a regular salary in your transactions yet.',
    owedNoRecord: 'Girovo doesn’t keep track of what you request with Split.',
    owedLast: (name, amount, day) => ['The last money from “', name, '” was ', amount, ' on ', day, '.'],
    owedNothing: (name) => `No money from “${name}” in the loaded transactions.`,
    owedShow: (name) => `Show transactions from ${name}`,
    goalPlus: 'Savings goals come with Girovo Plus.',
    noGoals: 'You don’t have a savings goal yet. Set one on a savings account.',
    goalNotFound: (name) => `There’s no savings goal called “${name}”.`,
    goalProgress: (name, have, target, percent) => ['For “', name, '” you have ', have, ' of ', target, ', that’s ', `${percent}%.`],
    goalMissing: (missing) => [missing, ' still to go.'],
    goalPerMonth: (amount, month) => ['That’s ', amount, ' a month until ', month, '.'],
    goalReached: (name) => `You reached your goal “${name}”.`,
    goalNoBalance: (name) => `The balance for “${name}” isn’t in yet.`,
    openGoal: 'Open savings account',
    openGoals: 'See savings goals',
    balanceAtOne: (account, day, amount) => ['On ', day, ' you had ', amount, ' in ', account, '.'],
    balanceAtTotal: (day, amount, n) => ['On ', day, ' you had ', amount, ' across your ', String(n), ' accounts.'],
    balanceAtTooFar: (from) => (from
      ? `Girovo can’t see that far back. Your transactions start on ${from}.`
      : 'Girovo can’t see that far back.'),
    balanceAtSome: 'For some accounts the transactions don’t go back that far.',
    owedOpenOne: (name, amount) => [name, ' still owes you ', amount, '.'],
    owedOpenAll: (amount, n) => (n === 1
      ? ['One person still owes you ', amount, '.']
      : [String(n), ' people still owe you ', amount, ' in total.']),
    owedPaidOne: (name, amount) => [name, ' has already paid you ', amount, '.'],
    owedPaidAll: (amount) => [amount, ' has already been paid back.'],
    owedAllPaid: (name) => `${name} has paid everything.`,
    owedNobody: 'Nobody owes you anything.',
    owedNoRequests: 'You haven’t requested anything with Split yet.',
    owedNoneFor: (name) => `You haven’t requested anything from “${name}” with Split.`,
    owedSince: (day) => `since ${day}`,
    owedOpenCount: (n) => `${n} open`,
    owedRequest: 'Split',
    budgetNone: (category) => `You don’t have a budget for ${category}.`,
    budgetNamedNone: (name) => `There’s no budget for “${name}”.`,
    budgetsNone: 'You don’t have any budgets yet.',
    budgetNoData: 'No transactions are loaded for this month yet.',
    budgetLeft: (category, budget, spent, rest) =>
      ['Your ', category, ' budget this month is ', budget, '. You’ve spent ', spent, ', so ', rest, ' is left.'],
    budgetPerDay: (amount) => ['That’s ', amount, ' a day until the end of the month.'],
    budgetOver: (category, budget, spent, over) =>
      ['Your ', category, ' budget this month is ', budget, ' and you’ve already spent ', spent, '. You’re ', over, ' over.'],
    budgetExact: (category, budget) => ['Your ', category, ' budget of ', budget, ' is used up exactly this month.'],
    budgetFloor: (category, budget, spent) => ['Your ', category, ' budget this month is ', budget, ' and you’ve spent at least ', spent, '.'],
    budgetFloorNote: 'Not all of this month’s transactions are loaded.',
    budgetsAll: 'Here’s how your budgets stand this month.',
    budgetsTight: (n) => (n === 1
      ? 'One budget is over or almost used up this month.'
      : `${n} budgets are over or almost used up this month.`),
    budgetsFine: 'All your budgets still hold this month.',
    budgetUsed: (percent) => `${percent}% used`,
    budgetIsOver: 'over',
    openBudget: 'See budget',
    openBudgets: 'See budgets',
    cancelNoDates: 'None of your contracts has a notice period set.',
    cancelNone: (day) => `No notice period ends by ${day}.`,
    cancelNoneAhead: 'No notice period is coming up.',
    cancelNext: (name, day) => `Next up: ${name}, cancel by ${day}.`,
    cancelSome: (n, day) => (n === 1
      ? `You can cancel one contract by ${day}.`
      : `You can cancel ${n} contracts by ${day}.`),
    cancelAhead: (n) => (n === 1
      ? 'This is the next contract you can cancel.'
      : `These ${n} contracts are the next you can cancel.`),
    renewalBy: (name, day) => `You can cancel ${name} until ${day}, otherwise the contract renews.`,
    renewalToday: (name) => `Today is the last day to cancel ${name}.`,
    renewalUnknown: (name) => `Girovo doesn’t know the notice period for ${name}.`,
    renewalNext: (day, amount) => ['The next payment is on ', day, ', ', amount, '.'],
  },
  notes: {
    label: 'Notes',
    thisMonth: 'This month',
    inMonth: (month) => `In ${month}`,
    times: (when, name, times, at) => `${when}, ${times === 3 ? 'three times' : 'twice'} as much ${at ? 'at' : 'on'} ${name} as usual.`,
    more: (when, name, at, now, usual) => [when, ', much more ', at ? 'at ' : 'on ', name, ' than usual: ', now, ' instead of ', usual, ' on average.'],
    newContract: (name, amount, per, approx) => ['New in your subscriptions: ', name, ', ', approx ? 'about ' : '', amount, ' ', per, '.'],
    per: {
      weekly: 'a week', monthly: 'a month', fourWeekly: 'every four weeks', quarterly: 'a quarter',
      halfyearly: 'every six months', yearly: 'a year',
    },
    double: (amount, name, days) => ['Twice ', amount, ' to ', name, ' ', days, '. Check that this is right.'],
    oneDay: (day) => `on ${day}`,
    twoDays: (a, b) => `on ${a} and ${b}`,
    show: 'Show transactions',
    hide: 'Hide note',
    budgetOver: (when, category, over, past) => [when, past ? ', you went ' : ', you’re ', over, ' over your ', category, ' budget.'],
    budgetNear: (category, rest) => ['Your ', category, ' budget is almost used up. ', rest, ' is left until the end of the month.'],
    showBudget: 'See budget',
    line: {
      more: (when, name, at) => `${when}, much more ${at ? 'at' : 'on'} ${name} than usual.`,
      newContract: (name, amount, per, approx) => ['New subscription: ', name, ', ', approx ? 'about ' : '', amount, ' ', per, '.'],
      double: (amount, name) => ['You paid ', amount, ' to ', name, ' twice.'],
      budgetOver: (category, over) => ['You’re ', over, ' over your ', category, ' budget.'],
      budgetNear: (category, rest) => ['Your ', category, ' budget is almost used up, ', rest, ' left.'],
      count: (n) => `+${n}`,
      countLabel: (n) => (n === 1 ? 'One more note' : `${n} more notes`),
      hide: 'Hide notes',
    },
  },
  tasks: {
    fileNoName: 'Which payee do you mean? Try: file Shell under transport.',
    fileNoCategory: (name) => `Which category should ${name} go to?`,
    fileNotFound: (name) => `Girovo can’t find “${name}” in your transactions.`,
    fileHandFiled: (name) => `You sorted the transactions from ${name} yourself. Girovo leaves them as they are.`,
    fileAsk: (n, name, category) => (n === 1
      ? `The transaction from ${name} goes to ${category}, and future ones too.`
      : `All ${n} transactions from ${name} go to ${category}, and future ones too.`),
    fileNames: (names) => `That covers: ${names}.`,
    fileSkipped: 'What you sorted yourself stays as it is.',
    fileDone: (name, category) => `Done, ${name} is now under ${category}.`,
    fileAlready: (name, category) => `${name} is already under ${category}.`,
    goalNoAmount: 'How much do you want to save? Try: savings goal of 500 € by June.',
    goalNoAccount: 'You need a savings account for a savings goal.',
    goalAllTaken: 'Each of your savings accounts already has a goal. You can change it at the account.',
    goalTooHigh: 'A savings goal can’t be that high.',
    goalLocked: 'Savings goals can’t be saved right now.',
    goalName: 'Savings goal',
    goalAsk: (name, amount, month, account) => [
      'Should Girovo set up the savings goal “', name, '” of ', amount, month ? ` by ${month}` : '', ' for ', account, '?',
    ],
    goalDone: (name) => `Done, your savings goal “${name}” is set up.`,
    budgetNoCategory: 'Which category? Try: groceries budget 250 €.',
    budgetNotFor: (category) => `${category} can’t have a budget.`,
    budgetTooHigh: 'A budget can’t be that high.',
    budgetTooLow: 'The budget can’t go that low.',
    budgetAsk: (category, amount, before) => (before
      ? ['Should Girovo change the budget for ', category, ' from ', before, ' to ', amount, ' a month?']
      : ['Should Girovo set a budget of ', amount, ' a month for ', category, '?']),
    budgetDone: (category, amount) => ['Done, ', category, ' now has ', amount, ' a month.'],
    budgetRemoveAsk: (category, amount) => ['Should Girovo delete the budget of ', amount, ' for ', category, '?'],
    budgetRemoved: (category) => `Done, the budget for ${category} is deleted.`,
    budgetNone: (category) => `${category} has no budget.`,
    openBudgets: 'View budgets',
    remindNoName: 'Which contract? Try: remind me before Spotify renews.',
    remindSeveral: (names) => `Several match: ${names}. Name one of them.`,
    remindPick: 'Several contracts match. Which one do you mean?',
    remindUnknown: (name) => `Girovo doesn’t know the notice period for ${name}.`,
    remindPast: 'That day has already passed.',
    remindLead: { 7: 'a week', 14: 'two weeks', 30: 'a month' },
    remindAsk: (name, day, lead) => `Should Girovo remind you ${lead} before ${day} to cancel ${name}?`,
    remindDone: (name, day) => `Done, Girovo will remind you about ${name} in good time before ${day}.`,
    remindAlready: (name, day, lead) => `Girovo already reminds you about ${name} ${lead} before ${day}.`,
    letterNoName: 'Which contract? Try: cancel Netflix.',
    letterPick: 'Several contracts match. Which one is the letter for?',
    letterReady: (name) => `Your cancellation letter to ${name} is ready. Girovo doesn’t send it.`,
    letterOpen: 'Open cancellation letter',
    transferAsk: (name, amount) => (amount
      ? ['Should Girovo prepare a transfer of ', amount, ' to ', name, '?']
      : ['Should Girovo prepare a transfer to ', name, '?']),
    transferPurpose: (purpose) => `Reference: ${purpose}.`,
    transferNote: 'You check it and approve it yourself.',
    transferOpen: 'Open transfer',
    transferNoName: 'Who should the money go to? You fill that in on the form.',
    transferNoIban: (name) => `Girovo can’t find an IBAN for ${name} in your transactions.`,
    transferSeveral: (name, names) => `Several recipients are called ${name}: ${names}.`,
    transferForm: 'Open form',
    transferOpened: 'The form is open. Check everything and approve the transfer yourself.',
  },
};
