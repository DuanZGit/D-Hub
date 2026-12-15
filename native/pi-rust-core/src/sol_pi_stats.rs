use std::collections::HashMap;

#[derive(Clone, Debug)]
enum Json {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Json>),
    Object(Vec<(String, Json)>),
}

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn new(text: &'a str) -> Self { Self { bytes: text.as_bytes(), pos: 0 } }
    fn ws(&mut self) { while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() { self.pos += 1; } }
    fn parse(&mut self) -> Option<Json> {
        self.ws();
        let value = self.value()?;
        self.ws();
        (self.pos == self.bytes.len()).then_some(value)
    }
    fn value(&mut self) -> Option<Json> {
        self.ws();
        match *self.bytes.get(self.pos)? {
            b'n' if self.take(b"null") => Some(Json::Null),
            b't' if self.take(b"true") => Some(Json::Bool(true)),
            b'f' if self.take(b"false") => Some(Json::Bool(false)),
            b'"' => self.string().map(Json::String),
            b'[' => self.array(),
            b'{' => self.object(),
            _ => self.number().map(Json::Number),
        }
    }
    fn take(&mut self, token: &[u8]) -> bool {
        if self.bytes.get(self.pos..self.pos + token.len()) == Some(token) { self.pos += token.len(); true } else { false }
    }
    fn string(&mut self) -> Option<String> {
        if !self.take(b"\"") { return None; }
        let mut out = String::new();
        while let Some(&byte) = self.bytes.get(self.pos) {
            self.pos += 1;
            match byte {
                b'"' => return Some(out),
                b'\\' => {
                    let escape = *self.bytes.get(self.pos)?; self.pos += 1;
                    match escape {
                        b'"' => out.push('"'), b'\\' => out.push('\\'), b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'), b'f' => out.push('\u{c}'), b'n' => out.push('\n'), b'r' => out.push('\r'), b't' => out.push('\t'),
                        b'u' => {
                            let first = self.hex4()?;
                            let scalar = if (0xd800..=0xdbff).contains(&first) {
                                if !self.take(b"\\u") { return None; }
                                let second = self.hex4()?;
                                if !(0xdc00..=0xdfff).contains(&second) { return None; }
                                0x10000 + (((first - 0xd800) as u32) << 10) + (second - 0xdc00) as u32
                            } else { first as u32 };
                            out.push(char::from_u32(scalar)?);
                        }
                        _ => return None,
                    }
                }
                0..=0x1f => return None,
                b if b < 0x80 => out.push(b as char),
                _ => {
                    self.pos -= 1;
                    let rest = std::str::from_utf8(&self.bytes[self.pos..]).ok()?;
                    let ch = rest.chars().next()?; self.pos += ch.len_utf8(); out.push(ch);
                }
            }
        }
        None
    }
    fn hex4(&mut self) -> Option<u16> {
        let text = std::str::from_utf8(self.bytes.get(self.pos..self.pos + 4)?).ok()?;
        let value = u16::from_str_radix(text, 16).ok()?; self.pos += 4; Some(value)
    }
    fn number(&mut self) -> Option<f64> {
        let start = self.pos;
        while self.pos < self.bytes.len() && b"0123456789+-.eE".contains(&self.bytes[self.pos]) { self.pos += 1; }
        if start == self.pos { return None; }
        std::str::from_utf8(&self.bytes[start..self.pos]).ok()?.parse().ok()
    }
    fn array(&mut self) -> Option<Json> {
        self.pos += 1; self.ws(); let mut values = Vec::new();
        if self.take(b"]") { return Some(Json::Array(values)); }
        loop { values.push(self.value()?); self.ws(); if self.take(b"]") { break; } if !self.take(b",") { return None; } }
        Some(Json::Array(values))
    }
    fn object(&mut self) -> Option<Json> {
        self.pos += 1; self.ws(); let mut values = Vec::new();
        if self.take(b"}") { return Some(Json::Object(values)); }
        loop { self.ws(); let key = self.string()?; self.ws(); if !self.take(b":") { return None; } values.push((key, self.value()?)); self.ws(); if self.take(b"}") { break; } if !self.take(b",") { return None; } }
        Some(Json::Object(values))
    }
}

fn get<'a>(value: &'a Json, key: &str) -> Option<&'a Json> {
    if let Json::Object(fields) = value { fields.iter().find(|(k, _)| k == key).map(|(_, v)| v) } else { None }
}
fn js_number(value: Option<&Json>) -> f64 {
    let n = match value {
        None | Some(Json::Null) => 0.0,
        Some(Json::Bool(v)) => if *v { 1.0 } else { 0.0 },
        Some(Json::Number(v)) => *v,
        Some(Json::String(v)) => if v.trim().is_empty() { 0.0 } else { v.trim().parse().unwrap_or(f64::NAN) },
        Some(Json::Array(v)) if v.is_empty() => 0.0,
        Some(Json::Array(v)) if v.len() == 1 => js_number(Some(&v[0])),
        _ => f64::NAN,
    };
    if n.is_finite() { n } else { 0.0 }
}
fn short_tokens(value: f64) -> String {
    let n = value.max(0.0).round();
    if n >= 1_000_000.0 { format_fixed(n / 1_000_000.0, if n >= 10_000_000.0 { 0 } else { 1 }) + "M" }
    else if n >= 10_000.0 { format!("{}k", (n / 1000.0).round() as i64) }
    else if n >= 1000.0 { format_fixed(n / 1000.0, 1) + "k" }
    else { format!("{n:.0}") }
}
fn format_fixed(value: f64, digits: usize) -> String { format!("{value:.digits$}") }
fn comma_number(value: f64) -> String {
    let raw = format!("{:.0}", value);
    let mut out = String::new();
    for (i, ch) in raw.chars().enumerate() { if i > 0 && (raw.len() - i) % 3 == 0 { out.push(','); } out.push(ch); }
    out
}

pub fn render(input_json: &str, mode: &str) -> String {
    let no_data = "SoL-Pi: 本会话还没有省量记录（observation-pack 未触发）";
    let input = match Parser::new(input_json).parse() { Some(v) => v, None => return if mode == "status" { String::new() } else { no_data.to_string() } };
    let ledger = match get(&input, "ledger") { Some(Json::String(s)) => s, _ => "" };
    let input_price = js_number(get(&input, "inputPrice"));
    let cache_price = js_number(get(&input, "cacheReadPrice"));
    let mut avoided = 0.0;
    let mut packs: Vec<(String, f64, u64)> = Vec::new();
    let mut indices = HashMap::<String, usize>::new();
    for line in ledger.split('\n').filter(|line| !line.is_empty()) {
        let entry = match Parser::new(line).parse() { Some(v) => v, None => continue };
        if !matches!(get(&entry, "event"), Some(Json::String(s)) if s == "placeholder") { continue; }
        let removed = js_number(get(&entry, "removedTokens")).max(0.0).round();
        avoided += removed;
        if let Some(Json::String(id)) = get(&entry, "id") {
            let index = *indices.entry(id.clone()).or_insert_with(|| { packs.push((id.clone(), 0.0, 0)); packs.len() - 1 });
            packs[index].1 += removed;
            packs[index].2 += 1;
        }
    }
    if !(avoided > 0.0) { return if mode == "status" { String::new() } else { no_data.to_string() }; }
    if mode == "status" { return format!("· ⚡SoL 省 {} tok（{} 包）", short_tokens(avoided), packs.len()); }
    if mode != "detail" { return String::new(); }
    let money = |price: f64| format!("${:.2}", (avoided / 1_000_000.0) * price);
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
