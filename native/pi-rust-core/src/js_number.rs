use serde_json::Value;

// ECMAScript WhiteSpace + LineTerminator (Rust also accepts U+0085, JS does not).
pub fn whitespace(c: char) -> bool {
    matches!(c, '\u{0009}'..='\u{000d}' | ' ' | '\u{00a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn primitive_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().map(primitive_text).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
        _ => value.to_string(),
    }
}

pub fn number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(v) => if *v { 1.0 } else { 0.0 },
        Value::Number(v) => v.as_f64().unwrap_or(f64::NAN),
        Value::Object(_) => f64::NAN,
        Value::Array(_) => parse(&primitive_text(value)),
        Value::String(s) => parse(s),
    }
}

fn parse(raw: &str) -> f64 {
    let s = raw.trim_matches(whitespace);
    if s.is_empty() { return 0.0; }
    for (prefix, radix) in [("0x",16), ("0X",16), ("0b",2), ("0B",2), ("0o",8), ("0O",8)] {
        if let Some(digits) = s.strip_prefix(prefix) {
            if digits.is_empty() { return f64::NAN; }
            return digits.chars().try_fold(0.0, |n,c| c.to_digit(radix).map(|d| n * radix as f64 + d as f64)).unwrap_or(f64::NAN);
        }
    }
    if matches!(s,"Infinity" | "+Infinity") { return f64::INFINITY; }
    if s == "-Infinity" { return f64::NEG_INFINITY; }
    // Rust accepts inf and several casing variants which Number rejects.
    if s.chars().any(|c| c.is_alphabetic() && c != 'e' && c != 'E') { return f64::NAN; }
    s.parse().unwrap_or(f64::NAN)
}

// Round the exact binary value, as JS toFixed does, including half-cent ties.
// Used only for 0..=2 fraction digits. Integer arithmetic avoids a second
// floating-point rounding from multiplying the value by a decimal scale.
pub fn fixed(value: f64, digits: usize) -> String {
    if !value.is_finite() { return value.to_string(); }
    if value.abs() >= 1e21 { return format!("{value:e}").replace("e", "e+").replace("e+-", "e-"); }
    let bits = value.abs().to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32;
    let mantissa = (bits & ((1u64 << 52) - 1)) | if exponent == 0 { 0 } else { 1u64 << 52 };
    let shift = if exponent == 0 { -1074 } else { exponent - 1023 - 52 };
    let scaled = mantissa as u128 * 10u128.pow(digits as u32);
    let rounded = if shift >= 0 { scaled << shift } else {
        let right = (-shift) as u32;
        if right >= 128 { 0 } else {
            let whole = scaled >> right;
            whole + u128::from(right > 0 && (scaled & ((1u128 << right) - 1)) >= (1u128 << (right - 1)))
        }
    };
    let mut text = rounded.to_string();
    if digits > 0 {
        if text.len() <= digits { text = format!("{}{}", "0".repeat(digits + 1 - text.len()), text); }
        text.insert(text.len() - digits, '.');
    }
    if value < 0.0 { text.insert(0, '-'); }
    text
}
