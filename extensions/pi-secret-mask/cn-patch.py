#!/usr/bin/env python3
"""把中文翻译重放到 pi-secret-mask 的上游源码上。

用途：本地这份扩展是从 npm 包 fork 出来的中文副本。上游升级后，跑
`sweep` 模式重新应用翻译；`--check` 只报告哪些翻译对不上了（上游改了那些行）。

  python3 cn-patch.py extensions/pi-secret-mask.ts          # 就地应用
  python3 cn-patch.py --check extensions/pi-secret-mask.ts  # 只检查

每对 (原文, 译文) 都是唯一字符串匹配，匹配不上就打印出来，不会静默跳过。
"""
import pathlib
import sys

PAIRS = [
    ('"Allow for this session (until Pi restarts)"', '"本次会话允许（重启 Pi 后失效）"'),
    ('"Always allow (save mode=auto to config)"', '"始终允许（把 mode=auto 写进配置）"'),
    ('`Secret mask: restore real secret values for this ${kind}?\\n${detail}`',
     '`密钥遮蔽：要给这次 ${kind} 还原真值吗？\\n${detail}`'),
    ('"Secret mask: restoring secrets is allowed for this session; restart Pi to be asked again."',
     '"密钥遮蔽：本次会话已允许还原；重启 Pi 后会重新询问。"'),
    ('`Secret mask: saved mode=auto to ${USER_CONFIG_FILE}; future sessions will not ask.`',
     '`密钥遮蔽：已把 mode=auto 写入 ${USER_CONFIG_FILE}，以后不再询问。`'),
    ('"Secret mask: allowed for this session only (config file could not be written)."',
     '"密钥遮蔽：仅本次会话允许（配置文件写入失败）。"'),
    ('`Blocked: secret ${ph} contains shell-special characters that would change command semantics`',
     '`已拦截：密钥 ${ph} 含 shell 特殊字符，会改变命令语义`'),
    ('"Blocked by secret-mask: secret value is not safe to inline into a shell command"',
     '"被密钥遮蔽拦截：该密钥不安全，不能直接拼进 shell 命令"'),
    ('`Blocked command containing secret placeholders: ${command.slice(0, 120)}`',
     '`已拦截含密钥占位符的命令：${command.slice(0, 120)}`'),
    ('"Blocked by secret-mask: requires real secret to run"',
     '"被密钥遮蔽拦截：需要真值才能执行"'),
    ('`Blocked ${event.toolName} containing secret placeholders`',
     '`已拦截含密钥占位符的 ${event.toolName}`'),
    ('`Blocked by secret-mask: ${event.toolName} with secret placeholders requires confirmation`',
     '`被密钥遮蔽拦截：${event.toolName} 带密钥占位符，需要确认`'),
    ('"Register a secret to be masked (interactive input or args, persisted)"',
     '"登记一个需要遮蔽的密钥（可交互输入或传参，会持久化）"'),
    ('"Secret value to mask (agent will not see it):"', '"要遮蔽的密钥值（模型看不到）："'),
    ('"No secret provided, cancelled"', '"未提供密钥，已取消"'),
    ('`Registered ${name} → ${ph} (agent sees placeholder only)`',
     '`已登记 ${name} → ${ph}（模型只看到占位符）`'),
    ('label: "Request Secret"', 'label: "请求密钥"'),
    ('Type.String({ description: "Secret name, e.g. OPENAI_API_KEY, GITHUB_TOKEN" })',
     'Type.String({ description: "密钥名，如 OPENAI_API_KEY、GITHUB_TOKEN" })'),
    ('Type.Optional(Type.String({ description: "Purpose shown to the user" }))',
     'Type.Optional(Type.String({ description: "给用户看的用途说明" }))'),
    ('"No interactive UI in this mode (print/json); cannot request a secret. Ask the user to register it via /mask-secret first."',
     '"当前模式（print/json）没有交互界面，无法请求密钥。请用户先用 /mask-secret 登记。"'),
    ('`Enter ${name} (purpose: ${purpose}; the agent will not see it):`',
     '`输入 ${name}（用途：${purpose}；模型看不到）：`'),
    ('`Enter ${name} (the agent will not see it):`', '`输入 ${name}（模型看不到）：`'),
    ('`User cancelled input for ${name}`', '`用户取消了 ${name} 的输入`'),
    ('`Registered ${name}. Use placeholder ${ph} instead of the real value (bash/write substitute automatically). The real value is never exposed to you.`',
     '`已登记 ${name}。用占位符 ${ph} 代替真值（bash/写文件会自动替换）。真值永远不会暴露给你。`'),
]


GUIDANCE_CN = """密钥遮蔽规则：
- 工具结果或 request_secret 返回的 __SECRET_*__ 是脱敏别名，不代表字面量真的在磁盘上。真实值可能来自 .env、自动识别或已登记的密钥；secrets.json 不存在也不等于这个值不可用。
- 本次会话里 secret-mask 产生的占位符，可直接用在 bash 命令和文件编辑工具输入（write、edit、replace、insert）中。扩展会在这些本地工具执行前还原真值，执行后把工具输出再遮回去。所以 read 看到 __SECRET_*__ 是脱敏视图：不要把真值替换成字面占位符，也不要据此认为配置有错。
- 永远不要打印、echo 或以任何方式暴露真实密钥；也不要编造占位符名字。要验证已有凭据，用占位符走正常的本地操作。
- 只有任务确实需要密钥、且没有可用占位符或本地已有凭据时，才调用 request_secret。已有占位符的不要重复要。只问最小必要的密钥名与用途；拿到后只用占位符，永远不用真值。
- 占位符不认识、或某个操作报凭据无效时，如实报告或重新要一个密钥；不要从被遮蔽的输出里推断，也不要去找 secrets.json。"""


def patch_guidance(text):
    """AGENT_GUIDANCE 是整段注入给模型的规则，用正则换掉，不依赖英文原文。"""
    import re
    pat = re.compile(r"const AGENT_GUIDANCE = `.*?`;", re.S)
    if not pat.search(text):
        return text, False
    return pat.sub(lambda _m: "const AGENT_GUIDANCE = `" + GUIDANCE_CN + "`;", text, count=1), True

LOCAL_TOOL_RESULT_PATCH = """    // LOCAL PATCH (ctxmode-input-remask, 2026-12-12): tool_call restored real
    // values into event.input; later tool_result handlers (context-mode builds
    // its SQLite label from input.command) must see placeholders again.
    try {
      if (event.input && typeof event.input === "object") {
        maskDeepFreeform(event.input, (s) => maskText(s));
      }
    } catch {
      // Never let masking break tool results.
    }
"""


def patch_tool_result_input(text):
    """Re-apply the ctxmode-input-remask local patch; returns (text, ok)."""
    if "LOCAL PATCH (ctxmode-input-remask" in text:
        return text, True
    anchor = 'pi.on("tool_result", (event: any) => {\n'
    if anchor not in text:
        return text, False
    return text.replace(anchor, anchor + LOCAL_TOOL_RESULT_PATCH, 1), True


def main(argv):
    check_only = "--check" in argv
    args = [a for a in argv if not a.startswith("--")]
    if not args:
        print("用法: python3 cn-patch.py [--check] <extensions/pi-secret-mask.ts>", file=sys.stderr)
        return 2
    path = pathlib.Path(args[0])
    text = path.read_text(encoding="utf-8")

    text, guidance_ok = patch_guidance(text)
    text, local_ok = patch_tool_result_input(text)
    missed, applied = [], (1 if guidance_ok else 0) + (1 if local_ok else 0)
    if not local_ok:
        missed.append("LOCAL PATCH tool_result re-mask anchor")
    for old, new in PAIRS:
        if new in text:          # 已经翻过
            continue
        if old in text:
            if not check_only:
                text = text.replace(old, new)
            applied += 1
        else:
            missed.append(old)

    if not check_only and applied:
        path.write_text(text, encoding="utf-8")

    print(f"{'检查' if check_only else '应用'}完成：{applied} 处可处理，{len(missed)} 处对不上")
    for m in missed:
        print(f"  ✗ 上游已改动，需人工确认：{m[:90]}")
    return 0 if not missed else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
