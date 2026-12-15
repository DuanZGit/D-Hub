use crate::js_compat::{self, Json};
use regex::Regex;
use serde_json::Value;
use std::borrow::Cow;
use std::sync::OnceLock;

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".to_owned(),
        Value::Bool(value) => value.to_string(),
        Value::Number(value) => value.to_string(),
        Value::String(value) => value.clone(),
        Value::Array(values) => values.iter().map(|value| {
            if value.is_null() { String::new() } else { js_string(value) }
        }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

fn plain_text(content: &Value) -> Cow<'_, str> {
    match content {
        Value::String(text) => Cow::Borrowed(text),
        Value::Array(parts) => Cow::Owned(parts.iter().filter_map(|part| {
            if part.get("type").and_then(Value::as_str) != Some("text") { return None; }
            Some(match part.get("text") {
                None | Some(Value::Null) => String::new(),
                Some(value) => js_string(value),
            })
        }).filter(|text| !text.is_empty()).collect::<Vec<_>>().join(" ")),
        _ => Cow::Borrowed(""),
    }
}

fn user_content(entry: &Value) -> Option<&Value> {
    if entry.get("type").and_then(Value::as_str) != Some("message") {
        return None;
    }
    let message = entry.get("message")?;
    if message.get("role").and_then(Value::as_str) != Some("user") {
        return None;
    }
    message.get("content")
}

fn countable(entry: &Value) -> bool {
    user_content(entry).map(plain_text).is_some_and(|text| !js_compat::trim(&text).is_empty())
}

pub fn count_users(entries_json: &str) -> usize {
    let Ok(json) = Json::parse(entries_json) else { return 0; };
    json.value.as_array().map_or(0, |entries| entries.iter().filter(|entry| countable(entry)).count())
}

fn replace_image_marks(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("[Image:") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 7..];
        if let Some(end) = after.find(']') {
            out.push(' ');
            rest = &after[end + 1..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn remove_code_blocks(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("```") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 3..];
        if let Some(end) = after.find("```") {
            out.push(' ');
            rest = &after[end + 3..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

/// Exact JS slice semantics, including a lone surrogate at the cut. The NAPI
/// wrapper must use Env::create_string_utf16 to preserve these code units.
pub fn quick_name_utf16(entries_json: &str, max_chars: usize) -> Vec<u16> {
    let Ok(json) = Json::parse(entries_json) else { return Vec::new(); };
    let Some(entries) = json.value.as_array() else { return Vec::new(); };
    for entry in entries {
        let Some(content) = user_content(entry) else { continue; };
        let text = plain_text(content);
        if js_compat::trim(&text).is_empty() { continue; }
        let text = remove_code_blocks(&replace_image_marks(&text));
        let raw = js_compat::collapse_whitespace(&text);
        let mut units = json.utf16(&raw);
        if units.is_empty() || (raw.starts_with('/') && units.len() < 12) { continue; }
        if units.len() <= max_chars { return units; }
        units.truncate(max_chars);
        while units.last().is_some_and(|unit|
            char::from_u32(*unit as u32).is_some_and(js_compat::is_whitespace)) {
            units.pop();
        }
        units.push('…' as u16);
        return units;
    }
    Vec::new()
}

/// Scalar-safe adapter for the existing String ABI. Exact legacy callers should
/// use quick_name_utf16 through an UTF-16 NAPI wrapper instead.
pub fn quick_name(entries_json: &str, max_chars: usize) -> String {
    let mut units = quick_name_utf16(entries_json, max_chars);
    if units.len() >= 2 && units.last() == Some(&('…' as u16))
        && (0xd800..=0xdbff).contains(&units[units.len() - 2]) {
        units.remove(units.len() - 2);
    }
    String::from_utf16_lossy(&units)
}

fn normalize_title(text: &str) -> Vec<u16> {
    // JS removes precisely whitespace, punctuation and symbols, retaining marks,
    // format/control characters and unassigned/private-use scalars as well.
    static REMOVED: OnceLock<Regex> = OnceLock::new();
    let removed = REMOVED.get_or_init(|| Regex::new(r"[\p{P}\p{S}]").unwrap());
    let lowered = text.to_lowercase();
    removed.replace_all(&lowered, "").chars()
        .filter(|ch| !js_compat::is_whitespace(*ch))
        .collect::<String>().encode_utf16().collect()
}

pub fn similarity(a: &str, b: &str) -> f64 {
    let left = normalize_title(a);
    let right = normalize_title(b);
    if left.is_empty() || right.is_empty() { return 0.0; }
    if left == right { return 1.0; }
    let grams = |text: &[u16]| {
        let mut counts = std::collections::HashMap::<(u16, u16), usize>::new();
        for pair in text.windows(2) { *counts.entry((pair[0], pair[1])).or_default() += 1; }
        counts
    };
    let mut left_grams = grams(&left);
    let mut overlap = 0usize;
    for pair in right.windows(2) {
        if let Some(count) = left_grams.get_mut(&(pair[0], pair[1])) {
            if *count > 0 {
                *count -= 1;
                overlap += 1;
            }
        }
    }
    let total = left.len().saturating_sub(1) + right.len().saturating_sub(1);
    if total == 0 { 0.0 } else { (2 * overlap) as f64 / total as f64 }
}
