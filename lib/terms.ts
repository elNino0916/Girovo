'use client';

// The terms of use (girovo.de/nutzungsbedingungen, girovo-website
// pages/terms.vue): agreed to once, at the first start, before a bank is
// chosen — and once more by a copy that was in use before there were any
// (owner, 2026-11-10), which is the same case: nothing stored yet.
//
// What is stored is the version agreed to. A newer one asks again: from the
// build (TERMS_VERSION), or from girovo.de's terms.json, asked at every
// launch (checkTerms). Do that only for a change people must agree to (§ 14 of
// the terms), together with the date on the website's page.
//
// A change found while the login is up waits for the next one, so the form
// never goes away under someone's hands. Without an answer the last known
// date counts: nobody is locked out by a website that is down.
//
// A preference like the theme (lib/client-api.ts `store`): per device, gone
// with "Girovo zurücksetzen", never in the vault or a backup.

import { useSyncExternalStore } from 'react';
import { get, store } from './client-api';
import { readTermsVersion, requiredTerms, termsState } from './terms-version';

export const TERMS_KEY = 'fints.terms';
/** girovo.de's date as it last answered. */
const KNOWN_KEY = 'fints.termsKnown';

type TermsState = ReturnType<typeof termsState>;

const listeners = new Set<() => void>();
/** The design preview's answer in place of the stored one (app/design-preview). */
let preview: TermsState | null = null;
let cached: TermsState | undefined;
let asked = false;

function read(): TermsState {
  if (preview !== null) return preview;
  if (cached === undefined) cached = termsState(store.get(TERMS_KEY), store.get(KNOWN_KEY), Date.now());
  return cached;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const tell = () => {
  for (const listener of listeners) listener();
};

/** How this copy stands to the current terms. Null on the server and until the page knows. */
export function useTermsState(): TermsState | null {
  return useSyncExternalStore<TermsState | null>(subscribe, read, () => null);
}

/** The yes: stored, and every screen that waited for it goes on. */
export function acceptTerms(): void {
  store.set(TERMS_KEY, requiredTerms(store.get(KNOWN_KEY), Date.now()));
  cached = 'agreed';
  if (preview !== null) preview = 'agreed';
  tell();
}

/** Past the login: the next one looks at what is stored again, with what girovo.de said since. */
export function rereadTermsAtNextLogin(): void {
  cached = undefined;
}

/** Asks girovo.de for the terms' date, once per launch. */
export async function checkTerms(): Promise<void> {
  if (asked) return;
  asked = true;
  const answer = await get<{ version: string | null }>('/api/terms-version').catch(() => null);
  const version = readTermsVersion(answer?.version, Date.now());
  if (version) store.set(KNOWN_KEY, version);
}

/** The design preview: agreed (its screens are past this step) or asked. Null: as stored. */
export function setTermsPreview(state: TermsState | null): void {
  if (preview === state) return;
  preview = state;
  tell();
}
