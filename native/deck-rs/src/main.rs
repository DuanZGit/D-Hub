//! deck-rs —— 决策台生成器的 Rust 实现（deck.py 的等价替代）。
//!
//! 用法: deck-rs <稿子.deck.md> [-o 输出.html] [--no-embed]
//!
//! 与 deck.py 的输出逐字节一致；唯一例外是本地图片内嵌（需要 PIL 缩图）：
//! 遇到「需要内嵌本地图片」时以退出码 3 结束，由调用方回退到 deck.py。

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::exit;

const BADGE: [(&str, &str, &str); 4] = [
    ("a", "badge-a", "立即做"),
    ("b", "badge-b", "需权衡"),
    ("c", "badge-c", "需给信息"),
    ("d", "badge-d", "你来办"),
];

const MACROS: [(&str, &str, &str); 5] = [
    ("试点", "先小范围试一次再定", "先拿一个最小样本跑通，看结果再决定要不要铺开"),
    ("分步", "拆成几步，每步做完给我看", "每一步单独验收，不对就在这一步停"),
    ("延后", "记成待办，以后再说", "现在不做，写进待办，不占当前进度"),
    ("问我", "先给我更多信息再定", "补充背景 / 数据 / 样例后再选，选中后在输入框写想看什么"),
    ("对比", "把两三个方案都做个小样对比", "多花一点时间，各出一份小样并排看"),
];

const BADGE_D_CSS: &str =
    ".badge-d { background: transparent; color: var(--ink-soft); border: var(--ctl-w) dashed var(--ink-soft); }";

// ---------------------------------------------------------------------------
// 有序 JSON 值：保持键的插入顺序，编码格式与 Python json.dumps 一致
// ---------------------------------------------------------------------------

enum J {
    Null,
    Bool(bool),
    Int(i64),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

fn obj_get<'a>(o: &'a [(String, J)], k: &str) -> Option<&'a J> {
    o.iter().find(|(key, _)| key == k).map(|(_, v)| v)
}

fn obj_get_mut<'a>(o: &'a mut Vec<(String, J)>, k: &str) -> Option<&'a mut J> {
    o.iter_mut().find(|(key, _)| key == k).map(|(_, v)| v)
}

/// Python 的 dict 赋值：键已存在则原位替换，否则追加到末尾。
fn obj_set(o: &mut Vec<(String, J)>, k: &str, v: J) {
    if let Some(slot) = obj_get_mut(o, k) {
        *slot = v;
    } else {
        o.push((k.to_string(), v));
    }
}

/// Python 的 setdefault：键已存在则不动。
fn obj_setdefault(o: &mut Vec<(String, J)>, k: &str, v: J) {
    if obj_get(o, k).is_none() {
        o.push((k.to_string(), v));
    }
}

fn obj_remove(o: &mut Vec<(String, J)>, k: &str) -> Option<J> {
    let idx = o.iter().position(|(key, _)| key == k)?;
    Some(o.remove(idx).1)
}

fn py_quote(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn encode_json(v: &J, indent: Option<usize>, level: usize, out: &mut String) {
    match v {
        J::Null => out.push_str("null"),
        J::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        J::Int(n) => out.push_str(&n.to_string()),
        J::Str(s) => py_quote(s, out),
        J::Arr(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            match indent {
                None => {
                    out.push('[');
                    for (i, it) in items.iter().enumerate() {
                        if i > 0 {
                            out.push_str(", ");
                        }
                        encode_json(it, None, 0, out);
                    }
                    out.push(']');
                }
                Some(width) => {
                    let pad = " ".repeat((level + 1) * width);
                    let close = " ".repeat(level * width);
                    out.push_str("[\n");
                    for (i, it) in items.iter().enumerate() {
                        if i > 0 {
                            out.push_str(",\n");
                        }
                        out.push_str(&pad);
                        encode_json(it, indent, level + 1, out);
                    }
                    out.push('\n');
                    out.push_str(&close);
                    out.push(']');
                }
            }
        }
        J::Obj(entries) => {
            if entries.is_empty() {
                out.push_str("{}");
                return;
            }
            match indent {
                None => {
                    out.push('{');
                    for (i, (k, val)) in entries.iter().enumerate() {
                        if i > 0 {
                            out.push_str(", ");
                        }
                        py_quote(k, out);
                        out.push_str(": ");
                        encode_json(val, None, 0, out);
                    }
                    out.push('}');
                }
                Some(width) => {
                    let pad = " ".repeat((level + 1) * width);
                    let close = " ".repeat(level * width);
                    out.push_str("{\n");
                    for (i, (k, val)) in entries.iter().enumerate() {
                        if i > 0 {
                            out.push_str(",\n");
                        }
                        out.push_str(&pad);
                        py_quote(k, out);
                        out.push_str(": ");
                        encode_json(val, indent, level + 1, out);
                    }
                    out.push('\n');
                    out.push_str(&close);
                    out.push('}');
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 简写稿解析
// ---------------------------------------------------------------------------

struct Page {
    title: String,
    sub: Vec<String>,
    hero: String,
    hero_caption: String,
    record: bool,
}

fn split2(s: &str) -> (String, String) {
    match s.find('|') {
        Some(i) => (s[..i].trim().to_string(), s[i + 1..].trim().to_string()),
        None => (s.trim().to_string(), String::new()),
    }
}

fn parse_head(head: &str) -> Option<(char, String, String)> {
    let mut chars = head.chars().peekable();
    let first = *chars.peek()?;
    if !matches!(first, 'a'..='d' | 'A'..='D') {
        return None;
    }
    chars.next();
    let mut digits = String::new();
    while let Some(&c) = chars.peek() {
        if c.is_ascii_digit() {
            digits.push(c);
            chars.next();
        } else {
            break;
        }
    }
    if digits.is_empty() {
        return None;
    }
    let mut saw_space = false;
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            saw_space = true;
            chars.next();
        } else {
            break;
        }
    }
    if !saw_space {
        return None;
    }
    let rest: String = chars.collect();
    Some((first.to_ascii_lowercase(), digits, rest.trim().to_string()))
}

/// Python `re.fullmatch(r"(\+\S+\s*)+", s)` 的判定 + `re.findall(r"\+(\S+)", s)` 的取名。
fn macro_names(s: &str) -> Option<Vec<String>> {
    if s.is_empty() {
        return None;
    }
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0usize;
    let mut names = Vec::new();
    while i < chars.len() {
        if chars[i] != '+' {
            return None;
        }
        i += 1;
        let start = i;
        while i < chars.len() && !chars[i].is_whitespace() {
            i += 1;
        }
        if i == start {
            return None;
        }
        names.push(chars[start..i].iter().collect::<String>());
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1;
        }
    }
    if names.is_empty() {
        None
    } else {
        Some(names)
    }
}

fn option(key: String, label: String, note: String) -> J {
    J::Obj(vec![
        ("key".to_string(), J::Str(key)),
        ("label".to_string(), J::Str(label)),
        ("note".to_string(), J::Str(note)),
    ])
}

fn parse(text: &str) -> Result<(Page, Vec<J>), String> {
    let mut page = Page {
        title: String::new(),
        sub: Vec::new(),
        hero: String::new(),
        hero_caption: String::new(),
        record: true,
    };
    let mut items: Vec<J> = Vec::new();
    let mut cur: Option<usize> = None;

    for raw in text.lines() {
        let line = raw.trim_end();
        let s = line.trim();

        if cur.is_none() && s.starts_with("# ") && !s.starts_with("## ") {
            page.title = s[2..].trim().to_string();
            continue;
        }
        if cur.is_none() && s.starts_with('>') {
            page.sub.push(s[1..].trim().to_string());
            continue;
        }
        if cur.is_none() && s.starts_with("hero:") {
            let (a, b) = split2(&s[5..]);
            page.hero = a;
            page.hero_caption = b;
            continue;
        }
        if cur.is_none() && s.starts_with("record:") {
            let v = s[7..].trim().to_lowercase();
            page.record = !matches!(v.as_str(), "off" | "no" | "false" | "0");
            continue;
        }
        if s.starts_with("## ") {
            let head = s[3..].trim();
            let (letter, num, title) = match parse_head(head) {
                Some(v) => v,
                None => return Err(format!("卡片标题要以 a1/b2/c3/d1 这类编号开头：{}", head)),
            };
            let (badge_cls, word) = BADGE
                .iter()
                .find(|(l, _, _)| *l == letter.to_string())
                .map(|(_, b, w)| (*b, *w))
                .unwrap();
            let obj = J::Obj(vec![
                ("id".to_string(), J::Str(format!("{}{}", letter, num))),
                ("badge".to_string(), J::Str(badge_cls.to_string())),
                (
                    "badgeText".to_string(),
                    J::Str(format!("{}{} · {}", letter, num, word)),
                ),
                ("title".to_string(), J::Str(title)),
                ("_desc".to_string(), J::Arr(Vec::new())),
                ("options".to_string(), J::Arr(Vec::new())),
                ("_other".to_string(), J::Bool(true)),
                ("_ignore".to_string(), J::Bool(true)),
            ]);
            items.push(obj);
            cur = Some(items.len() - 1);
            continue;
        }
        let idx = match cur {
            Some(i) => i,
            None => continue,
        };
        let cur_obj = match &mut items[idx] {
            J::Obj(o) => o,
            _ => unreachable!(),
        };

        if s == "multi" {
            obj_set(cur_obj, "multi", J::Bool(true));
        } else if s.starts_with("img:") {
            let (src, cap) = split2(&s[4..]);
            obj_set(
                cur_obj,
                "image",
                J::Obj(vec![
                    ("src".to_string(), J::Str(src)),
                    ("caption".to_string(), J::Str(cap)),
                ]),
            );
        } else if s.starts_with("gal:") {
            let (src, cap) = split2(&s[4..]);
            obj_setdefault(cur_obj, "gallery", J::Arr(Vec::new()));
            if let Some(J::Arr(list)) = obj_get_mut(cur_obj, "gallery") {
                list.push(J::Obj(vec![
                    ("src".to_string(), J::Str(src)),
                    ("caption".to_string(), J::Str(cap)),
                ]));
            }
        } else if s.starts_with("link:") {
            let (lab, url) = split2(&s[5..]);
            obj_setdefault(cur_obj, "links", J::Arr(Vec::new()));
            if let Some(J::Arr(list)) = obj_get_mut(cur_obj, "links") {
                list.push(J::Obj(vec![
                    ("label".to_string(), J::Str(lab)),
                    ("url".to_string(), J::Str(url)),
                ]));
            }
        } else if s.starts_with("cmp:") {
            let cells: Vec<J> = s[4..]
                .split('|')
                .map(|c| J::Str(c.trim().to_string()))
                .collect();
            obj_setdefault(
                cur_obj,
                "compare",
                J::Obj(vec![
                    ("headers".to_string(), J::Null),
                    ("rows".to_string(), J::Arr(Vec::new())),
                ]),
            );
            if let Some(J::Obj(cmp)) = obj_get_mut(cur_obj, "compare") {
                let headers_null = matches!(obj_get(cmp, "headers"), Some(J::Null));
                if headers_null {
                    obj_set(cmp, "headers", J::Arr(cells));
                } else if let Some(J::Arr(rows)) = obj_get_mut(cmp, "rows") {
                    rows.push(J::Arr(cells));
                }
            }
        } else if s.starts_with("sub!:") || s.starts_with("sub:") {
            let off = s.starts_with("sub!:");
            let lab = if off {
                s[5..].trim().to_string()
            } else {
                s[4..].trim().to_string()
            };
            obj_setdefault(cur_obj, "subItems", J::Arr(Vec::new()));
            let n = if let Some(J::Arr(subs)) = obj_get_mut(cur_obj, "subItems") {
                let n = subs.len() + 1;
                subs.push(J::Obj(vec![
                    ("key".to_string(), J::Str(format!("s{}", n))),
                    ("label".to_string(), J::Str(lab)),
                    ("checked".to_string(), J::Bool(!off)),
                ]));
                n
            } else {
                0
            };
            let _ = n;
            obj_set(cur_obj, "isChecklist", J::Bool(true));
        } else if s.starts_with("ph:") {
            obj_set(
                cur_obj,
                "customPlaceholder",
                J::Str(s[3..].trim().to_string()),
            );
        } else if s == "-other" || s == "-ignore" {
            let key = format!("_{}", &s[1..]);
            obj_set(cur_obj, &key, J::Bool(false));
        } else if let Some(names) = macro_names(s) {
            for name in names {
                let hit = MACROS.iter().find(|(k, _, _)| *k == name);
                let (lab, note) = match hit {
                    Some((_, l, n)) => (*l, *n),
                    None => {
                        let avail: Vec<String> =
                            MACROS.iter().map(|(k, _, _)| format!("+{}", k)).collect();
                        return Err(format!(
                            "未知的推进方式 +{}，可用：{}",
                            name,
                            avail.join(" ")
                        ));
                    }
                };
                let len = match obj_get(cur_obj, "options") {
                    Some(J::Arr(a)) => a.len(),
                    _ => 0,
                };
                if let Some(J::Arr(opts)) = obj_get_mut(cur_obj, "options") {
                    opts.push(option(
                        format!("o{}", len + 1),
                        lab.to_string(),
                        note.to_string(),
                    ));
                }
            }
        } else if s.starts_with("* ") || s.starts_with("- ") {
            let (mut lab, note) = split2(&s[2..]);
            let star = s.starts_with('*');
            if star && !lab.contains("推荐") {
                lab.push_str("（推荐）");
            }
            if star && obj_get(cur_obj, "defaultOpt").is_some() {
                let multi_truthy = matches!(obj_get(cur_obj, "multi"), Some(J::Bool(true)));
                if !multi_truthy {
                    let id = match obj_get(cur_obj, "id") {
                        Some(J::Str(id)) => id.clone(),
                        _ => String::new(),
                    };
                    return Err(format!(
                        "{} 有多个推荐项，单选卡只能有一个（多选卡请先写 multi）",
                        id
                    ));
                }
            }
            let len = match obj_get(cur_obj, "options") {
                Some(J::Arr(a)) => a.len(),
                _ => 0,
            };
            let key = format!("o{}", len + 1);
            if let Some(J::Arr(opts)) = obj_get_mut(cur_obj, "options") {
                opts.push(option(key.clone(), lab, note));
            }
            if star {
                obj_setdefault(cur_obj, "_defaults", J::Arr(Vec::new()));
                if let Some(J::Arr(d)) = obj_get_mut(cur_obj, "_defaults") {
                    d.push(J::Str(key.clone()));
                }
                obj_setdefault(cur_obj, "defaultOpt", J::Str(key));
            }
        } else if let Some(J::Arr(desc)) = obj_get_mut(cur_obj, "_desc") {
            desc.push(J::Str(s.to_string()));
        }
    }

    // 收尾处理
    for it in items.iter_mut() {
        let obj = match it {
            J::Obj(o) => o,
            _ => continue,
        };
        let desc_joined = match obj_remove(obj, "_desc") {
            Some(J::Arr(parts)) => parts
                .iter()
                .map(|p| match p {
                    J::Str(s) => s.clone(),
                    _ => String::new(),
                })
                .collect::<Vec<_>>()
                .join("\n"),
            _ => String::new(),
        };
        let paras = desc_joined.trim();
        let collapsed = collapse_newlines(paras);
        let desc = collapsed
            .replace("\n\n", "<br><br>")
            .replace('\n', "");
        obj_set(obj, "desc", J::Str(desc));

        if matches!(obj_remove(obj, "_other"), Some(J::Bool(true))) {
            if let Some(J::Arr(opts)) = obj_get_mut(obj, "options") {
                opts.push(option(
                    "other".to_string(),
                    "其他（我自己指定）".to_string(),
                    "选中后在下方输入框填写你的要求".to_string(),
                ));
            }
        }
        if matches!(obj_remove(obj, "_ignore"), Some(J::Bool(true))) {
            if let Some(J::Arr(opts)) = obj_get_mut(obj, "options") {
                opts.push(option(
                    "ignore".to_string(),
                    "忽略/跳过".to_string(),
                    "暂不处理，维持现状".to_string(),
                ));
            }
        }
        obj_remove(obj, "_defaults");

        if obj_get(obj, "defaultOpt").is_none() {
            let fallback = match obj_get(obj, "options") {
                Some(J::Arr(opts)) => match opts.first() {
                    Some(J::Obj(o)) => match obj_get(o, "key") {
                        Some(J::Str(k)) => k.clone(),
                        _ => "ignore".to_string(),
                    },
                    _ => "ignore".to_string(),
                },
                _ => "ignore".to_string(),
            };
            obj_set(obj, "defaultOpt", J::Str(fallback));
        }

        let compare_empty_rows = match obj_get(obj, "compare") {
            Some(J::Obj(c)) => match obj_get(c, "rows") {
                Some(J::Arr(rows)) => rows.is_empty(),
                _ => false,
            },
            _ => false,
        };
        if compare_empty_rows {
            obj_remove(obj, "compare");
        }

        let real = match obj_get(obj, "options") {
            Some(J::Arr(opts)) => opts
                .iter()
                .filter(|o| match o {
                    J::Obj(oo) => match obj_get(oo, "key") {
                        Some(J::Str(k)) => k != "other" && k != "ignore",
                        _ => true,
                    },
                    _ => false,
                })
                .count(),
            _ => 0,
        };
        if real < 2 {
            let id = match obj_get(obj, "id") {
                Some(J::Str(id)) => id.clone(),
                _ => String::new(),
            };
            eprintln!("提醒：{} 只有不到 2 个实际选项", id);
        }
    }

    if page.title.is_empty() {
        return Err("缺少页面标题（第一行写 # 标题）".to_string());
    }
    if items.is_empty() {
        return Err("一张卡都没有（用 ## a1 标题 开卡）".to_string());
    }
    Ok((page, items))
}

/// Python `re.sub(r"\n{2,}", "\n\n", s)`：把两个以上连续换行压成两个。
fn collapse_newlines(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            let start = i;
            while i < bytes.len() && bytes[i] == b'\n' {
                i += 1;
            }
            if i - start >= 2 {
                out.push_str("\n\n");
            } else {
                out.push('\n');
            }
        } else {
            let ch = s[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

fn esc(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// 找到 `needle` 开头到其后的第一个 `tail`（含 tail）的区间，返回 (start, end)。
fn find_span(html: &str, needle: &str, tail: &str) -> Option<(usize, usize)> {
    let start = html.find(needle)?;
    let from = start + needle.len();
    let rel = html[from..].find(tail)?;
    Some((start, from + rel + tail.len()))
}

fn render(page: &Page, items: &[J], template: &str) -> Result<String, String> {
    let mut html = template.to_string();
    html = html.replace("{{PAGE_TITLE}}", &esc(&page.title));
    html = html.replace("{{PAGE_SUBTITLE}}", &esc(&page.sub.join(" ")));

    let mut data = String::new();
    encode_json(&J::Arr(items.to_vec()), Some(2), 0, &mut data);
    let data = data.replace("</", "<\\/");
    let (s, e) = find_span(&html, "const initialItemsData = [", "\n    ];")
        .ok_or_else(|| "模板里找不到 initialItemsData，模板结构变了".to_string())?;
    let repl = format!("const initialItemsData = {};", data);
    html.replace_range(s..e, &repl);

    let mut extra = String::new();
    encode_json(
        &J::Obj(vec![
            ("hero".to_string(), J::Str(page.hero.clone())),
            (
                "heroCaption".to_string(),
                J::Str(page.hero_caption.clone()),
            ),
            ("attachRecord".to_string(), J::Bool(page.record)),
        ]),
        None,
        0,
        &mut extra,
    );
    let (s, e) = find_span(&html, "const PAGE_EXTRA = {", "\n    };")
        .ok_or_else(|| "模板里找不到 PAGE_EXTRA，模板结构变了".to_string())?;
    let repl = format!("const PAGE_EXTRA = {};", extra);
    html.replace_range(s..e, &repl);

    if !html.contains(".badge-d") {
        html = html.replace(
            ".badge-other {",
            &format!("{}\n    .badge-other {{", BADGE_D_CSS),
        );
    }
    Ok(html)
}

// 让 J 可克隆：只在渲染时整体借给 encode_json，用轻量引用复制即可。
impl Clone for J {
    fn clone(&self) -> Self {
        match self {
            J::Null => J::Null,
            J::Bool(b) => J::Bool(*b),
            J::Int(n) => J::Int(*n),
            J::Str(s) => J::Str(s.clone()),
            J::Arr(a) => J::Arr(a.clone()),
            J::Obj(o) => J::Obj(o.clone()),
        }
    }
}

// ---------------------------------------------------------------------------
// 图片路径处理与主流程
// ---------------------------------------------------------------------------

fn expanduser(p: &str) -> String {
    if p == "~" {
        return env::var("HOME").unwrap_or_else(|_| "~".to_string());
    }
    if let Some(rest) = p.strip_prefix("~/") {
        if let Ok(home) = env::var("HOME") {
            return format!("{}/{}", home, rest);
        }
    }
    p.to_string()
}

struct Fixer<'a> {
    spec_dir: &'a Path,
    no_embed: bool,
    missing: Vec<String>,
    needs_embed: bool,
}

impl<'a> Fixer<'a> {
    fn fix(&mut self, src: &str, where_: &str) -> String {
        if src.is_empty()
            || src.starts_with("http:")
            || src.starts_with("https:")
            || src.starts_with("data:")
        {
            return src.to_string();
        }
        let expanded = expanduser(src);
        let p = if Path::new(&expanded).is_absolute() {
            PathBuf::from(&expanded)
        } else {
            self.spec_dir.join(&expanded)
        };
        if !p.exists() {
            self.missing.push(format!("{}: {}", where_, src));
            return src.to_string();
        }
        if self.no_embed {
            return src.to_string();
        }
        // 本地图内嵌需要 PIL 缩图，交给 python 回退路径
        self.needs_embed = true;
        src.to_string()
    }
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let stem = match name.rfind('.') {
        Some(i) if i > 0 => name[..i].to_string(),
        _ => name.clone(),
    };
    let parent = path.parent().map(|p| p.to_path_buf());
    let new_name = format!("{}{}", stem, suffix);
    match parent {
        Some(par) if !par.as_os_str().is_empty() => par.join(new_name),
        _ => PathBuf::from(new_name),
    }
}

fn with_suffix_empty(path: &Path) -> PathBuf {
    with_suffix(path, "")
}

fn strip_dot_slash(s: &str) -> String {
    let mut out = s;
    while let Some(rest) = out.strip_prefix("./") {
        out = rest;
    }
    out.to_string()
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut spec_arg: Option<String> = None;
    let mut out_arg: Option<String> = None;
    let mut no_embed = false;
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        if a == "-o" || a == "--out" {
            i += 1;
            if i >= args.len() {
                eprintln!("argument -o/--out: expected one argument");
                exit(2);
            }
            out_arg = Some(args[i].clone());
        } else if let Some(v) = a.strip_prefix("--out=") {
            out_arg = Some(v.to_string());
        } else if a == "--no-embed" {
            no_embed = true;
        } else if a == "-h" || a == "--help" {
            println!("usage: deck-rs [-h] [-o OUT] [--no-embed] spec");
            exit(0);
        } else if a.starts_with('-') && a != "-" {
            eprintln!("unrecognized arguments: {}", a);
            exit(2);
        } else if spec_arg.is_none() {
            spec_arg = Some(a.clone());
        } else {
            eprintln!("unrecognized arguments: {}", a);
            exit(2);
        }
        i += 1;
    }
    let spec_str = match spec_arg {
        Some(s) => s,
        None => {
            eprintln!("the following arguments are required: spec");
            exit(2);
        }
    };
    let spec = PathBuf::from(&spec_str);
    let out = match out_arg {
        Some(o) => PathBuf::from(&o),
        None => {
            let name = spec
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            if name.ends_with(".deck.md") {
                with_suffix(&with_suffix_empty(&spec), ".html")
            } else {
                with_suffix(&spec, ".html")
            }
        }
    };

    let text = match fs::read_to_string(&spec) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("deck-rs: 读取 {} 失败：{}", spec_str, e);
            exit(1);
        }
    };
    let (mut page, mut items) = match parse(&text) {
        Ok(v) => v,
        Err(msg) => {
            eprintln!("{}", msg);
            exit(1);
        }
    };

    let spec_dir = spec
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from(""));
    let mut fixer = Fixer {
        spec_dir: &spec_dir,
        no_embed,
        missing: Vec::new(),
        needs_embed: false,
    };

    for it in items.iter_mut() {
        let (id, image_src, gallery_srcs) = match it {
            J::Obj(o) => {
                let id = match obj_get(o, "id") {
                    Some(J::Str(s)) => s.clone(),
                    _ => String::new(),
                };
                let image_src = match obj_get(o, "image") {
                    Some(J::Obj(img)) => match obj_get(img, "src") {
                        Some(J::Str(s)) => Some(s.clone()),
                        _ => None,
                    },
                    _ => None,
                };
                let mut gal = Vec::new();
                if let Some(J::Arr(list)) = obj_get(o, "gallery") {
                    for g in list {
                        if let J::Obj(go) = g {
                            if let Some(J::Str(s)) = obj_get(go, "src") {
                                gal.push(s.clone());
                            }
                        }
                    }
                }
                (id, image_src, gal)
            }
            _ => (String::new(), None, Vec::new()),
        };
        if let Some(src) = image_src {
            let fixed = fixer.fix(&src, &id);
            if let J::Obj(o) = it {
                if let Some(J::Obj(img)) = obj_get_mut(o, "image") {
                    obj_set(img, "src", J::Str(fixed));
                }
            }
        }
        if !gallery_srcs.is_empty() {
            let mut fixed_list = Vec::new();
            for src in &gallery_srcs {
                fixed_list.push(fixer.fix(src, &id));
            }
            if let J::Obj(o) = it {
                if let Some(J::Arr(list)) = obj_get_mut(o, "gallery") {
                    for (g, fixed) in list.iter_mut().zip(fixed_list.into_iter()) {
                        if let J::Obj(go) = g {
                            obj_set(go, "src", J::Str(fixed));
                        }
                    }
                }
            }
        }
    }
    let hero_fixed = fixer.fix(&page.hero, "hero");
    page.hero = hero_fixed;

    if fixer.needs_embed {
        eprintln!("deck-rs: needs-embed");
        exit(3);
    }

    let template_path = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("decision-deck-template.html")))
        .unwrap_or_else(|| PathBuf::from("decision-deck-template.html"));
    let template = match fs::read_to_string(&template_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!(
                "deck-rs: 读取模板 {} 失败：{}",
                template_path.display(),
                e
            );
            exit(1);
        }
    };
    let html = match render(&page, &items, &template) {
        Ok(h) => h,
        Err(msg) => {
            eprintln!("{}", msg);
            exit(1);
        }
    };
    if let Err(e) = fs::write(&out, &html) {
        eprintln!("deck-rs: 写入 {} 失败：{}", out.display(), e);
        exit(1);
    }
    let size = fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    let kb = size / 1024;
    let opt_total: usize = items
        .iter()
        .map(|it| match it {
            J::Obj(o) => match obj_get(o, "options") {
                Some(J::Arr(opts)) => opts.len(),
                _ => 0,
            },
            _ => 0,
        })
        .sum();
    println!(
        "{}  {} 张卡，{} 个选项，{} KB",
        strip_dot_slash(&out.to_string_lossy()),
        items.len(),
        opt_total,
        kb
    );
    for m in &fixer.missing {
        eprintln!("提醒：图片不存在 {}", m);
    }
}
