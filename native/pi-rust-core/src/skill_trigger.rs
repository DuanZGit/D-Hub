use crate::js_compat::{self, Json};
use serde_json::Value;

/// Same text as the JS inputStrings helper, without requiring valid scalars.
pub fn skill_trigger_input_utf16(input_json: &str) -> Vec<u16> {
    let Ok(json) = Json::parse(input_json) else { return Vec::new(); };
    match &json.value {
        Value::Null => Vec::new(),
        Value::String(value) => json.utf16(value),
        value => json.stringify(value).encode_utf16().collect(),
    }
}

/// Equivalent to /#\s*d-reach\s*:\s*allow/i.
pub fn skill_trigger_has_allow_marker(raw_input: &str) -> bool {
    let chars: Vec<char> = raw_input.chars().collect();
    let mut start = 0;
    while start < chars.len() {
        if chars[start] != '#' {
            start += 1;
            continue;
        }
        let mut index = start + 1;
        while chars.get(index).is_some_and(|ch| is_js_whitespace(*ch)) {
            index += 1;
        }
        let expected = ['d', '-', 'r', 'e', 'a', 'c', 'h'];
        let mut matched = true;
        for expected_char in expected {
            if !chars
                .get(index)
                .is_some_and(|ch| ch.eq_ignore_ascii_case(&expected_char))
            {
                matched = false;
                break;
            }
            index += 1;
        }
        if !matched {
            start += 1;
            continue;
        }
        while chars.get(index).is_some_and(|ch| is_js_whitespace(*ch)) {
            index += 1;
        }
        if chars.get(index) != Some(&':') {
            start += 1;
            continue;
        }
        index += 1;
        while chars.get(index).is_some_and(|ch| is_js_whitespace(*ch)) {
            index += 1;
        }
        let expected = ['a', 'l', 'l', 'o', 'w'];
        if expected.iter().enumerate().all(|(offset, expected_char)| {
            chars
                .get(index + offset)
                .is_some_and(|ch| ch.eq_ignore_ascii_case(expected_char))
        }) {
            return true;
        }
        start += 1;
    }
    false
}

fn is_js_whitespace(ch: char) -> bool {
    js_compat::is_whitespace(ch)
}

pub fn skill_trigger_is_gated_tool(tool_name: &str) -> bool {
    matches!(tool_name, "web_search" | "fetch_content")
}

pub fn skill_trigger_should_block(
    tool_name: &str,
    raw_input: &str,
    gate_off: bool,
    skill_already_read: bool,
) -> bool {
    if gate_off || !skill_trigger_is_gated_tool(tool_name) || skill_already_read {
        return false;
    }

    // Local resource exemption intentionally applies only to fetch_content.
    if tool_name == "fetch_content" && !contains_http_url(raw_input) {
        return false;
    }

    !skill_trigger_has_allow_marker(raw_input)
}

fn contains_http_url(raw_input: &str) -> bool {
    let bytes = raw_input.as_bytes();
    bytes.windows(7).any(|window| window.eq_ignore_ascii_case(b"http://"))
        || bytes
            .windows(8)
            .any(|window| window.eq_ignore_ascii_case(b"https://"))
}

