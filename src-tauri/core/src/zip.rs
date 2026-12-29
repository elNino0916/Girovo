//! A package's container: an ordinary ZIP, so any archive tool can look
//! inside, read here in one strict form only. ZIP readers disagree about
//! archives that are not plain (a name twice, a directory that contradicts
//! the entries, bytes around the archive), so this reader takes exactly what
//! the writer below makes and refuses the rest before any entry is read:
//!
//! - no Zip64, no encryption, no data descriptors, no extra fields, no comments
//! - entries stored or deflated, nothing else
//! - no name twice, whatever the letters' case
//! - each entry's own header says what the directory says about it
//! - the entries lie back to back from the first byte to the directory, and
//!   the file ends with the end record
//! - an entry that inflates past the size it declared is refused
//!
//! The names are checked here only as far as a ZIP goes (plain ASCII); what a
//! file may be called is the manifest's rule (manifest.rs).

use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom, Write};

use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use sha2::{Digest, Sha256};

use crate::{Code, Problem, Result};

const LOCAL_SIGNATURE: u32 = 0x0403_4b50;
const CENTRAL_SIGNATURE: u32 = 0x0201_4b50;
const END_SIGNATURE: u32 = 0x0605_4b50;
const LOCAL_LEN: usize = 30;
const CENTRAL_LEN: usize = 46;
const END_LEN: u64 = 22;
pub const MAX_ENTRIES: usize = 2000;
const MAX_NAME: usize = 240;
const MAX_DIRECTORY_BYTES: u32 = 1024 * 1024;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
/// 1980-01-01, ZIP's first day: no date of the build in a package.
const DOS_DATE: u16 = (1 << 5) | 1;
const BUFFER_BYTES: usize = 256 * 1024;

fn bad(detail: impl Into<String>) -> Problem {
  Problem::new(Code::Archive, detail)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
  pub name: String,
  method: u16,
  crc: u32,
  compressed: u32,
  pub size: u32,
  /// Where the entry's bytes begin, past its own header.
  data_at: u64,
}

fn u16_at(bytes: &[u8], at: usize) -> u16 {
  u16::from_le_bytes([bytes[at], bytes[at + 1]])
}

fn u32_at(bytes: &[u8], at: usize) -> u32 {
  u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

fn plain_name(name: &[u8]) -> Option<String> {
  let ok = !name.is_empty() && name.len() <= MAX_NAME && name.iter().all(|b| b.is_ascii_graphic() && *b != b'\\') && name.last() != Some(&b'/');
  ok.then(|| String::from_utf8_lossy(name).into_owned())
}

/// The entries of the archive `file` holds, in the order they lie in it, once everything about its form is checked.
pub fn entries<F: Read + Seek>(file: &mut F) -> Result<Vec<Entry>> {
  let len = file.seek(SeekFrom::End(0))?;
  if len < END_LEN {
    return Err(bad("too short for an archive"));
  }
  // The end record is the file's last 22 bytes: no comment, nothing after it.
  let mut end = [0u8; END_LEN as usize];
  file.seek(SeekFrom::Start(len - END_LEN))?;
  file.read_exact(&mut end)?;
  if u32_at(&end, 0) != END_SIGNATURE {
    return Err(bad("the file does not end with an archive's end record"));
  }
  let (disk, directory_disk, here, total) = (u16_at(&end, 4), u16_at(&end, 6), u16_at(&end, 8), u16_at(&end, 10));
  let (directory_len, directory_at, comment_len) = (u32_at(&end, 12), u32_at(&end, 16), u16_at(&end, 20));
  if disk != 0 || directory_disk != 0 || here != total || comment_len != 0 {
    return Err(bad("an archive in several parts, or with a comment"));
  }
  if total == u16::MAX || directory_len == u32::MAX || directory_at == u32::MAX {
    return Err(bad("a Zip64 archive"));
  }
  let count = usize::from(total);
  if count == 0 || count > MAX_ENTRIES {
    return Err(bad(format!("{count} entries")));
  }
  if directory_len > MAX_DIRECTORY_BYTES || u64::from(directory_at) + u64::from(directory_len) != len - END_LEN {
    return Err(bad("the directory is not where the end record says, right before it"));
  }

  let mut directory = vec![0u8; directory_len as usize];
  file.seek(SeekFrom::Start(u64::from(directory_at)))?;
  file.read_exact(&mut directory)?;

  struct Listed {
    name: Vec<u8>,
    method: u16,
    time: u16,
    date: u16,
    crc: u32,
    compressed: u32,
    size: u32,
    header_at: u32,
    needed: u16,
  }
  let mut listed = Vec::with_capacity(count);
  let mut seen = HashSet::new();
  let mut at = 0usize;
  for _ in 0..count {
    let record = directory.get(at..at + CENTRAL_LEN).ok_or_else(|| bad("the directory is shorter than its entries"))?;
    if u32_at(record, 0) != CENTRAL_SIGNATURE {
      return Err(bad("the directory holds something that is not an entry"));
    }
    let (needed, flags, method) = (u16_at(record, 6), u16_at(record, 8), u16_at(record, 10));
    let (name_len, extra_len, comment_len, disk) = (usize::from(u16_at(record, 28)), u16_at(record, 30), u16_at(record, 32), u16_at(record, 34));
    if flags != 0 {
      return Err(bad("an entry that is encrypted, or whose sizes follow its bytes"));
    }
    if method != STORED && method != DEFLATED {
      return Err(bad(format!("an entry packed by method {method}")));
    }
    if needed > 20 || extra_len != 0 || comment_len != 0 || disk != 0 {
      return Err(bad("an entry with an extra field, a comment or a later format"));
    }
    let (compressed, size, header_at) = (u32_at(record, 20), u32_at(record, 24), u32_at(record, 42));
    if compressed == u32::MAX || size == u32::MAX || header_at == u32::MAX {
      return Err(bad("a Zip64 entry"));
    }
    if method == STORED && compressed != size {
      return Err(bad("a stored entry whose sizes differ"));
    }
    let name = directory.get(at + CENTRAL_LEN..at + CENTRAL_LEN + name_len).ok_or_else(|| bad("the directory is shorter than its entries"))?;
    let text = plain_name(name).ok_or_else(|| bad("an entry with a name that is not plain"))?;
    if !seen.insert(text.to_ascii_lowercase()) {
      return Err(bad(format!("\"{text}\" twice")));
    }
    listed.push(Listed { name: name.to_vec(), method, time: u16_at(record, 12), date: u16_at(record, 14), crc: u32_at(record, 16), compressed, size, header_at, needed });
    at += CENTRAL_LEN + name_len;
  }
  if at != directory.len() {
    return Err(bad("the directory holds more than its entries"));
  }

  // Each entry's own header against the directory, and the entries back to
  // back: the first at byte 0, the last ending where the directory begins.
  let mut entries = Vec::with_capacity(count);
  let mut expected = 0u64;
  for l in &listed {
    if u64::from(l.header_at) != expected {
      return Err(bad("bytes between the entries, or entries out of order"));
    }
    let mut header = vec![0u8; LOCAL_LEN + l.name.len()];
    file.seek(SeekFrom::Start(expected))?;
    file.read_exact(&mut header).map_err(|_| bad("an entry's header runs past the file"))?;
    let same = u32_at(&header, 0) == LOCAL_SIGNATURE
      && u16_at(&header, 4) == l.needed
      && u16_at(&header, 6) == 0
      && u16_at(&header, 8) == l.method
      && u16_at(&header, 10) == l.time
      && u16_at(&header, 12) == l.date
      && u32_at(&header, 14) == l.crc
      && u32_at(&header, 18) == l.compressed
      && u32_at(&header, 22) == l.size
      && usize::from(u16_at(&header, 26)) == l.name.len()
      && u16_at(&header, 28) == 0
      && header[LOCAL_LEN..] == l.name[..];
    if !same {
      return Err(bad("an entry's header and the directory disagree"));
    }
    let data_at = expected + header.len() as u64;
    expected = data_at + u64::from(l.compressed);
    entries.push(Entry { name: String::from_utf8_lossy(&l.name).into_owned(), method: l.method, crc: l.crc, compressed: l.compressed, size: l.size, data_at });
  }
  if expected != u64::from(directory_at) {
    return Err(bad("bytes between the last entry and the directory"));
  }
  Ok(entries)
}

/// What went through `copy`: how many bytes, and their SHA-256.
pub struct Copied {
  pub size: u64,
  pub sha256: [u8; 32],
}

/// The entry's bytes, unpacked, into `out`. Never more than the entry
/// declared: one that inflates further is refused, as is one whose CRC is off.
pub fn copy<F: Read + Seek>(file: &mut F, entry: &Entry, out: &mut impl Write) -> Result<Copied> {
  file.seek(SeekFrom::Start(entry.data_at))?;
  let packed = file.take(u64::from(entry.compressed));
  let mut source: Box<dyn Read + '_> = if entry.method == DEFLATED { Box::new(DeflateDecoder::new(packed)) } else { Box::new(packed) };
  let mut crc = crc32fast::Hasher::new();
  let mut sha = Sha256::new();
  let mut buffer = vec![0u8; BUFFER_BYTES];
  let mut size = 0u64;
  loop {
    let got = source.read(&mut buffer).map_err(|e| bad(format!("\"{}\" does not unpack: {e}", entry.name)))?;
    if got == 0 {
      break;
    }
    size += got as u64;
    if size > u64::from(entry.size) {
      return Err(bad(format!("\"{}\" unpacks to more than it declared", entry.name)));
    }
    crc.update(&buffer[..got]);
    sha.update(&buffer[..got]);
    out.write_all(&buffer[..got])?;
  }
  if size != u64::from(entry.size) || crc.finalize() != entry.crc {
    return Err(bad(format!("\"{}\" is not what its entry declares", entry.name)));
  }
  Ok(Copied { size, sha256: sha.finalize().into() })
}

/// The entry's bytes in memory, for the few small ones read whole (the manifest, the signatures).
pub fn read<F: Read + Seek>(file: &mut F, entry: &Entry, max_bytes: usize) -> Result<Vec<u8>> {
  if entry.size as usize > max_bytes {
    return Err(bad(format!("\"{}\" is {} bytes, more than the {max_bytes} allowed", entry.name, entry.size)));
  }
  let mut bytes = Vec::with_capacity(entry.size as usize);
  copy(file, entry, &mut bytes)?;
  Ok(bytes)
}

// ---- writing ----------------------------------------------------------------------

struct Written {
  name: Vec<u8>,
  method: u16,
  crc: u32,
  compressed: u32,
  size: u32,
  at: u32,
}

/// Writes the one form `entries` reads. Entries come out in the order they are added.
pub struct Writer<W: Write> {
  out: W,
  at: u64,
  written: Vec<Written>,
}

fn fits(value: u64) -> Result<u32> {
  u32::try_from(value).ok().filter(|v| *v < u32::MAX).ok_or_else(|| bad("a package stays below 4 GB"))
}

impl<W: Write> Writer<W> {
  pub fn new(out: W) -> Writer<W> {
    Writer { out, at: 0, written: Vec::new() }
  }

  /// One entry: deflated when that makes it smaller, stored otherwise.
  pub fn add(&mut self, name: &str, bytes: &[u8]) -> Result<()> {
    if plain_name(name.as_bytes()).is_none() || self.written.iter().any(|w| w.name.eq_ignore_ascii_case(name.as_bytes())) {
      return Err(bad(format!("\"{name}\" is no name for an entry, or is there already")));
    }
    if self.written.len() == MAX_ENTRIES {
      return Err(bad("too many entries"));
    }
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(bytes)?;
    let deflated = encoder.finish()?;
    let (method, body) = if deflated.len() < bytes.len() { (DEFLATED, &deflated[..]) } else { (STORED, bytes) };
    let crc = crc32fast::hash(bytes);
    let w = Written { name: name.as_bytes().to_vec(), method, crc, compressed: fits(body.len() as u64)?, size: fits(bytes.len() as u64)?, at: fits(self.at)? };

    let mut header = Vec::with_capacity(LOCAL_LEN + w.name.len());
    header.extend_from_slice(&LOCAL_SIGNATURE.to_le_bytes());
    header.extend_from_slice(&needed(method).to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes()); // no flags
    header.extend_from_slice(&method.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes()); // time
    header.extend_from_slice(&DOS_DATE.to_le_bytes());
    header.extend_from_slice(&w.crc.to_le_bytes());
    header.extend_from_slice(&w.compressed.to_le_bytes());
    header.extend_from_slice(&w.size.to_le_bytes());
    header.extend_from_slice(&(w.name.len() as u16).to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes()); // no extra field
    header.extend_from_slice(&w.name);
    self.out.write_all(&header)?;
    self.out.write_all(body)?;
    self.at += (header.len() + body.len()) as u64;
    self.written.push(w);
    Ok(())
  }

  /// The directory and the end record; hands the writer's output back.
  pub fn finish(mut self) -> Result<W> {
    if self.written.is_empty() {
      return Err(bad("an archive without entries"));
    }
    let start = fits(self.at)?;
    let mut directory = Vec::new();
    for w in &self.written {
      directory.extend_from_slice(&CENTRAL_SIGNATURE.to_le_bytes());
      directory.extend_from_slice(&20u16.to_le_bytes()); // made by
      directory.extend_from_slice(&needed(w.method).to_le_bytes());
      directory.extend_from_slice(&0u16.to_le_bytes()); // flags
      directory.extend_from_slice(&w.method.to_le_bytes());
      directory.extend_from_slice(&0u16.to_le_bytes()); // time
      directory.extend_from_slice(&DOS_DATE.to_le_bytes());
      directory.extend_from_slice(&w.crc.to_le_bytes());
      directory.extend_from_slice(&w.compressed.to_le_bytes());
      directory.extend_from_slice(&w.size.to_le_bytes());
      directory.extend_from_slice(&(w.name.len() as u16).to_le_bytes());
      directory.extend_from_slice(&[0u8; 12]); // extra, comment, disk, attributes
      directory.extend_from_slice(&w.at.to_le_bytes());
      directory.extend_from_slice(&w.name);
    }
    if directory.len() > MAX_DIRECTORY_BYTES as usize {
      return Err(bad("too many entries"));
    }
    fits(self.at + directory.len() as u64 + END_LEN)?;
    let count = self.written.len() as u16;
    let mut end = Vec::with_capacity(END_LEN as usize);
    end.extend_from_slice(&END_SIGNATURE.to_le_bytes());
    end.extend_from_slice(&[0u8; 4]); // one disk
    end.extend_from_slice(&count.to_le_bytes());
    end.extend_from_slice(&count.to_le_bytes());
    end.extend_from_slice(&(directory.len() as u32).to_le_bytes());
    end.extend_from_slice(&start.to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes()); // no comment
    self.out.write_all(&directory)?;
    self.out.write_all(&end)?;
    self.out.flush()?;
    Ok(self.out)
  }
}

/// The ZIP version an entry of `method` asks of its reader.
fn needed(method: u16) -> u16 {
  if method == DEFLATED { 20 } else { 10 }
}

#[cfg(test)]
mod tests {
  use std::io::Cursor;

  use super::*;

  fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = Writer::new(Vec::new());
    for (name, bytes) in files {
      writer.add(name, bytes).unwrap();
    }
    writer.finish().unwrap()
  }

  fn sample() -> Vec<u8> {
    // One entry that deflates and one that does not.
    archive(&[("manifest.json", &b"{\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\": 1}"[..]), ("files/a.bin", &[7u8, 200, 13, 99][..])])
  }

  fn open(bytes: &[u8]) -> Result<Vec<Entry>> {
    entries(&mut Cursor::new(bytes.to_vec()))
  }

  #[test]
  fn reads_what_it_writes() {
    let bytes = sample();
    let mut file = Cursor::new(bytes);
    let found = entries(&mut file).unwrap();
    assert_eq!(found.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["manifest.json", "files/a.bin"]);
    assert_eq!(found[0].method, DEFLATED);
    assert_eq!(found[1].method, STORED);
    assert!(read(&mut file, &found[0], 1024).unwrap().starts_with(b"{\"aaaa"));
    let mut out = Vec::new();
    let copied = copy(&mut file, &found[1], &mut out).unwrap();
    assert_eq!((out.as_slice(), copied.size), (&[7u8, 200, 13, 99][..], 4));
    assert_eq!(copied.sha256[..], Sha256::digest([7u8, 200, 13, 99])[..]);
    assert!(read(&mut file, &found[0], 8).is_err(), "larger than the caller allows");
  }

  #[test]
  fn the_same_input_gives_the_same_bytes() {
    assert_eq!(sample(), sample());
  }

  #[test]
  fn refuses_bytes_around_the_archive() {
    let good = sample();
    assert!(open(&good).is_ok());
    let mut after = good.clone();
    after.push(0);
    assert!(open(&after).is_err());
    let mut before = vec![0u8];
    before.extend_from_slice(&good);
    assert!(open(&before).is_err());
    assert!(open(&good[..good.len() - 1]).is_err());
    assert!(open(&[]).is_err());
  }

  /// Where the directory starts in an archive this writer made.
  fn directory_at(bytes: &[u8]) -> usize {
    u32_at(bytes, bytes.len() - 6) as usize
  }

  #[test]
  fn refuses_a_directory_that_contradicts_the_entries() {
    let good = sample();
    let dir = directory_at(&good);
    // The size the directory gives for the first entry, one more than its header gives.
    let mut wrong_size = good.clone();
    wrong_size[dir + 24] ^= 1;
    assert!(open(&wrong_size).is_err());
    // The CRC in the entry's own header.
    let mut wrong_crc = good.clone();
    wrong_crc[14] ^= 1;
    assert!(open(&wrong_crc).is_err());
    // A name that differs between the two.
    let mut wrong_name = good.clone();
    wrong_name[LOCAL_LEN] = b'M';
    assert!(open(&wrong_name).is_err());
  }

  #[test]
  fn refuses_flags_methods_and_extras() {
    let good = sample();
    let dir = directory_at(&good);
    for (at, value, what) in [
      (dir + 8, 0x08u8, "a data descriptor"),
      (dir + 8, 0x01, "encryption"),
      (dir + 10, 12, "bzip2"),
      (dir + 30, 4, "an extra field"),
      (dir + 32, 1, "an entry comment"),
      (dir + 6, 45, "Zip64's version"),
      (good.len() - 2, 1, "an archive comment"),
      (good.len() - 18, 1, "a second disk"),
    ] {
      let mut bytes = good.clone();
      bytes[at] = value;
      assert!(open(&bytes).is_err(), "{what}");
    }
  }

  #[test]
  fn refuses_a_name_twice_and_names_that_are_not_plain() {
    let mut writer = Writer::new(Vec::new());
    writer.add("files/a", b"1").unwrap();
    assert!(writer.add("files/A", b"2").is_err());
    assert!(writer.add("files\\b", b"2").is_err());
    assert!(writer.add("files/", b"").is_err());
    assert!(writer.add("files/ä", b"2").is_err());
    assert!(writer.add("", b"2").is_err());

    // The same check on reading: the second name made the first's, in the directory and its own header.
    let mut twice = archive(&[("a", b"1"), ("b", b"2")]);
    let dir = directory_at(&twice);
    let second_header = LOCAL_LEN + 1 + 1;
    twice[second_header + LOCAL_LEN] = b'a';
    let second_record = dir + CENTRAL_LEN + 1;
    twice[second_record + CENTRAL_LEN] = b'A';
    assert!(open(&twice).is_err());
  }

  #[test]
  fn refuses_an_entry_that_unpacks_to_more_than_it_declared() {
    let good = archive(&[("big", &[b'a'; 4096][..])]);
    let dir = directory_at(&good);
    // Declared one byte smaller, in both places, with the directory's CRC left alone.
    let mut bytes = good.clone();
    for at in [22, dir + 24] {
      let size = u32_at(&bytes, at) - 1;
      bytes[at..at + 4].copy_from_slice(&size.to_le_bytes());
    }
    let mut file = Cursor::new(bytes);
    let found = entries(&mut file).unwrap();
    assert!(copy(&mut file, &found[0], &mut Vec::new()).is_err());
    // And a changed byte of the data fails the CRC.
    let mut flipped = good;
    flipped[LOCAL_LEN + 3 + 5] ^= 0x10;
    let mut file = Cursor::new(flipped);
    let found = entries(&mut file).unwrap();
    assert!(copy(&mut file, &found[0], &mut Vec::new()).is_err());
  }

  #[test]
  fn refuses_an_empty_archive() {
    assert!(Writer::new(Vec::new()).finish().is_err());
    let mut end = Vec::new();
    end.extend_from_slice(&END_SIGNATURE.to_le_bytes());
    end.extend_from_slice(&[0u8; 18]);
    assert!(open(&end).is_err());
  }
}
