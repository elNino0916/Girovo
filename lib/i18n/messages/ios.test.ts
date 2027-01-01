import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deTexts, enTexts } from './index.ts';
import { forIphone, iphoneWords, overridesOf, strays } from './ios.ts';
import { onPhone } from './phone.ts';

/** Every text in `value` with its place, functions called with a stand-in for each value. */
function texts(value: unknown, path = '', out: [string, string][] = []): [string, string][] {
  if (typeof value === 'string') out.push([path, value]);
  else if (typeof value === 'function') {
    try {
      texts((value as (...a: unknown[]) => unknown)('X', 'Y', 'Z'), `${path}()`, out);
      texts((value as (...a: unknown[]) => unknown)(true), `${path}(true)`, out);
      texts((value as (...a: unknown[]) => unknown)(false), `${path}(false)`, out);
    } catch { /* a formatter that needs real values: its words are checked elsewhere */ }
  } else if (Array.isArray(value)) value.forEach((v, i) => texts(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => texts(v, path ? `${path}.${k}` : k, out));
  return out;
}

const iphone = {
  de: iphoneWords(onPhone(forIphone(deTexts, 'de'), 'de')),
  en: iphoneWords(onPhone(forIphone(enTexts, 'en'), 'en')),
};

test('the iPhone app names no part of Android', () => {
  for (const locale of ['de', 'en'] as const) {
    const left = texts(iphone[locale]).filter(([path, s]) =>
      // A certificate's fingerprint is no finger, and Windows Hello's texts are the desktop's.
      !/sha256|thumbprint|\.hello/i.test(path) && /Android|Google Play|Play Store|AICore|Gemini|Fingerabdruck|fingerprint|\bRoot\b|GrapheneOS/i.test(s));
    assert.deepEqual(left, [], locale);
  }
});

test('every text laid over is one the app has', () => {
  assert.deepEqual(strays(deTexts, overridesOf('de')), []);
  assert.deepEqual(strays(enTexts, overridesOf('en')), []);
});

test('the phone is an iPhone, in both languages', () => {
  assert.equal(iphone.de.session.thisComputer, 'Auf diesem iPhone');
  assert.equal(iphone.en.session.thisComputer, 'On this iPhone');
  assert.match(iphone.de.session.forgetDialog.description('die Bank'), /dieses iPhone kennt\. Bei der nächsten Anmeldung gilt es/);
  assert.match(iphone.de.provider.bank.insecure, /dieses iPhones\./);
  assert.equal(iphone.de.android.biometric.label, 'Mit Face ID anmelden');
});
