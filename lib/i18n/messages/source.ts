// A build somebody made from the source (lib/edition.ts OFFICIAL,
// docs/source-builds.md): what it says about itself. The only place where
// such a build speaks of Girovo by name, to say that it is not Girovo:
// everywhere else source-name.ts puts its own name instead.
//
// Read by the person who built it, so config.json and "Build" are fine here.

import type { ReactNode } from 'react';

export const de = {
  /** On the login, in Über … and on every printed document. */
  label: 'Selbst gebaut. Kein\u00a0offizielles Girovo.',
  /** The login of a build without a FinTS product ID of its own (components/auth/NeedsProductId.tsx). */
  needsId: {
    title: 'Dir fehlt eine Produkt-ID',
    text: 'Banken nehmen nur registrierte Programme an. Ein eigener Build braucht deshalb eine eigene FinTS-Produkt-ID.',
    steps: (file: ReactNode, field: ReactNode): ReactNode[][] => [
      ['Beantrage die ID kostenlos bei der Deutschen Kreditwirtschaft.'],
      ['Trag sie in ', file, ' bei ', field, ' ein.'],
      ['Baue die App neu.'],
    ],
    request: 'Produkt-ID beantragen',
  },
  /** The server's answer to a login all the same. */
  noId: 'Dieser Build hat keine eigene FinTS-Produkt-ID. Damit ist keine Anmeldung bei einer Bank möglich.',
};

export const en: typeof de = {
  label: 'Built from source. Not\u00a0an official Girovo.',
  needsId: {
    title: 'You need a product ID',
    text: 'Banks only accept registered programs. A build of your own needs its own FinTS product ID.',
    steps: (file, field) => [
      ['Request the ID from Deutsche Kreditwirtschaft. It is free.'],
      ['Enter it in ', file, ' as ', field, '.'],
      ['Build the app again.'],
    ],
    request: 'Request a product ID',
  },
  noId: 'This build has no FinTS product ID of its own, so it cannot log in to a bank.',
};
