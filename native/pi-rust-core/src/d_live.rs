use serde_json::Value;

pub fn human_from_seg(input_json: &str) -> String {
    let text = serde_json::from_str::<Value>(input_json)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| input_json.to_owned());
    let mut text = text.trim().to_owned();
    if text.is_empty() || is_noise(&text) {
        return String::new();
    }

    // JS 的正则取最后一段非分隔符文本及可选句末标点。
    let chars: Vec<char> = text.chars().collect();
    if let Some(last) = chars.iter().rposition(|c| "。！？!?".contains(*c)) {
        let start = chars[..last].iter().rposition(|c| "。！？!?；;\n".contains(*c)).map_or(0, |i| i + 1);
        text = chars[start..].iter().collect();
    } else if let Some(last) = chars.iter().rposition(|c| "；;\n".contains(*c)) {
        text = chars[last + 1..].iter().collect();
    }
    text = text.trim().to_owned();
    text.retain(|c| !"`*_#>$|\\\"'".contains(c));
    text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    for prefix in ["我们", "我", "您", "你", "他", "她"] {
        if let Some(rest) = text.strip_prefix(prefix) {
            text = rest.trim().to_owned();
            break;
        }
    }

    let zh = text.chars().filter(|c| ('\u{4e00}'..='\u{9fa5}').contains(c)).count();
    if zh < 4 || zh * 2 < text.encode_utf16().count() {
        return String::new();
    }
    let units = text.encode_utf16().count();
    if units > 26 {
        text = format!("…{}", suffix_utf16(&text, 25));
    }
    if has_terminal_punctuation(&text) { text } else { format!("{text}。") }
}

pub fn split_long(text: &str, limit: u32) -> Vec<String> {
    let mut rest = text.trim().to_owned();
    if rest.is_empty() { return Vec::new(); }
    let max = (limit as usize).max(1);
    let mut out = Vec::new();
    while rest.encode_utf16().count() > max {
        let head: Vec<char> = prefix_utf16(&rest, max).chars().collect();
        let mut cut = None;
        for i in (7..head.len()).rev() {
            if "，,、；;：:。！？!?".contains(head[i]) { cut = Some(i); break; }
        }
        let cut = cut.unwrap_or_else(|| head.len().saturating_sub(1));
        let piece = head[..=cut].iter().collect::<String>();
        let piece = piece.trim_end_matches(|c: char| matches!(c, '，' | ',' | '、' | '；' | ';' | '：' | ':' | ' ' | '\t' | '\n' | '\r'));
        out.push(with_terminal_punctuation(piece));
        rest = suffix_after_utf16(&rest, head[..=cut].iter().map(|c| c.len_utf16()).sum()).trim().to_owned();
    }
    if !rest.is_empty() { out.push(with_terminal_punctuation(&rest)); }
    out
}

pub fn is_noise(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("context breakdown")
        || lower.contains("compressed blocks")
        || lower.contains("openviking-context")
        || lower.contains("openviking context")
        || lower.contains("[acp]")
        || contains_compressed_marker(text)
        || lower.contains("<acp")
        || lower.contains("viking://")
        || contains_user_said_marker(text)
}

pub fn describe_tool(name: &str, args_json: &str) -> String {
    let args: Value = serde_json::from_str(args_json).unwrap_or(Value::Null);
    if name == "bash" {
        return bash_intent(args.get("command").map(js_string).unwrap_or_default());
    }
    let label = tool_label(name).unwrap_or(name);
    let keys = tool_args(name);
    for key in keys {
        let Some(value) = args.get(*key) else { continue; };
        if value.is_null() { continue; }
        let mut value = if matches!(*key, "path" | "url" | "uris") {
            let selected = value.as_array().and_then(|a| a.first()).unwrap_or(value);
            short_name(&js_string(selected))
        } else { js_string(value) };
        value = value.split_whitespace().collect::<Vec<_>>().join(" ");
        if value.encode_utf16().count() > 28 {
            value = format!("{}…", prefix_utf16(&value, 27));
        }
        if !value.chars().any(|c| ('\u{4e00}'..='\u{9fa5}').contains(&c)) { return label.to_owned(); }
        return if value.is_empty() { label.to_owned() } else { format!("{label} {value}") };
    }
    label.to_owned()
}

fn with_terminal_punctuation(text: &str) -> String {
    if has_terminal_punctuation(text) { text.to_owned() } else { format!("{text}。") }
}

fn has_terminal_punctuation(text: &str) -> bool {
    text.chars().last().is_some_and(|c| matches!(c, '。' | '！' | '？' | '!' | '?'))
}

fn prefix_utf16(text: &str, count: usize) -> String {
    text.chars().scan(0usize, |units, c| {
        let width = c.len_utf16();
        if *units + width > count { None } else { *units += width; Some(c) }
    }).collect()
}

fn suffix_utf16(text: &str, count: usize) -> String {
    let total = text.encode_utf16().count();
    let skip = total.saturating_sub(count);
    text.chars().scan(0usize, |units, c| {
        let start = *units;
        *units += c.len_utf16();
        if start >= skip { Some(c) } else { None }
    }).collect()
}

fn suffix_after_utf16(text: &str, count: usize) -> String {
    let mut units = 0usize;
    text.chars().filter(|character| {
        let start = units;
        units += character.len_utf16();
        start >= count
    }).collect()
}

fn contains_compressed_marker(text: &str) -> bool {
    let lower = text.to_lowercase();
    let Some(i) = lower.find("compressed m") else { return false; };
    lower[i + 12..].chars().next().is_some_and(|c| c.is_ascii_digit())
}

fn contains_user_said_marker(text: &str) -> bool {
    let lower = text.to_lowercase();
    let Some(i) = lower.find("user said (m") else { return false; };
    lower[i + 12..].chars().next().is_some_and(|c| c.is_ascii_digit())
}

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(v) => v.to_string(),
        Value::Number(v) => v.to_string(),
        Value::String(v) => v.clone(),
        Value::Array(values) => values.iter().map(|v| if v.is_null() { String::new() } else { js_string(v) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

fn short_name(path: &str) -> String {
    if path.is_empty() { return String::new(); }
    let stripped = strip_http_host(path);
    let base = stripped.split('/').filter(|s| !s.is_empty()).last().unwrap_or(stripped);
    strip_extension(base, "ts|tsx|js|jsx|mjs|cjs|json|md|py|css|html|ya?ml|sh|db|log")
}

fn strip_http_host(path: &str) -> &str {
    for prefix in ["http://", "https://"] {
        if let Some(rest) = path.strip_prefix(prefix) {
            return rest.find('/').map(|i| &rest[i + 1..]).unwrap_or(path);
        }
    }
    path
}

fn base_name(path: &str) -> String {
    let base = path.split('/').filter(|s| !s.is_empty()).last().unwrap_or(path);
    strip_extension(base, "ts|tsx|js|jsx|mjs|cjs|json|md|py|css|html|ya?ml|sh|log|txt|db")
}

fn strip_extension(name: &str, extensions: &str) -> String {
    let lower = name.to_lowercase();
    for ext in extensions.split('|') {
        if ext.contains("?") { continue; }
        let suffix = format!(".{ext}");
        if lower.ends_with(&suffix) { return name[..name.len() - suffix.len()].to_owned(); }
    }
    if lower.ends_with(".yaml") || lower.ends_with(".yml") {
        return name[..name.rfind('.').unwrap_or(name.len())].to_owned();
    }
    name.to_owned()
}

fn tool_label(name: &str) -> Option<&'static str> {
    Some(match name {
        "read" => "看一眼", "write" => "写个文件", "edit" => "改几行", "bash" => "跑一条命令",
        "grep" => "在文件里找", "find" => "找文件", "ls" => "看目录", "web_search" => "上网搜",
        "fetch_content" => "打开网页", "source_check" => "核对说法", "get_search_content" => "翻搜索结果",
        "d_reach" => "上网查一下", "d_reach_fetch" => "打开链接", "d_reach_social" => "刷社交平台",
        "d_reach_decide" => "看证据下判断", "d_reach_quota" => "看还剩多少额度", "codemode" => "连着做几步",
        "Agent" => "派人去干", "get_subagent_result" => "收手下结果", "steer_subagent" => "给手下补话",
        "TaskCreate" => "记个待办", "TaskUpdate" => "更新待办", "TaskList" => "看待办", "TaskGet" => "读待办",
        "TaskClaim" => "领一件事", "LoopCreate" => "挂个定时", "LoopList" => "看定时", "LoopUpdate" => "改定时",
        "LoopDelete" => "停定时", "MonitorCreate" => "放后台跑", "MonitorList" => "看后台进度", "MonitorStop" => "停后台",
        "safe_restart" | "d_restart" => "重启服务", "skill_search" => "找有没有现成的办法", "openviking_find" => "翻记忆",
        "openviking_search" => "搜记忆", "openviking_read" => "读记忆", "openviking_remember" => "记下来",
        "openviking_write" => "写进记忆", "openviking_edit" => "改记忆", "openviking_add_resource" => "存份资料",
        "openviking_health" => "看记忆好不好使", "visual_explainer" => "画个解释页", "diagram" => "画张图",
        "plan_mode_question" => "问你怎么选", "plan_mode_complete" => "交份计划", "request_secret" => "跟你要个密钥",
        "WorkflowCreate" => "搭条流程", "WorkflowTransition" => "往下推一步", "WorkflowRevise" => "改流程",
        _ => return None,
    })
}

fn tool_args(name: &str) -> &'static [&'static str] {
    match name {
        "read" | "write" | "edit" | "ls" => &["path"], "grep" | "find" => &["pattern"],
        "web_search" | "d_reach" | "d_reach_social" | "skill_search" | "openviking_search" | "openviking_find" => &["query"],
        "fetch_content" | "d_reach_fetch" => &["url"], "openviking_read" => &["uris"],
        "openviking_write" | "openviking_edit" => &["uri"], "Agent" | "MonitorCreate" => &["description"],
        "TaskCreate" => &["subject"], "visual_explainer" => &["topic"], _ => &[],
    }
}

fn bash_intent(command: String) -> String {
    let c = command.trim();
    if c.is_empty() { return "跑一条命令".into(); }
    let args: Vec<&str> = c.split(|ch: char| ch.is_whitespace() || "|;&<>()".contains(ch)).filter(|s| !s.is_empty()).collect();
    let rest: Vec<&str> = args.iter().copied().filter(|w| !w.starts_with('-') && !w.starts_with('+') && !is_devnull(w)).collect();
    let lower = c.to_lowercase();
    if has_word(&lower, &["grep", "rg", "ag", "ack"]) {
        let pat = rest.iter().find(|w| w.len() >= 2 && ((w.starts_with('\"') && w.ends_with('\"')) || (w.starts_with('\'') && w.ends_with('\''))))
            .copied().or_else(|| rest.iter().find(|w| !["grep", "rg", "ag", "ack"].contains(w) && !w.contains('/')).copied());
        let file = rest.iter().copied().filter(|w| w.contains('.') && extension_len(w).is_some()).last();
        let p = pat.unwrap_or("").trim_matches(|c| c == '"' || c == '\'');
        let p = if p.chars().any(|ch| "\\^$*+?[](){}|".contains(ch)) { "" } else { p };
        let f = file.map(base_name).unwrap_or_default();
        let human = |s: &str| s.chars().filter(|c| ('\u{4e00}'..='\u{9fa5}').contains(c)).count() >= 2 && !s.chars().any(|c| c.is_ascii_alphabetic() || "/.\\".contains(c));
        if human(p) && human(&f) { return format!("在{f}里找「{p}」"); }
        if human(p) { return format!("找「{p}」"); }
        return "在文件里翻找".into();
    }
    if has_word(&lower, &["curl"]) {
        if ["health", "ping", "status"].iter().any(|s| lower.contains(s)) { return "看看服务还活着没".into(); }
        if lower.contains("/live") { return "接一段实时推送".into(); }
        if lower.contains("/api/") { return "试一下接口通不通".into(); }
        if ["login", "auth", "token"].iter().any(|s| lower.contains(s)) { return "试登录".into(); }
        return "访问一个接口".into();
    }
    if rest.iter().any(|w| [".py", ".js", ".mjs", ".ts", ".sh"].iter().any(|ext| w.to_lowercase().ends_with(ext)))
        && has_word(&lower, &["python", "python3", "node", "bash", "sh", "deno"]) { return "跑脚本核对一下……".into(); }
    if has_word(&lower, &["sed", "head", "tail", "less", "more", "cat"]) {
        let file = rest.iter().copied().filter(|w| !w.starts_with("/dev/")).filter(|w| w.contains('/') || extension_len(w).is_some()).last();
        let name = file.map(base_name).unwrap_or_default();
        if !name.is_empty() && !is_junk_name(&name) { return format!("看 {name} 里的内容"); }
        return "看文件内容".into();
    }
    if has_word(&lower, &["journalctl"]) {
        let service = rest.iter().copied().filter(|w| w.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) && w.len() >= 3 && w.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !cmd_word(w)).last();
        return service.map(|s| format!("翻 {s} 最近的日志")).unwrap_or_else(|| "翻服务日志".into());
    }
    let patterns: &[(&[&str], &str)] = &[
        (&["systemctl", "restart"], "重启服务"), (&["systemctl", "reload"], "重启服务"), (&["systemctl", "try-restart"], "重启服务"),
        (&["systemctl", "start"], "起停服务"), (&["systemctl", "stop"], "起停服务"), (&["systemctl", "enable"], "起停服务"), (&["systemctl", "disable"], "起停服务"),
        (&["systemctl", "status"], "查服务状态"), (&["systemctl", "cat"], "看服务配置"), (&["systemctl", "show"], "看服务配置"),
        (&["journalctl"], "翻服务日志"), (&["docker"], "动容器"), (&["podman"], "动容器"),
        (&["npm", "i"], "装依赖"), (&["npm", "install"], "装依赖"), (&["npm", "add"], "装依赖"), (&["npm", "update"], "装依赖"),
        (&["pnpm", "i"], "装依赖"), (&["pnpm", "install"], "装依赖"), (&["pnpm", "add"], "装依赖"), (&["pnpm", "update"], "装依赖"),
        (&["yarn", "install"], "装依赖"), (&["yarn", "i"], "装依赖"), (&["yarn", "add"], "装依赖"), (&["yarn", "update"], "装依赖"),
        (&["bun", "install"], "装依赖"), (&["bun", "i"], "装依赖"), (&["bun", "add"], "装依赖"), (&["bun", "update"], "装依赖"),
        (&["git", "pull"], "动版本记录"), (&["git", "checkout"], "动版本记录"), (&["git", "merge"], "动版本记录"), (&["git", "rebase"], "动版本记录"), (&["git", "add"], "动版本记录"),
        (&["git", "log"], "看改了什么"), (&["git", "diff"], "看改了什么"), (&["git", "status"], "看改了什么"), (&["git", "show"], "看改了什么"),
        (&["curl"], "访问接口"), (&["wget"], "访问接口"), (&["aria2c"], "访问接口"), (&["grep"], "在文件里搜"), (&["rg"], "在文件里搜"),
        (&["find"], "找文件"), (&["fd"], "找文件"), (&["ls"], "看目录"), (&["tree"], "看目录"), (&["eza"], "看目录"), (&["dir"], "看目录"),
        (&["cp"], "搬文件"), (&["mv"], "搬文件"), (&["rsync"], "搬文件"), (&["scp"], "搬文件"), (&["rm"], "删东西"), (&["chmod"], "改权限"), (&["chown"], "改权限"), (&["chgrp"], "改权限"),
        (&["ps"], "看进程和端口"), (&["top"], "看进程和端口"), (&["htop"], "看进程和端口"), (&["ss"], "看进程和端口"), (&["netstat"], "看进程和端口"), (&["lsof"], "看进程和端口"), (&["pgrep"], "看进程和端口"),
        (&["df"], "看磁盘"), (&["du"], "看磁盘"), (&["ncdu"], "看磁盘"), (&["mkdir"], "建目录"), (&["ssh"], "连远程机器"),
        (&["pip"], "装软件"), (&["pip3"], "装软件"), (&["apt"], "装软件"), (&["apt-get"], "装软件"), (&["brew"], "装软件"),
    ];
    for (sequence, label) in patterns {
        if has_sequence(&lower, sequence) { return (*label).into(); }
    }
    "跑一条命令".into()
}

fn has_word(text: &str, words: &[&str]) -> bool {
    words.iter().any(|word| text.match_indices(word).any(|(i, _)| {
        let before = text[..i].chars().next_back();
        let after = text[i + word.len()..].chars().next();
        before.map_or(true, |c| !c.is_ascii_alphanumeric() && c != '_') && after.map_or(true, |c| !c.is_ascii_alphanumeric() && c != '_')
    }))
}

fn has_sequence(text: &str, words: &[&str]) -> bool {
    let tokens: Vec<&str> = text.split(|c: char| c.is_whitespace() || "|;&<>()".contains(c)).filter(|s| !s.is_empty()).collect();
    tokens.windows(words.len()).any(|window| window.iter().zip(words).all(|(a, b)| a == b))
}

fn is_devnull(value: &str) -> bool {
    matches!(value.to_ascii_lowercase().as_str(), "/dev/null" | "/dev/stdout" | "/dev/stderr" | "/dev/zero")
        || value.to_ascii_lowercase().starts_with("/dev/fd/") || value.to_ascii_lowercase().starts_with("/proc/self/fd/")
}

fn extension_len(value: &str) -> Option<usize> {
    let ext = value.rsplit('.').next()?;
    if ext.len() >= 2 && ext.len() <= 4 && ext.chars().all(|c| c.is_ascii_alphabetic()) { Some(ext.len()) } else { None }
}

fn is_junk_name(value: &str) -> bool {
    matches!(value.to_ascii_lowercase().as_str(), "null" | "undefined" | "nil" | "true" | "false" | "nan") || value.chars().all(|c| c.is_ascii_digit())
}

fn cmd_word(value: &str) -> bool {
    matches!(value.to_ascii_lowercase().as_str(), "sudo" | "systemctl" | "journalctl" | "docker" | "podman" | "curl" | "wget" | "aria2c" | "python3" | "python" | "node" | "deno" | "bash" | "sh" | "sed" | "head" | "tail" | "less" | "more" | "cat" | "grep" | "rg" | "ag" | "ack" | "find" | "fd" | "ls" | "tree" | "eza" | "dir" | "cp" | "mv" | "rsync" | "scp" | "rm" | "chmod" | "chown" | "chgrp" | "ps" | "top" | "htop" | "ss" | "netstat" | "lsof" | "pgrep" | "df" | "du" | "ncdu" | "mkdir" | "ssh" | "pip" | "pip3" | "apt" | "apt-get" | "brew" | "git" | "npm" | "pnpm" | "yarn" | "bun" | "echo" | "test" | "expr" | "restart" | "reload" | "start" | "stop" | "status" | "install" | "commit" | "push" | "pull")
}
