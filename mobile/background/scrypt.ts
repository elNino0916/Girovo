// @noble/hashes/scrypt.js for the iPhone's background check
// (scripts/build-mobile.mjs puts this in its place): the app computes it
// (ios/App/Girovo/Scrypt.swift). JavaScriptCore has its compiler only in web
// views, and without it one key would take most of the half minute iOS gives.

import { Buffer } from 'buffer';

type Options = { N: number; r: number; p: number; dkLen?: number };
type Native = { scrypt(password: string, salt: string, n: number, r: number, p: number, length: number): string | null };

export function scrypt(password: Uint8Array, salt: Uint8Array, { N, r, p, dkLen = 32 }: Options): Uint8Array {
  const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const key = (globalThis as unknown as { GirovoBg: Native }).GirovoBg.scrypt(base64(password), base64(salt), N, r, p, dkLen);
  if (!key) throw new Error('scrypt failed');
  return new Uint8Array(Buffer.from(key, 'base64'));
}

export const scryptAsync = async (password: Uint8Array, salt: Uint8Array, options: Options): Promise<Uint8Array> => scrypt(password, salt, options);
