// Reads single files out of a ZIP archive: an Android app bundle or an MSIX
// package, which makeappx writes as ZIP64. The store jobs read packages with
// this instead of an npm package, as no npm code runs beside a store's sign-in.

import fs from 'node:fs';
import zlib from 'node:zlib';

const END = 0x06054b50;
const END64_LOCATOR = 0x07064b50;
const END64 = 0x06064b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;

/** The archive's entries by name. Two entries of one name are refused: readers would disagree on which counts. */
export function openZip(file) {
  const fd = fs.openSync(file, 'r');
  const read = (at, length) => {
    const b = Buffer.alloc(length);
    if (length < 0 || fs.readSync(fd, b, 0, length, at) !== length) throw new Error(`${file} is cut short`);
    return b;
  };
  try {
    const { size } = fs.fstatSync(fd);
    const tailLength = Math.min(size, 22 + 0xffff);
    const tail = read(size - tailLength, tailLength);
    let at = tailLength - 22;
    while (at >= 0 && !(tail.readUInt32LE(at) === END && at + 22 + tail.readUInt16LE(at + 20) === tailLength)) at--;
    if (at < 0) throw new Error(`${file} is no ZIP archive`);
    let count = tail.readUInt16LE(at + 10);
    let length = tail.readUInt32LE(at + 12);
    let start = tail.readUInt32LE(at + 16);
    const endAt = size - tailLength + at;
    if (endAt >= 20) {
      const locator = read(endAt - 20, 20);
      if (locator.readUInt32LE(0) === END64_LOCATOR) {
        const end = read(Number(locator.readBigUInt64LE(8)), 56);
        if (end.readUInt32LE(0) !== END64) throw new Error(`${file} has a broken ZIP64 directory`);
        count = Number(end.readBigUInt64LE(32));
        length = Number(end.readBigUInt64LE(40));
        start = Number(end.readBigUInt64LE(48));
      }
    }
    const dir = read(start, length);
    const entries = new Map();
    for (let i = 0, p = 0; i < count; i++) {
      if (p + 46 > dir.length || dir.readUInt32LE(p) !== ENTRY) throw new Error(`${file} has a broken directory`);
      const [nameLength, extraLength, commentLength] = [dir.readUInt16LE(p + 28), dir.readUInt16LE(p + 30), dir.readUInt16LE(p + 32)];
      const name = dir.toString('utf8', p + 46, p + 46 + nameLength);
      const e = { method: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16), packed: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), offset: dir.readUInt32LE(p + 42) };
      // ZIP64: whichever of these is all ones has its value in the extra field, in this order.
      for (let x = p + 46 + nameLength, end = x + extraLength; x + 4 <= end; x += 4 + dir.readUInt16LE(x + 2)) {
        if (dir.readUInt16LE(x) !== 1) continue;
        let v = x + 4;
        for (const key of ['size', 'packed', 'offset']) {
          if (e[key] !== 0xffffffff) continue;
          e[key] = Number(dir.readBigUInt64LE(v));
          v += 8;
        }
      }
      if (entries.has(name)) throw new Error(`${file} holds ${name} twice`);
      entries.set(name, e);
      p += 46 + nameLength + extraLength + commentLength;
    }
    return { file, entries };
  } finally {
    fs.closeSync(fd);
  }
}

/** The bytes of one entry, checked against its CRC; null when there is none of that name. */
export function readEntry(zip, name) {
  const e = zip.entries.get(name);
  if (!e) return null;
  const fd = fs.openSync(zip.file, 'r');
  try {
    const head = Buffer.alloc(30);
    fs.readSync(fd, head, 0, 30, e.offset);
    if (head.readUInt32LE(0) !== LOCAL) throw new Error(`${zip.file}: ${name} is not where the directory says`);
    const packed = Buffer.alloc(e.packed);
    if (fs.readSync(fd, packed, 0, e.packed, e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)) !== e.packed) throw new Error(`${zip.file} is cut short`);
    if (e.method !== 0 && e.method !== 8) throw new Error(`${zip.file}: ${name} is packed in an unknown way (${e.method})`);
    const bytes = e.method === 8 ? zlib.inflateRawSync(packed, { maxOutputLength: e.size + 1 }) : packed;
    if (bytes.length !== e.size || zlib.crc32(bytes) !== e.crc) throw new Error(`${zip.file}: ${name} is damaged`);
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}
