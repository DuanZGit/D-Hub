use serde_json::Value;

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

fn plain_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter_map(|part| {
            if part.get("type").and_then(Value::as_str) != Some("text") { return None; }
            Some(match part.get("text") {
                None | Some(Value::Null) => String::new(),
                Some(value) => js_string(value),
            })
        }).filter(|text| !text.is_empty()).collect::<Vec<_>>().join(" "),
        _ => String::new(),
    }
}

fn countable(entry: &Value) -> bool {
    entry.get("type").and_then(Value::as_str) == Some("message")
        && entry.get("message").and_then(|message| message.get("role")).and_then(Value::as_str) == Some("user")
        && entry.get("message").and_then(|message| message.get("content")).map(plain_text).is_some_and(|text| !text.trim().is_empty())
}

fn entries(json: &str) -> Vec<Value> {
    serde_json::from_str::<Vec<Value>>(json).unwrap_or_default()
}

pub fn count_users(entries_json: &str) -> usize {
    entries(entries_json).iter().filter(|entry| countable(entry)).count()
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

pub fn quick_name(entries_json: &str, max_chars: usize) -> String {
    for entry in entries(entries_json).iter().filter(|entry| countable(entry)) {
        let Some(content) = entry.get("message").and_then(|message| message.get("content")) else { continue; };
        let text = remove_code_blocks(&replace_image_marks(&plain_text(content)));
        let raw = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if raw.is_empty() || (raw.starts_with('/') && raw.encode_utf16().count() < 12) { continue; }
        let length = raw.encode_utf16().count();
        if length <= max_chars { return raw; }
        let truncated = raw.encode_utf16().take(max_chars).collect::<Vec<_>>();
        // A limit splitting a surrogate pair is reduced by one code unit rather than producing an invalid Rust string.
        return format!("{}…", String::from_utf16_lossy(&truncated).trim_end());
    }
    String::new()
}

fn combining_mark(ch: char) -> bool {
    matches!(ch as u32,
        0x0300..=0x036F | 0x0483..=0x0489 | 0x0591..=0x05BD | 0x05BF..=0x05BF |
        0x05C1..=0x05C2 | 0x05C4..=0x05C5 | 0x0610..=0x061A | 0x064B..=0x065F |
        0x0670..=0x0670 | 0x06D6..=0x06ED | 0x0900..=0x094F | 0x1AB0..=0x1AFF |
        0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F)
}

fn normalize_title(text: &str) -> Vec<u16> {
    text.chars().flat_map(char::to_lowercase)
        .filter(|ch| !ch.is_whitespace() && (ch.is_alphanumeric() || combining_mark(*ch)))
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
    let left_grams = grams(&left);
    let right_grams = grams(&right);
    let overlap: usize = left_grams.iter().map(|(gram, count)| count.min(right_grams.get(gram).unwrap_or(&0))).sum();
    let total = left.len().saturating_sub(1) + right.len().saturating_sub(1);
    if total == 0 { 0.0 } else { (2 * overlap) as f64 / total as f64 }
}
