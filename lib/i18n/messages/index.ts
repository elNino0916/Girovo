// Every text of the interface, by area, in each language.
//
// One file per area, German and English side by side: a text is added to
// both at once, and English is typed against German, so a key that one
// language lacks — or a placeholder it forgot — fails the type check instead
// of showing up blank. See lib/i18n/README.md for how to write them.

import * as android from './android.ts';
import * as api from './api.ts';
import * as ask from './ask.ts';
import * as plus from './plus.ts';
import * as profile from './profile.ts';
import * as auth from './auth.ts';
import * as background from './background.ts';
import * as backup from './backup.ts';
import * as budgets from './budgets.ts';
import * as banks from './banks.ts';
import * as categories from './categories.ts';
import * as common from './common.ts';
import * as depot from './depot.ts';
import * as docs from './docs.ts';
import * as format from './format.ts';
import * as glance from './glance.ts';
import * as history from './history.ts';
import * as insights from './insights.ts';
import * as orders from './orders.ts';
import * as mailbox from './mailbox.ts';
import * as provider from './provider.ts';
import * as returns from './returns.ts';
import * as session from './session.ts';
import * as settings from './settings.ts';
import * as shell from './shell.ts';
import * as source from './source.ts';
import * as sync from './sync.ts';
import * as tax from './tax.ts';
import * as transactions from './transactions.ts';
import * as transfer from './transfer.ts';
import type { Locale } from '../locale.ts';
import { IS_ANDROID, IS_IOS } from '../../platform.ts';
import { OFFICIAL, SOURCE_NAME } from '../../edition.ts';
import { forIphone, iphoneWords } from './ios.ts';
import { onPhone } from './phone.ts';
import { renamed } from './source-name.ts';

export const deTexts = {
  common: common.de,
  format: format.de,
  categories: categories.de,
  session: session.de,
  settings: settings.de,
  auth: auth.de,
  transfer: transfer.de,
  orders: orders.de,
  returns: returns.de,
  mailbox: mailbox.de,
  transactions: transactions.de,
  insights: insights.de,
  budgets: budgets.de,
  shell: shell.de,
  provider: provider.de,
  banks: banks.de,
  history: history.de,
  android: android.de,
  depot: depot.de,
  docs: docs.de,
  tax: tax.de,
  backup: backup.de,
  background: background.de,
  sync: sync.de,
  ask: ask.de,
  plus: plus.de,
  api: api.de,
  profile: profile.de,
  glance: glance.de,
};

type Texts = typeof deTexts;

export const enTexts: Texts = {
  common: common.en,
  format: format.en,
  categories: categories.en,
  session: session.en,
  settings: settings.en,
  auth: auth.en,
  transfer: transfer.en,
  orders: orders.en,
  returns: returns.en,
  mailbox: mailbox.en,
  transactions: transactions.en,
  insights: insights.en,
  budgets: budgets.en,
  shell: shell.en,
  provider: provider.en,
  banks: banks.en,
  history: history.en,
  android: android.en,
  depot: depot.en,
  docs: docs.en,
  tax: tax.en,
  backup: backup.en,
  background: background.en,
  sync: sync.en,
  ask: ask.en,
  plus: plus.en,
  api: api.en,
  profile: profile.en,
  glance: glance.en,
};

// The iPhone says Face ID where Android says Fingerabdruck (ios.ts).
const deHere = IS_IOS ? forIphone(deTexts, 'de') : deTexts;
const enHere = IS_IOS ? forIphone(enTexts, 'en') : enTexts;

/** What a source build says about itself stays as written: it names Girovo to say it is not Girovo. */
const de = { ...(OFFICIAL ? deHere : renamed(deHere, SOURCE_NAME)), source: source.de };

export type Messages = typeof de;

const en: Messages = { ...(OFFICIAL ? enHere : renamed(enHere, SOURCE_NAME)), source: source.en };

// The Android app says "Telefon" where the desktop says "Rechner" (phone.ts), the iPhone app "iPhone" (ios.ts).
const phoneWords = IS_IOS
  ? (m: Messages, locale: Locale) => iphoneWords(onPhone(m, locale))
  : (m: Messages, locale: Locale) => onPhone(m, locale);
export const MESSAGES: Record<Locale, Messages> = IS_ANDROID
  ? { de: phoneWords(de, 'de'), en: phoneWords(en, 'en') }
  : { de, en };
