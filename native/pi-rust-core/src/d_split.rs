use napi_derive::napi;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn parse_array(input: &str) -> Vec<Value> {
    serde_json::from_str::<Value>(input)
        .ok()
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default()
}

/// Walk from a leaf through parentId links. Inputs are normalized nodes containing id and parentId.
#[napi(js_name = "dSplitChainIndices")]
pub fn d_split_chain_indices(nodes_json: String, leaf_id: String) -> String {
    let nodes = parse_array(&nodes_json);
    let mut by_id = HashMap::<String, usize>::new();
    for (index, node) in nodes.iter().enumerate() {
        if let Some(id) = node.get("id").and_then(Value::as_str).filter(|id| !id.is_empty()) {
            // JavaScript Map.set semantics: a later duplicate id replaces the earlier entry.
            by_id.insert(id.to_owned(), index);
        }
    }

    let mut chain = Vec::new();
    let mut seen = HashSet::new();
    let mut current = leaf_id;
    while !current.is_empty() {
        let Some(&index) = by_id.get(&current) else { break };
        if !seen.insert(current.clone()) { break; }
        chain.push(index);
        current = nodes[index]
            .get("parentId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
    }
    chain.reverse();
    serde_json::to_string(&chain).unwrap_or_else(|_| "[]".to_owned())
}

/// Resolve a cut against normalized nodes {id, user}. Returns {index, userCount}.
#[napi(js_name = "dSplitResolveCut")]
pub fn d_split_resolve_cut(nodes_json: String, cut_at: String) -> String {
    let nodes = parse_array(&nodes_json);
    let needle = cut_at.trim();
    let users: Vec<usize> = nodes.iter().enumerate()
        .filter_map(|(index, node)| node.get("user").and_then(Value::as_bool).filter(|v| *v).map(|_| index))
        .collect();
    let index = if !needle.is_empty() && needle.bytes().all(|byte| byte.is_ascii_digit()) {
        // Parse decimal digits without overflowing; an out of range ordinal is unresolved.
        let ordinal = needle.trim_start_matches('0');
        if ordinal.is_empty() { None }
        else { ordinal.parse::<usize>().ok().and_then(|n| n.checked_sub(1)).and_then(|n| users.get(n).copied()) }
    } else {
        nodes.iter().position(|node| node.get("id").and_then(Value::as_str) == Some(needle))
    };
    let result = json!({"index": index, "userCount": users.len()});
    serde_json::to_string(&result).unwrap_or_else(|_| "{\"index\":null,\"userCount\":0}".to_owned())
}

fn is_js_whitespace(ch: char) -> bool {
    matches!(ch as u32,
        0x0009..=0x000D | 0x0020 | 0x00A0 | 0x1680 | 0x2000..=0x200A |
        0x2028..=0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

fn one_line(text: &str, max: usize) -> String {
    let mut clean = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("```") {
        clean.push_str(&rest[..start]);
        let after = &rest[start + 3..];
        if let Some(end) = after.find("```") {
            clean.push(' ');
            rest = &after[end + 3..];
        } else {
            clean.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    clean.push_str(rest);

    let mut without_images = String::new();
    rest = &clean;
    while let Some(start) = rest.find("[Image:") {
        without_images.push_str(&rest[..start]);
        let after = &rest[start + 7..];
        if let Some(end) = after.find(']') {
            without_images.push(' ');
            rest = &after[end + 1..];
        } else {
            without_images.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    without_images.push_str(rest);

    let mut collapsed = String::new();
    let mut pending_space = false;
    for ch in without_images.chars() {
        if is_js_whitespace(ch) {
            if !collapsed.is_empty() { pending_space = true; }
        } else {
            if pending_space { collapsed.push(' '); pending_space = false; }
            collapsed.push(ch);
        }
    }
    let trimmed = collapsed.as_str();
    let mut units = 0usize;
    let mut prefix = String::new();
    let mut truncated = false;
    for ch in trimmed.chars() {
        let width = ch.len_utf16();
        if units + width > max {
            truncated = true;
            break;
        }
        units += width;
        prefix.push(ch);
    }
    if truncated { format!("{prefix}…") } else { trimmed.to_owned() }
}

#[napi(js_name = "dSplitOneLine")]
pub fn d_split_one_line(text: String, max: u32) -> String {
    one_line(&text, max as usize)
}

/// Format already schema-normalized timeline items {id, role, text}, retaining the last max rows.
#[napi(js_name = "dSplitTimeline")]
pub fn d_split_timeline(items_json: String, max: u32) -> String {
    let items = parse_array(&items_json);
    let lines: Vec<String> = items.iter().enumerate().map(|(index, item)| {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("");
        let role = item.get("role").and_then(Value::as_str).unwrap_or("");
        let text = item.get("text").and_then(Value::as_str).unwrap_or("");
        format!("#{} {} {} | {}", index + 1, id, role, one_line(text, 80))
    }).collect();
    let keep = max as usize;
    let start = lines.len().saturating_sub(keep);
    lines[start..].join("\n")
}
