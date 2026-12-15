//! ECMAScript text helpers. JSON syntax stays with serde_json; only escaped
//! lone UTF-16 surrogates need a reversible representation inside Rust strings.
use regex::Regex;
use serde_json::Value;
use std::borrow::Cow;
use std::sync::OnceLock;

const ESC: char = '\u{e000}';

pub use crate::js_number::whitespace as is_whitespace;

pub fn trim(text: &str) -> &str { text.trim_matches(is_whitespace) }

pub fn collapse_whitespace(text: &str) -> String {
    text.split(is_whitespace).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Scalar-safe prefix with the same UTF-16 budget as JS slice.
pub fn prefix(text: &str, count: usize) -> &str {
    let mut units = 0;
    for (index, ch) in text.char_indices() {
        units += ch.len_utf16();
        if units > count { return &text[..index]; }
    }
    text
}

pub struct Json {
    pub value: Value,
    encoded: bool,
}

impl Json {
    pub fn parse(input: &str) -> Result<Self, serde_json::Error> {
        if let Ok(value) = serde_json::from_str(input) {
            return Ok(Self { value, encoded: false });
        }
        // Consume complete escape tokens so a literal "\\ud800" is never
        // mistaken for an escaped surrogate. Paired surrogates stay untouched.
        static TOKENS: OnceLock<Regex> = OnceLock::new();
        let tokens = TOKENS.get_or_init(|| Regex::new(r"\\(?:u[0-9a-fA-F]{4}|[^\n\r])|\x{e000}").unwrap());
        let unit = |s: &str| s.strip_prefix("\\u").and_then(|hex| u16::from_str_radix(hex, 16).ok());
        let mut matches = tokens.find_iter(input).peekable();
        let mut repaired = String::with_capacity(input.len());
        let mut end = 0;
        while let Some(token) = matches.next() {
            repaired.push_str(&input[end..token.start()]);
            end = token.end();
            match unit(token.as_str()) {
                Some(0xd800..=0xdbff) if matches.peek().is_some_and(|next|
                    next.start() == end && unit(next.as_str()).is_some_and(|low| (0xdc00..=0xdfff).contains(&low))) => {
                    let low = matches.next().unwrap();
                    repaired.push_str(&input[token.start()..low.end()]);
                    end = low.end();
                }
                Some(surrogate @ 0xd800..=0xdfff) => {
                    repaired.push(ESC);
                    repaired.push(char::from_u32(0xe001 + (surrogate - 0xd800) as u32).unwrap());
                }
                Some(0xe000) => { repaired.push(ESC); repaired.push(ESC); }
                _ if token.as_str() == "\u{e000}" => { repaired.push(ESC); repaired.push(ESC); }
                _ => repaired.push_str(token.as_str()),
            }
        }
        repaired.push_str(&input[end..]);
        serde_json::from_str(&repaired).map(|value| Self { value, encoded: true })
    }

    pub fn utf16(&self, text: &str) -> Vec<u16> {
        if !self.encoded { return text.encode_utf16().collect(); }
        let mut out = Vec::new();
        let mut chars = text.chars();
        while let Some(ch) = chars.next() {
            if ch == ESC {
                let next = chars.next().expect("escaped JSON marker");
                out.push(if next == ESC { ESC as u16 } else { 0xd800 + (next as u16 - 0xe001) });
            } else {
                out.extend(ch.encode_utf16(&mut [0; 2]).iter().copied());
            }
        }
        out
    }

    pub fn utf16_len(&self, text: &str) -> usize {
        if self.encoded { self.utf16(text).len() } else { text.encode_utf16().count() }
    }

    /// The needle comes directly from JS, whereas the haystack belongs to this
    /// JSON document. Keep scalar-only corpora on Rust's fast string search.
    pub fn contains(&self, text: &str, needle: &str) -> bool {
        if !self.encoded { return text.contains(needle); }
        let needle: Vec<u16> = needle.encode_utf16().collect();
        needle.is_empty() || self.utf16(text).windows(needle.len()).any(|part| part == needle.as_slice())
    }

    pub fn equals(&self, text: &str, other: &str) -> bool {
        if !self.encoded { text == other }
        else { self.utf16(text).into_iter().eq(other.encode_utf16()) }
    }

    pub fn text<'a>(&self, text: &'a str) -> Cow<'a, str> {
        if self.encoded { Cow::Owned(String::from_utf16_lossy(&self.utf16(text))) }
        else { Cow::Borrowed(text) }
    }

    /// Restore escaped lone surrogates, including in object keys and extra fields.
    pub fn stringify(&self, value: &Value) -> String {
        self.restore_json(serde_json::to_string(value).unwrap_or_default())
    }

    pub fn restore_json(&self, json: String) -> String {
        if !self.encoded { return json; }
        let mut out = String::with_capacity(json.len());
        let mut chars = json.chars();
        while let Some(ch) = chars.next() {
            if ch == ESC {
                let next = chars.next().expect("escaped JSON marker");
                if next == ESC { out.push(ESC); }
                else {
                    use std::fmt::Write;
                    write!(out, "\\u{:04x}", 0xd800 + (next as u16 - 0xe001)).unwrap();
                }
            } else { out.push(ch); }
        }
        out
    }
}
