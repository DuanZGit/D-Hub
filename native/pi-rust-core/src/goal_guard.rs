const RULE: &str = "新请求若偏离上面这个目标，先用一句话确认再动手（「这偏离了 X：插队做，还是先记成待办？」），不要默默换题。\n每完成一段工作，回头看一眼目标，说清「离目标还差什么」。";

pub fn parse_command(args: &str) -> String {
    let text = args.trim_matches(crate::js_number::whitespace);
    let (action, goal) = if text.is_empty() {
        ("show", "")
    } else if text == "clear" || text == "清除" {
        ("clear", "")
    } else {
        ("set", text)
    };

    format!(
        "{{\"action\":\"{action}\",\"goal\":\"{}\"}}",
        escape_json(goal)
    )
}

pub fn build_prompt(system_prompt: &str, goal: &str) -> String {
    format!("{system_prompt}\n\n## 本会话目标\n{goal}\n\n{RULE}")
}

fn escape_json(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '"' => escaped.push_str("\\\""),
            '\\' => escaped.push_str("\\\\"),
            '\u{08}' => escaped.push_str("\\b"),
            '\u{0C}' => escaped.push_str("\\f"),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            character if character <= '\u{1F}' => {
                use std::fmt::Write;
                write!(&mut escaped, "\\u{:04x}", character as u32).unwrap();
            }
            character => escaped.push(character),
        }
    }
    escaped
}
