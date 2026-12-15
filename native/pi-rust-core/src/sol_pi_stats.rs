use std::collections::HashMap;
use serde_json::Value;

fn get<'a>(value: &'a Value, key: &str) -> Option<&'a Value> { value.get(key) }
fn js_number(value: Option<&Value>) -> f64 {
    let n = value.map(crate::js_number::number).unwrap_or(0.0);
    if n.is_finite() { n } else { 0.0 }
}
fn short_tokens(value: f64) -> String {
    let n = value.max(0.0).round();
    if n >= 1_000_000.0 { format_fixed(n / 1_000_000.0, if n >= 10_000_000.0 { 0 } else { 1 }) + "M" }
    else if n >= 10_000.0 { format!("{}k", (n / 1000.0).round() as i64) }
    else if n >= 1000.0 { format_fixed(n / 1000.0, 1) + "k" }
    else { format!("{n:.0}") }
}
fn format_fixed(value: f64, digits: usize) -> String { crate::js_number::fixed(value, digits) }
fn comma_number(value: f64) -> String {
    let raw = format!("{:.0}", value);
    let mut out = String::new();
    for (i, ch) in raw.chars().enumerate() { if i > 0 && (raw.len() - i) % 3 == 0 { out.push(','); } out.push(ch); }
    out
}

pub fn render(input_json: &str, mode: &str) -> String {
    let no_data = "SoL-Pi: 本会话还没有省量记录（observation-pack 未触发）";
    let input = match serde_json::from_str::<Value>(input_json) { Ok(v) => v, Err(_) => return if mode == "status" { String::new() } else { no_data.to_string() } };
    let ledger = match get(&input, "ledger") { Some(Value::String(s)) => s, _ => "" };
    let input_price = js_number(get(&input, "inputPrice"));
    let cache_price = js_number(get(&input, "cacheReadPrice"));
    let mut avoided = 0.0;
    let mut packs: Vec<(String, f64, u64)> = Vec::new();
    let mut indices = HashMap::<String, usize>::new();
    for line in ledger.split('\n').filter(|line| !line.is_empty()) {
        let entry = match serde_json::from_str::<Value>(line) { Ok(v) => v, Err(_) => continue };
        if !matches!(get(&entry, "event"), Some(Value::String(s)) if s == "placeholder") { continue; }
        let removed = js_number(get(&entry, "removedTokens")).max(0.0).round();
        avoided += removed;
        if let Some(Value::String(id)) = get(&entry, "id") {
            let index = *indices.entry(id.clone()).or_insert_with(|| { packs.push((id.clone(), 0.0, 0)); packs.len() - 1 });
            packs[index].1 += removed;
            packs[index].2 += 1;
        }
    }
    if !(avoided > 0.0) { return if mode == "status" { String::new() } else { no_data.to_string() }; }
    if mode == "status" { return format!("· ⚡SoL 省 {} tok（{} 包）", short_tokens(avoided), packs.len()); }
    if mode != "detail" { return String::new(); }
    let money = |price: f64| format!("${}", format_fixed((avoided / 1_000_000.0) * price, 2));
    let mut lines = vec![
        "【SoL-Pi 本会话省量（observation-pack）】".to_string(),
        format!("  观察包 {} 个 · 累计少发 {} tokens", packs.len(), comma_number(avoided)),
    ];
    if input_price > 0.0 { lines.push(format!("  换算金额 ≈{}（按输入价 ${}/M）", money(input_price), js_number(get(&input, "inputPrice")))); }
    if cache_price > 0.0 { lines.push(format!("               ≈{}（按缓存价 ${}/M）", money(cache_price), js_number(get(&input, "cacheReadPrice")))); }
    lines.push("  说明：每条 placeholder 事件记一次，数字是「多次请求累计少发」。".to_string());
    packs.sort_by(|a, b| b.1.total_cmp(&a.1));
    if !packs.is_empty() {
        lines.push("  最省的 5 个包：".to_string());
        for (id, tokens, sends) in packs.iter().take(5) { lines.push(format!("    {id}  {} tok / {sends} 次", short_tokens(*tokens))); }
    }
    lines.join("\n")
}
