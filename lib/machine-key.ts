// A PIN's key, bound to this computer.
//
// The vault, the Umsätze kept, the documents, the remembered device and what
// sync keeps beside the vault are sealed under scrypt(PIN) (lib/crypto-box.ts).
// A bank PIN is five or six digits: whoever copies the data folder tries them
// all in minutes, and has the PIN with the data. So where the app has a
// secret of this computer's user account (the desktop shell's, kept by DPAPI
// or the keyring: src-tauri/src/secret.rs), the key is the PIN's key and that
// secret together, as the profile's locks and the kept PINs already are
// (lib/profile.ts, lib/linked-unlock.ts). A copy of the folder then opens
// with no PIN at all.
//
// The server is told the secret once, before it answers anything
// (desktop/server/entry.ts). Where there is none (the phone, a Linux desktop
// without a keyring, the dev server) everything is sealed as before.
//
// A bound box says so in its envelope ("m": 1), so reading needs no guess:
//   - no mark: sealed under the PIN's key alone (an older build, or no
//     secret then). It opens as it always did and is sealed again, bound,
//     by whoever opened it (needsBinding).
//   - marked, and no secret this run (a keyring that did not answer): it
//     cannot open now, which says nothing about the PIN. MachineKeyMissing,
//     never "another PIN": nobody is offered to start over because of it.
//
// A build from before this cannot open a marked box; to it the PIN is wrong.

import crypto from 'node:crypto';
import {
  boxCost, boxSalt, deriveKeySync, keyCost, newSalt, openBox, parseBox, sealBox, type SealedBox,
} from './crypto-box.ts';

const DOMAIN = 'girovo-machine-key/1';
const SECRET_BYTES = 32;

/** A sealed box that may be bound to this computer. */
export type BoundBox = SealedBox & { m?: 1 };

/** A marked box, and this run has no secret to open it with. */
export class MachineKeyMissing extends Error {
  constructor() {
    super('machine key missing');
    this.name = 'MachineKeyMissing';
  }
}

let secret: Buffer | null = null;

/** The shell's secret (base64 of 32 bytes), or anything else for none. True when one is held now. */
export function setMachineSecret(value: unknown): boolean {
  const raw = typeof value === 'string' && value.length <= 64 ? Buffer.from(value, 'base64') : null;
  secret = raw && raw.length === SECRET_BYTES ? raw : null;
  return secret !== null;
}

export const hasMachineSecret = (): boolean => secret !== null;

const bind = (pinKey: Buffer, s: Buffer): Buffer => crypto.createHash('sha256').update(DOMAIN).update(s).update(pinKey).digest();

/** parseBox, keeping the mark. */
export function parseBound(value: unknown): BoundBox | null {
  const box = parseBox(value);
  if (!box) return null;
  return (value as { m?: unknown }).m === 1 ? { ...box, m: 1 } : box;
}

/** sealBox under the PIN's key `pinKey`, bound to this computer where it has a secret. */
export function sealBound(pinKey: Buffer, salt: Buffer, plaintext: Buffer, aad?: Buffer): BoundBox {
  if (!secret) return sealBox(pinKey, salt, plaintext, aad);
  // The cost is the PIN key's; the bound key itself is no scrypt key.
  const cost = keyCost(pinKey);
  return { ...sealBox(bind(pinKey, secret), salt, plaintext, aad), ...(cost !== undefined ? { n: cost } : {}), m: 1 };
}

/** openBox for a box sealBound made, or one from before. Throws as openBox does, and MachineKeyMissing. */
export function openBound(pinKey: Buffer, box: SealedBox, aad?: Buffer): Buffer {
  if ((box as BoundBox).m !== 1) return openBox(pinKey, box, aad);
  if (!secret) throw new MachineKeyMissing();
  return openBox(bind(pinKey, secret), box, aad);
}

/** Whether a box that opened should be sealed again: it is not bound, and could be. */
export const needsBinding = (box: SealedBox): boolean => secret !== null && (box as BoundBox).m !== 1;

/** sealWithPin, bound. */
export function sealWithPinBound(pin: string, plaintext: Buffer, aad?: Buffer): BoundBox {
  const salt = newSalt();
  return sealBound(deriveKeySync(pin, salt), salt, plaintext, aad);
}

/** openWithPin, bound. */
export function openWithPinBound(pin: string, box: SealedBox, aad?: Buffer): Buffer {
  return openBound(deriveKeySync(pin, boxSalt(box), boxCost(box)), box, aad);
}
