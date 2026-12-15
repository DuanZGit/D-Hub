use regex::Regex;
use serde_json::json;
use std::borrow::Cow;
use std::sync::OnceLock;

struct Rule {
    name: &'static str,
    why: &'static str,
    alt: &'static str,
    pattern: Regex,
}

fn rules() -> &'static [Rule] {
    static RULES: OnceLock<Vec<Rule>> = OnceLock::new();
    RULES.get_or_init(|| {
        vec![
            Rule {
                name: "直接重启 pi-web",
                why: "会直接掐断其他正在跑的会话（in-flight 轮次全部丢失）",
                alt: "用 d_restart 工具，或终端跑 d-restart（旧名 safe_restart / piweb-safe-restart）；自动快照忙碌会话并在就绪后唤醒接力",
                pattern: Regex::new(r"(?-u:\bsystemctl)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+(?:--user[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+)?(?:restart|stop|kill)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+[^|;&\n]*(?-u:\bpi-web\b)").unwrap(),
            },
            Rule {
                name: "systemctl cat",
                why: "会把 unit 里的 Environment= 整行打出来，里面常有明文密钥",
                alt: "systemctl show <unit> -p EnvironmentFiles,ExecStart,WorkingDirectory,User",
                pattern: Regex::new(r"(?-u:\bsystemctl)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+cat(?-u:\b)").unwrap(),
            },
            Rule {
                name: "systemctl show Environment",
                why: "直接 dump 环境变量的值",
                alt: "systemctl show <unit> -p EnvironmentFiles（只给文件路径）",
                // Regex has no look-around. Match the Environment suffix and filter its
                // immediate successor below to preserve (?!Files).
                pattern: Regex::new(r"(?-u:\bsystemctl)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+show(?-u:\b)[^|;&\n]*(?:-p|--property)[= ]*[^|;&\n]*(?-u:\bEnvironment\b)").unwrap(),
            },
            Rule {
                name: "裸 env / printenv",
                why: "会 dump 当前进程全部环境变量",
                alt: "printenv | cut -d= -f1（只看变量名）",
                pattern: Regex::new(r"(?:^|[;&|(][\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]*|(?-u:\bsudo)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+)(?:env|printenv)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]*(?:$|[;&|)])").unwrap(),
            },
            Rule {
                name: "printenv 指定敏感变量",
                why: "直接打印该变量的明文值",
                alt: "safe_inspect action=env + unit 名（只出变量名）",
                pattern: Regex::new(r"(?-u:\bprintenv)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+[A-Za-z0-9_]*(?i-u:SECRET|TOKEN|KEY|PASSWORD|PASSWD|CREDENTIAL)").unwrap(),
            },
            Rule {
                name: "cat 密钥文件",
                why: "文件内容就是明文密钥",
                alt: "safe_inspect action=secret + 路径（只出 存在/长度/sha8）",
                pattern: Regex::new(r"(?-u:\bcat)[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+[^|;&\n]*?(?:\.env(?:\.[a-z]+)?(?-u:\b)|secrets?\.json|credentials?|\.netrc|id_rsa(?-u:\b)|id_ed25519(?-u:\b)|\.pem(?-u:\b)|\.key(?-u:\b))").unwrap(),
            },
            Rule {
                name: "读 /proc/*/environ",
                why: "进程环境块的原始字节，全是明文",
                alt: "tr '\\0' '\\n' < /proc/PID/environ | cut -d= -f1（只看变量名）",
                pattern: Regex::new(r"/proc/[^/\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+/environ").unwrap(),
            },
            Rule {
                name: "grep 全环境",
                why: "在环境块里全文搜索会把命中的值一起打出来",
                alt: "先用 cut -d= -f1 只取变量名，再筛",
                pattern: Regex::new(r"(?-u:\bgrep)(?-u:\b)[^|;&\n]*[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}](?:/proc/self/environ|-z[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]*/proc)").unwrap(),
            },
        ]
    })
}

/// Replace content inside single or double quotes with spaces before matching.
pub fn strip_quoted(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    let mut quote: Option<char> = None;
    let mut chars = input.chars().peekable();

    while let Some(ch) = chars.next() {
        if let Some(active_quote) = quote {
            if ch == '\\' && active_quote == '"' {
                output.push_str("  ");
                if let Some(escaped) = chars.next() {
                    // JS skips one UTF-16 unit; an astral character leaves its low surrogate to blank.
                    if (escaped as u32) > 0xFFFF {
                        output.push(' ');
                    }
                }
                continue;
            }
            if ch == active_quote {
                quote = None;
                output.push(ch);
            } else {
                output.push(' ');
                if (ch as u32) > 0xFFFF {
                    output.push(' ');
                }
            }
            continue;
        }

        if ch == '\'' || ch == '"' {
            quote = Some(ch);
            output.push(ch);
        } else {
            output.push(ch);
        }
    }
    output
}

fn matches_rule(rule: &Rule, probe: &str) -> bool {
    if rule.name != "systemctl show Environment" {
        return rule.pattern.is_match(probe);
    }

    rule.pattern.find_iter(probe).any(|matched| {
        !probe[matched.end()..].starts_with("Files")
    })
}

/// Return an empty string to allow the command, or JSON {name,why,alt} to block it.
pub fn check_command(command: &str) -> String {
    let probe = if command.contains(['\'', '"']) {
        Cow::Owned(strip_quoted(command))
    } else {
        Cow::Borrowed(command)
    };
    for (index, rule) in rules().iter().enumerate() {
        if !matches_rule(rule, &probe) {
            continue;
        }
        // Preserve the env/printenv pipe exemption exactly.
        if rule.name == "裸 env / printenv"
            && {
                static PIPE_EXEMPTION: OnceLock<Regex> = OnceLock::new();
                PIPE_EXEMPTION.get_or_init(|| {
                    Regex::new(r"\|[\x09-\x0D\x20\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]*(?:cut|head|wc|sort|uniq|awk)(?-u:\b)").unwrap()
                }).is_match(&probe)
            }
        {
            continue;
        }
        // Reasons depend only on the immutable rules, not on the command.
        static BLOCK_REASONS: OnceLock<Vec<String>> = OnceLock::new();
        return BLOCK_REASONS.get_or_init(|| {
            rules().iter().map(|rule| {
                json!({"name": rule.name, "why": rule.why, "alt": rule.alt}).to_string()
            }).collect()
        })[index].clone();
    }
    String::new()
}

#[napi_derive::napi]
pub fn pi_cmd_guard_check(command: String) -> String {
    check_command(&command)
}
