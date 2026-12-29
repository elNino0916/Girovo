//! Versions and ranges, as far as modules need them: MAJOR.MINOR.PATCH with an
//! optional pre-release part, ordered as Semantic Versioning 2.0.0 orders
//! them, and ranges made of ^, =, <, <=, > and >= over whole or shortened
//! versions ("^1.2", ">=2.1 <3"). No build metadata: two packages of one
//! version are the same bytes, so there is nothing for it to tell apart.

use std::cmp::Ordering;
use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Ident {
  Number(u64),
  Text(String),
}

impl Ord for Ident {
  fn cmp(&self, other: &Ident) -> Ordering {
    match (self, other) {
      (Ident::Number(a), Ident::Number(b)) => a.cmp(b),
      // A number sorts before a word.
      (Ident::Number(_), Ident::Text(_)) => Ordering::Less,
      (Ident::Text(_), Ident::Number(_)) => Ordering::Greater,
      (Ident::Text(a), Ident::Text(b)) => a.cmp(b),
    }
  }
}

impl PartialOrd for Ident {
  fn partial_cmp(&self, other: &Ident) -> Option<Ordering> {
    Some(self.cmp(other))
  }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version {
  pub major: u64,
  pub minor: u64,
  pub patch: u64,
  pre: Vec<Ident>,
}

/// A whole number as a version writes it: digits, no leading zero, small enough to count with.
fn number(text: &str) -> Option<u64> {
  if text.is_empty() || text.len() > 9 || !text.bytes().all(|b| b.is_ascii_digit()) || (text.len() > 1 && text.starts_with('0')) {
    return None;
  }
  text.parse().ok()
}

impl Version {
  pub fn new(major: u64, minor: u64, patch: u64) -> Version {
    Version { major, minor, patch, pre: Vec::new() }
  }

  pub fn parse(text: &str) -> Option<Version> {
    if text.len() > 64 {
      return None;
    }
    let (core, pre) = match text.split_once('-') {
      Some((core, pre)) => (core, Some(pre)),
      None => (text, None),
    };
    let mut parts = core.split('.');
    let (major, minor, patch) = (number(parts.next()?)?, number(parts.next()?)?, number(parts.next()?)?);
    if parts.next().is_some() {
      return None;
    }
    let mut idents = Vec::new();
    if let Some(pre) = pre {
      for part in pre.split('.') {
        // Lower case only: a version is a folder's name, and Windows takes "RC" and "rc" for one.
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
          return None;
        }
        idents.push(if part.bytes().all(|b| b.is_ascii_digit()) {
          // Digits only: a number, and then without a leading zero. A build stamp (202612291200) fits.
          if part.len() > 1 && part.starts_with('0') {
            return None;
          }
          Ident::Number(part.parse().ok()?)
        } else {
          Ident::Text(part.to_owned())
        });
      }
    }
    Some(Version { major, minor, patch, pre: idents })
  }

  pub fn is_prerelease(&self) -> bool {
    !self.pre.is_empty()
  }
}

impl Ord for Version {
  fn cmp(&self, other: &Version) -> Ordering {
    (self.major, self.minor, self.patch).cmp(&(other.major, other.minor, other.patch)).then_with(|| match (self.pre.is_empty(), other.pre.is_empty()) {
      (true, true) => Ordering::Equal,
      // The release comes after its pre-releases.
      (true, false) => Ordering::Greater,
      (false, true) => Ordering::Less,
      (false, false) => self.pre.cmp(&other.pre),
    })
  }
}

impl PartialOrd for Version {
  fn partial_cmp(&self, other: &Version) -> Option<Ordering> {
    Some(self.cmp(other))
  }
}

impl fmt::Display for Version {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    write!(f, "{}.{}.{}", self.major, self.minor, self.patch)?;
    for (i, ident) in self.pre.iter().enumerate() {
      f.write_str(if i == 0 { "-" } else { "." })?;
      match ident {
        Ident::Number(n) => write!(f, "{n}")?,
        Ident::Text(t) => f.write_str(t)?,
      }
    }
    Ok(())
  }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Bound {
  AtLeast(Version),
  Above(Version),
  Below(Version),
  AtMost(Version),
  Exactly(Version),
}

/// Every bound of a range holds at once: ">=2.1 <3".
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Range(Vec<Bound>);

/// "1", "1.2" or "1.2.3": the parts given, and how many.
fn shortened(text: &str) -> Option<([u64; 3], usize)> {
  let mut parts = [0u64; 3];
  let mut given = 0;
  for part in text.split('.') {
    if given == 3 {
      return None;
    }
    parts[given] = number(part)?;
    given += 1;
  }
  Some((parts, given))
}

impl Range {
  pub fn parse(text: &str) -> Option<Range> {
    let mut bounds = Vec::new();
    for word in text.split(' ').filter(|w| !w.is_empty()) {
      let (op, rest) = ["^", ">=", "<=", ">", "<", "="].iter().find_map(|op| word.strip_prefix(op).map(|rest| (*op, rest)))?;
      let ([major, minor, patch], given) = shortened(rest)?;
      let floor = Version::new(major, minor, patch);
      // The first version past everything a shortened one stands for: "2.1" covers 2.1.x.
      let ceiling = match given {
        1 => Version::new(major + 1, 0, 0),
        2 => Version::new(major, minor + 1, 0),
        _ => Version::new(major, minor, patch + 1),
      };
      match op {
        "^" => {
          bounds.push(Bound::AtLeast(floor));
          // Compatible with: the same major, or below 1.0 the same minor.
          bounds.push(Bound::Below(if major > 0 || given == 1 { Version::new(major + 1, 0, 0) } else { Version::new(0, minor + 1, 0) }));
        }
        ">=" => bounds.push(Bound::AtLeast(floor)),
        "<" => bounds.push(Bound::Below(floor)),
        ">" if given == 3 => bounds.push(Bound::Above(floor)),
        ">" => bounds.push(Bound::AtLeast(ceiling)),
        "<=" if given == 3 => bounds.push(Bound::AtMost(floor)),
        "<=" => bounds.push(Bound::Below(ceiling)),
        "=" if given == 3 => bounds.push(Bound::Exactly(floor)),
        _ => {
          bounds.push(Bound::AtLeast(floor));
          bounds.push(Bound::Below(ceiling));
        }
      }
    }
    (!bounds.is_empty()).then_some(Range(bounds))
  }

  /// Whether `version` lies in the range. A pre-release counts as the version
  /// it leads up to: 2.0.0-next.5 answers a range as 2.0.0 does.
  pub fn holds(&self, version: &Version) -> bool {
    let v = Version::new(version.major, version.minor, version.patch);
    self.0.iter().all(|bound| match bound {
      Bound::AtLeast(b) => v >= *b,
      Bound::Above(b) => v > *b,
      Bound::Below(b) => v < *b,
      Bound::AtMost(b) => v <= *b,
      Bound::Exactly(b) => v == *b,
    })
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn v(text: &str) -> Version {
    Version::parse(text).unwrap_or_else(|| panic!("{text}"))
  }

  #[test]
  fn parses_and_prints() {
    for text in ["0.0.0", "1.2.3", "10.20.30", "8.0.0-next.202612291200.g8471380", "1.0.0-preview.3", "1.0.0-rc-1"] {
      assert_eq!(v(text).to_string(), text);
    }
    for text in ["", "1", "1.2", "1.2.3.4", "01.2.3", "1.02.3", "v1.2.3", "1.2.3+build", "1.2.3-", "1.2.3-a..b", "1.2.3-01", "1.2.3 ", "1.2.-3", "1.2.3-ä", "1.0.0-RC", "1.0.0-next.G8471380"] {
      assert!(Version::parse(text).is_none(), "{text}");
    }
  }

  #[test]
  fn orders_as_semver_does() {
    let ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.1.0", "2.0.0"];
    for pair in ordered.windows(2) {
      assert!(v(pair[0]) < v(pair[1]), "{} < {}", pair[0], pair[1]);
    }
    assert!(v("8.0.0-next.202612291200.gabcdef0") < v("8.0.0-next.202612291201.g0000000"));
  }

  #[test]
  fn ranges() {
    let holds = |range: &str, version: &str| Range::parse(range).unwrap_or_else(|| panic!("{range}")).holds(&v(version));
    assert!(holds("^1.0", "1.0.0") && holds("^1.0", "1.9.3") && !holds("^1.0", "2.0.0") && !holds("^1.2", "1.1.9"));
    assert!(holds("^0.3", "0.3.7") && !holds("^0.3", "0.4.0"));
    assert!(holds("^1", "1.5.0") && !holds("^1", "2.0.0") && holds("^0", "0.9.0"));
    assert!(holds(">=2.1 <3", "2.1.0") && holds(">=2.1 <3", "2.9.9") && !holds(">=2.1 <3", "3.0.0") && !holds(">=2.1 <3", "2.0.9"));
    assert!(holds("=1.2.3", "1.2.3") && !holds("=1.2.3", "1.2.4") && holds("=1.2", "1.2.9") && !holds("=1.2", "1.3.0"));
    assert!(holds(">1.2", "1.3.0") && !holds(">1.2", "1.2.9") && holds("<=1.2", "1.2.9") && !holds("<=1.2", "1.3.0"));
    assert!(holds(">1.2.3", "1.2.4") && !holds(">1.2.3", "1.2.3") && holds("<=1.2.3", "1.2.3"));
    // A pre-release answers as its release.
    assert!(holds("^1.0", "1.0.0-next.5") && !holds("<1.0.0", "1.0.0-next.5"));
    for range in ["", " ", "1.0", "~1.0", "^", "^1.2.3.4", "^a", ">= 1.0", "^1.0 || ^2.0", "*"] {
      assert!(Range::parse(range).is_none(), "{range}");
    }
  }
}
