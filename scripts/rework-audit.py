#!/usr/bin/env python3
"""复盘最近 N 天的 pi 会话：用户纠正、错误、截断、重启、重复改同一文件 / 同一命令。

用法：rework-audit.py [--days N] [--top N] [--root PATH] [--json]
默认扫描 ~/.pi/agent/sessions，按消息时间过滤最近 3 天。
"""
import argparse
import json
import os
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

CST = timezone(timedelta(hours=8))

CUT_RE = re.compile(r"Cut, \d+ B\. Call ctx_search")
PI_TRUNC_RE = re.compile(r"\[Showing lines \d+-\d+ of \d+")
DETACH_RE = re.compile(r"Tool execution detached due to hold timeout")
RESTART_RE = re.compile(r"interrupted due to pi-web server upgrade/restart|服务已(安全|平稳)重启")
USER_CORR_RE = re.compile(
    r"(又|不对|错了|还是不行|还是没|重来|返工|回滚|撤销|还原|为什么还|怎么又|失败|没生效|没成功|不行啊|卡住|卡死|超时|白干|浪费|截断|断了|中断|改回|重新|再来|不是这|谁让你|不要|崩|挂|报错|异常)"
)
SLEEP_RE = re.compile(r"\bsleep\s+\d+")
INCIDENT_CMD_RE = re.compile(r"git (revert|reset|checkout)|cp .*bak|mv .*bak|reapply|rollback|回滚", re.I)


def text_of(c):
    if isinstance(c, str):
        return c
    out = []
    if isinstance(c, list):
        for x in c:
            if isinstance(x, dict) and x.get("type") == "text":
                out.append(x.get("text", ""))
    return "\n".join(out)


def parse_time(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(CST)
    except Exception:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=float, default=3)
    ap.add_argument("--top", type=int, default=15)
    ap.add_argument("--root", default=os.path.expanduser("~/.pi/agent/sessions"))
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    cutoff = datetime.now(CST) - timedelta(days=args.days)
    cutoff_ts = cutoff.timestamp()

    sessions = []
    for dirpath, _, names in os.walk(args.root):
        for name in names:
            if not name.endswith(".jsonl"):
                continue
            path = os.path.join(dirpath, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            # 活跃会话 mtime 一定在窗口内；保留 1 天缓冲，后面再按消息时间过滤
            if st.st_mtime >= cutoff_ts - 86400:
                sessions.append((st.st_mtime, st.st_size, path))

    agg = Counter()
    tool_err = Counter()
    tool_total = Counter()
    err_prefix = Counter()
    sleep_poll = Counter()
    repeated_files = []
    repeated_cmds = []
    corr_msgs = []
    restart_msgs = []
    cut_sessions = set()
    cut_follow_sessions = set()
    rows = []

    for mt, size, path in sorted(sessions):
        sid = os.path.basename(path)[:-6]
        proj = os.path.basename(os.path.dirname(path)).strip("-")
        short = f"{proj[:30]}/{sid[-12:]}"
        title = ""
        users = []
        edits = Counter()
        calls = Counter()
        call_count = 0
        errs = 0
        tool_results = 0
        ncuts = 0
        pitrunc = 0
        detach = 0
        restarts = 0
        incmds = []
        pending_cut = False
        in_range = 0
        try:
            with open(path, "r", errors="replace") as fh:
                for line_no, line in enumerate(fh, 1):
                    if line_no > 60000 or len(line) > 3_000_000:
                        continue
                    try:
                        o = json.loads(line)
                    except Exception:
                        continue
                    ts = parse_time(o.get("timestamp"))
                    if ts is not None and ts < cutoff:
                        continue
                    typ = o.get("type")
                    if typ == "session_info":
                        title = o.get("name", "") or title
                        continue
                    if typ == "message":
                        m = o.get("message", {})
                        role = m.get("role")
                        c = m.get("content")
                        in_range += 1
                        if role == "user":
                            txt = text_of(c).strip()
                            if txt:
                                users.append(txt)
                                if RESTART_RE.search(txt):
                                    restarts += 1
                                    restart_msgs.append((short, txt[:90].replace("\n", " ")))
                        elif role == "assistant":
                            for b in c if isinstance(c, list) else []:
                                if not isinstance(b, dict):
                                    continue
                                bt = b.get("type")
                                if bt in ("toolCall", "tool_call", "tool_use"):
                                    name = b.get("name", "")
                                    raw = b.get("arguments", b.get("input", {}))
                                    try:
                                        a = raw if isinstance(raw, dict) else json.loads(raw)
                                    except Exception:
                                        a = {}
                                    tool_total[name] += 1
                                    call_count += 1
                                    if name in ("edit", "write", "agy_edit"):
                                        p = a.get("path") or a.get("filePath") or ""
                                        if p:
                                            edits[p] += 1
                                    if name in ("bash", "ctx_execute", "agy_bash"):
                                        cmd = a.get("command") or a.get("code") or ""
                                        if cmd:
                                            calls[(name, cmd[:160])] += 1
                                        if SLEEP_RE.search(cmd):
                                            sleep_poll["commands"] += 1
                                        if INCIDENT_CMD_RE.search(cmd):
                                            incmds.append(cmd.replace("\n", " ")[:160])
                                    if name == "ctx_search" and pending_cut:
                                        cut_follow_sessions.add(short)
                                    pending_cut = False
                        elif role in ("toolResult", "tool"):
                            txt = text_of(c)
                            tn = m.get("toolName", "")
                            tool_results += 1
                            if CUT_RE.search(txt):
                                ncuts += 1
                                cut_sessions.add(short)
                                pending_cut = True
                            if PI_TRUNC_RE.search(txt):
                                pitrunc += 1
                            if DETACH_RE.search(txt):
                                detach += 1
                            if m.get("isError"):
                                errs += 1
                                tool_err[tn] += 1
                                head = txt[:120].replace("\n", " ").strip()
                                if head:
                                    err_prefix[head[:80]] += 1
        except Exception:
            continue

        if in_range == 0:
            continue

        corr = [u for u in users if USER_CORR_RE.search(u) and len(u) < 500]
        corr_msgs.extend((short, u[:160].replace("\n", " ")) for u in corr)
        for p, cnt in edits.items():
            if cnt >= 3:
                repeated_files.append((cnt, short, title[:40], p))
        for (name, cmd), cnt in calls.items():
            if cnt >= 3:
                repeated_cmds.append((cnt, short, f"{name}: {cmd[:120]}"))
        agg["sessions"] += 1
        agg["messages"] += in_range
        agg["user_msgs"] += len(users)
        agg["tool_calls"] += call_count
        agg["tool_results"] += tool_results
        agg["errors"] += errs
        agg["cuts"] += ncuts
        agg["pi_truncs"] += pitrunc
        agg["detach"] += detach
        agg["restarts"] += restarts
        agg["sessions_with_errors"] += 1 if errs else 0
        agg["sessions_with_cuts"] += 1 if ncuts else 0
        agg["sessions_with_repeats"] += 1 if any(c >= 3 for c in edits.values()) else 0
        score = errs + ncuts * 2 + pitrunc + detach * 3 + restarts * 5 + len(corr) * 3 + sum(c - 2 for c in edits.values() if c >= 3)
        rows.append(
            dict(
                time=mt,
                session=short,
                title=title[:60],
                size_mb=round(size / 1e6, 1),
                users=len(users),
                tools=call_count,
                errors=errs,
                cuts=ncuts,
                pi_truncs=pitrunc,
                restarts=restarts,
                corrections=len(corr),
                score=score,
                repeated_edits=sorted(((p, n) for p, n in edits.items() if n >= 3), key=lambda x: -x[1])[:5],
                incident_cmds=incmds[:5],
                first_user=(users[0][:100].replace("\n", " ") if users else ""),
            )
        )

    rows.sort(key=lambda r: -r["score"])
    repeated_files.sort(key=lambda x: -x[0])
    repeated_cmds.sort(key=lambda x: -x[0])

    if args.json:
        print(
            json.dumps(
                dict(
                    days=args.days,
                    aggregate=dict(agg),
                    tool_errors=dict(tool_err.most_common(20)),
                    error_prefixes=err_prefix.most_common(20),
                    repeated_files=[dict(count=c, session=s, title=t, path=p) for c, s, t, p in repeated_files[:60]],
                    repeated_commands=[dict(count=c, session=s, command=cmd) for c, s, cmd in repeated_cmds[:30]],
                    top_sessions=rows[: args.top],
                    user_corrections=[dict(session=s, text=t) for s, t in corr_msgs[:80]],
                    restarts=[dict(session=s, text=t) for s, t in restart_msgs[:30]],
                    sleep_poll=dict(sleep_poll),
                ),
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    print(f"== rework-audit last {args.days:g}d ==")
    for k in (
        "sessions",
        "messages",
        "user_msgs",
        "tool_calls",
        "errors",
        "cuts",
        "pi_truncs",
        "detach",
        "restarts",
        "sessions_with_errors",
        "sessions_with_cuts",
        "sessions_with_repeats",
    ):
        print(f"  {k}: {agg[k]}")
    print(f"  cut_sessions_followed_by_ctx_search: {len(cut_follow_sessions)}/{len(cut_sessions)}")
    print(f"  user_correction_like_msgs: {len(corr_msgs)}")
    print(f"  sleep_poll_commands: {sleep_poll['commands']}")

    print("\n== top sessions by friction ==")
    for r in rows[: args.top]:
        t = datetime.fromtimestamp(r["time"], CST).strftime("%m-%d %H:%M")
        print(
            f"  {t} {r['session']} u={r['users']} tools={r['tools']} err={r['errors']} "
            f"cut={r['cuts']} trunc={r['pi_truncs']} restart={r['restarts']} corr={r['corrections']} | {r['title']}"
        )
        for p, n in r["repeated_edits"][:2]:
            print(f"      edit x{n}: {p}")
        for c in r["incident_cmds"][:1]:
            print(f"      incident cmd: {c}")

    print("\n== top tool errors ==")
    for name, c in tool_err.most_common(12):
        total = tool_total.get(name, 0)
        print(f"  {name}: {c}/{total} ({100*c/max(total,1):.1f}%)")
    print("\n== top error prefixes ==")
    for k, c in err_prefix.most_common(12):
        print(f"  x{c} {k}")

    print("\n== repeated edits (>=3 in one session) ==")
    for c, s, t, p in repeated_files[:40]:
        print(f"  x{c} {s} | {t} | {p}")
    print("\n== repeated identical commands (>=3 in one session) ==")
    for c, s, cmd in repeated_cmds[:15]:
        print(f"  x{c} {s} | {cmd}")
    print("\n== restarts in sessions ==")
    for s, t in restart_msgs[:12]:
        print(f"  {s}: {t}")
    print("\n== user correction-like messages (sample) ==")
    for s, t in corr_msgs[:20]:
        print(f"  {s}: {t}")


if __name__ == "__main__":
    main()
