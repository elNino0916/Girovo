//! JSON as Core reads signed text: UTF-8, no key twice, whole numbers only,
//! no null, a bounded size and depth. Two readers that both keep to this see
//! the same object, which a signature over the bytes is worth nothing without.

use std::collections::HashSet;
use std::fmt;

use serde::de::{DeserializeSeed, Deserializer, Error as _, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Number, Value};

use crate::{Code, Problem, Result};

/// The deepest a signed object nests: the manifest's own shape needs four.
pub const MAX_DEPTH: usize = 8;

struct Strict {
  depth: usize,
}

impl<'de> DeserializeSeed<'de> for Strict {
  type Value = Value;

  fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> std::result::Result<Value, D::Error> {
    deserializer.deserialize_any(self)
  }
}

impl<'de> Visitor<'de> for Strict {
  type Value = Value;

  fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    f.write_str("text, a whole number, true or false, a list or an object")
  }

  fn visit_bool<E>(self, v: bool) -> std::result::Result<Value, E> {
    Ok(Value::Bool(v))
  }

  fn visit_i64<E>(self, v: i64) -> std::result::Result<Value, E> {
    Ok(Value::Number(Number::from(v)))
  }

  fn visit_u64<E>(self, v: u64) -> std::result::Result<Value, E> {
    Ok(Value::Number(Number::from(v)))
  }

  fn visit_f64<E: serde::de::Error>(self, _: f64) -> std::result::Result<Value, E> {
    Err(E::custom("a number with a fraction or an exponent, or one too large"))
  }

  fn visit_str<E>(self, v: &str) -> std::result::Result<Value, E> {
    Ok(Value::String(v.to_owned()))
  }

  fn visit_string<E>(self, v: String) -> std::result::Result<Value, E> {
    Ok(Value::String(v))
  }

  fn visit_unit<E: serde::de::Error>(self) -> std::result::Result<Value, E> {
    Err(E::custom("null"))
  }

  fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> std::result::Result<Value, A::Error> {
    if self.depth == 0 {
      return Err(A::Error::custom("nested too deep"));
    }
    let mut list = Vec::new();
    while let Some(item) = seq.next_element_seed(Strict { depth: self.depth - 1 })? {
      list.push(item);
    }
    Ok(Value::Array(list))
  }

  fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Value, A::Error> {
    if self.depth == 0 {
      return Err(A::Error::custom("nested too deep"));
    }
    let mut seen = HashSet::new();
    let mut object = Map::new();
    while let Some(key) = map.next_key::<String>()? {
      if !seen.insert(key.clone()) {
        return Err(A::Error::custom(format!("the key \"{key}\" twice")));
      }
      let value = map.next_value_seed(Strict { depth: self.depth - 1 })?;
      object.insert(key, value);
    }
    Ok(Value::Object(object))
  }
}

/// `bytes` as one JSON object, read strictly; `code` is what a refusal is filed under.
pub fn parse(bytes: &[u8], max_bytes: usize, code: Code) -> Result<Map<String, Value>> {
  if bytes.len() > max_bytes {
    return Err(Problem::new(code, format!("{} bytes, more than the {max_bytes} allowed", bytes.len())));
  }
  let mut deserializer = serde_json::Deserializer::from_slice(bytes);
  let value = Strict { depth: MAX_DEPTH }.deserialize(&mut deserializer).map_err(|e| Problem::new(code, e.to_string()))?;
  // Nothing but white space after the object.
  deserializer.end().map_err(|e| Problem::new(code, e.to_string()))?;
  match value {
    Value::Object(object) => Ok(object),
    _ => Err(Problem::new(code, "not an object")),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn read(text: &str) -> Result<Map<String, Value>> {
    parse(text.as_bytes(), 1024, Code::Manifest)
  }

  #[test]
  fn reads_a_plain_object() {
    let object = read(r#"{"a": 1, "b": ["x", true], "c": {"d": -2}}"#).unwrap();
    assert_eq!(object["a"], 1);
    assert_eq!(object["c"]["d"], -2);
  }

  #[test]
  fn refuses_what_two_readers_could_read_differently() {
    for text in [
      r#"{"a": 1, "a": 2}"#,
      r#"{"a": {"b": 1, "b": 2}}"#,
      r#"{"a": 1.5}"#,
      r#"{"a": 1e3}"#,
      r#"{"a": 99999999999999999999999}"#,
      r#"{"a": null}"#,
      r#"{"a": 1} x"#,
      r#"{"a": 1}{"b": 2}"#,
      r#"[1]"#,
      r#""text""#,
      "\u{feff}{\"a\": 1}",
      "",
    ] {
      assert!(read(text).is_err(), "{text}");
    }
    // Not UTF-8.
    assert!(parse(b"{\"a\": \"\xff\"}", 1024, Code::Manifest).is_err());
  }

  #[test]
  fn bounds_size_and_depth() {
    assert!(parse(br#"{"a": 1}"#, 4, Code::Manifest).is_err());
    let deep = |n: usize| format!("{}1{}", "{\"a\":".repeat(n), "}".repeat(n));
    assert!(read(&deep(MAX_DEPTH)).is_ok());
    assert!(read(&deep(MAX_DEPTH + 1)).is_err());
  }
}
