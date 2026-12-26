// A source build is not Girovo (docs/source-builds.md), so its texts do not
// call it that: one pass over all of them puts its own name in, the way
// phone.ts puts in the phone's words. "girovo.de" stays, it is an address.
//
// What a text is given stays as it came: a payee called "Girovo GmbH" is the
// bank's data and is never renamed.

const NAME = /Girovo/g;
/** Stands for "Girovo" in a given value while the text around it is renamed. A private-use character no text has. */
const GIVEN = '\uE000';

function rename(value: unknown, name: string): unknown {
  if (typeof value === 'string') return value.replace(NAME, name).replaceAll(GIVEN, 'Girovo');
  if (typeof value === 'function') {
    const fn = value as (...args: unknown[]) => unknown;
    return (...args: unknown[]) => rename(
      fn(...args.map((a) => (typeof a === 'string' ? a.replace(NAME, GIVEN) : a))),
      name,
    );
  }
  if (Array.isArray(value)) return value.map((part) => rename(part, name));
  // Plain groups of texts only: a rendered element is left as it is.
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && !('$$typeof' in value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rename(v, name)]));
  }
  return value;
}

/** Every text of `messages`, with `name` where Girovo spoke of itself. */
export function renamed<T>(messages: T, name: string): T {
  return rename(messages, name) as T;
}
