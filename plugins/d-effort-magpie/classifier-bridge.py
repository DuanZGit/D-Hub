#!/usr/bin/env python3
"""magpie 判档桥：magpie 的 decide= provider 把 TypeSafe SystemOne 请求 POST 过来，
这里交给决策模型判档，回 low / medium / high / max 四档之一。

每轮判档流程（decide）：
1. 清洗：剥掉 harness 注入的运行时上下文、记忆块、ACP 标签，只留用户原话
2. 快路径（不打网络）：空消息 / 系统注入 / 白名单续接语（好、继续、修、确认…）沿用上一轮档位
3. 缓存：同一句话 + 同一上下文复用（短句的结果依赖上下文，键里带上一轮信息）
4. 决策模型一次往返问三题：effort（0..3 分）、risk、inherit（是否只是续接上一轮）
   - 送完整上下文：开场任务、上一轮用户话、助手回复、最近工具结果（Ares / 多轮自适应预算的做法）
   - 续接 → max(上一轮档位, 本轮判分)，同一件事里不往下掉
   - 分数取整向上偏 UP_BIAS：判轻比判重代价大（用户偏好多思考）
5. risky 或命中高风险关键词 → 至少 high
6. 永不失败：上游全挂沿用上一轮档位，没有上一轮就 medium

上游按序降级：硅基流动 SemIf（~0.3s）→ OpenRouter pplx-decider（~1.5s）→ 手机本地 Decima（~3s，只看本句）。
某个上游失败后熔断 COOLDOWN 秒直接跳过，避免每轮都先等它超时（magpie 整轮判档只给 15s）。

另提供通用 SystemOne 透传端点（给 DK 等任意 judge 用）：
  POST /judge       把 {state, questions, model} 原样转发到决策模型，默认 SemIf，失败回退 OpenRouter
  GET  /judge/models 代理硅基流动 /v1/models
透传与判档使用各自独立的熔断键，互不影响。
"""
import hashlib, ipaddress, json, math, os, re, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen

ENV = os.environ.get
STATE_DIR = os.path.expanduser(ENV("CLASSIFIER_BRIDGE_STATE_DIR", "~/.local/state/classifier-bridge"))
CONCURRENCY = int(ENV("CLASSIFIER_BRIDGE_CONCURRENCY", "4"))
CACHE_MAX = int(ENV("CLASSIFIER_BRIDGE_CACHE_MAX", "512"))
CACHE_TTL = float(ENV("CLASSIFIER_BRIDGE_CACHE_TTL", "3600"))
COOLDOWN = float(ENV("CLASSIFIER_BRIDGE_COOLDOWN", "60"))
UP_BIAS = float(ENV("CLASSIFIER_BRIDGE_UP_BIAS", "0.15"))   # 0 = 四舍五入；0.15 = x.35 起进位
CTX_CHARS = int(ENV("CLASSIFIER_BRIDGE_CTX_CHARS", "600"))  # 每段上下文最多送多少字
BIND = ENV("CLASSIFIER_BRIDGE_BIND", "127.0.0.1")  # 默认只听回环；绑到可达地址必须同时设 ALLOW
ALLOW = [x.strip() for x in ENV("CLASSIFIER_BRIDGE_ALLOW", "").split(",") if x.strip()]

SF_URL = "https://api.siliconflow.cn/v1/systemone"
SF_MODEL = ENV("CLASSIFIER_BRIDGE_SF_MODEL", "SemIf")
SF_KEYFILE = ENV("CLASSIFIER_BRIDGE_SF_KEYFILE", "~/.secrets/siliconflow.env")
SF_TIMEOUT = float(ENV("CLASSIFIER_BRIDGE_SF_TIMEOUT", "4"))
OR_URL = "https://openrouter.ai/api/v1/decisions"
OR_MODEL = ENV("CLASSIFIER_BRIDGE_OR_MODEL", "perplexity/pplx-decider-v1.3:free")
OR_KEYFILE = ENV("CLASSIFIER_BRIDGE_OR_KEYFILE", "~/.config/magpie/providers.json")
OR_TIMEOUT = float(ENV("CLASSIFIER_BRIDGE_OR_TIMEOUT", "6"))
DECIMA_URL = ENV("CLASSIFIER_BRIDGE_DECIMA_URL", "http://192.168.5.127:8082/decide")  # "0" 关闭
DECIMA_TIMEOUT = float(ENV("CLASSIFIER_BRIDGE_DECIMA_TIMEOUT", "4"))
DECIMA_MIN_CONF = float(ENV("CLASSIFIER_BRIDGE_DECIMA_MIN_CONF", "0.45"))
ASK_BUDGET = 13.5  # leave room inside Magpie's 15s classifier deadline
JUDGE_TIMEOUT = float(ENV("CLASSIFIER_BRIDGE_JUDGE_TIMEOUT", "20"))  # 单次上游超时
JUDGE_BUDGET = JUDGE_TIMEOUT * 2  # 硅基失败后仍留一次 OpenRouter 的时间

# 四档，索引即强弱；与 magpie 的 low / medium / high / max 一一对应
LEVELS = ["Little to think about", "Some thought", "Careful thought", "Deep thought"]
LEVEL_NAMES = ["low", "medium", "high", "max"]
RISKY_FLOOR = 2  # risky 至少 high

# 中文判据：实测全英文长级名会让分数全线偏重；Decima 也用同一套
EFFORT_ZH = [
    "几乎不用想：仅限寒暄/道谢/接续语、已知事实、一条命令、一行改动、一句话能答完的简单问答",
    "想一下：普通实现、修复、调试或小功能，需要读一点上下文",
    "认真想：跨多文件、原因未知、有权衡要做、要产出报告或方案",
    "深入想：并发/性能/安全类隐蔽缺陷、架构设计、长链路多步排查、复杂重构",
]
RISK_ZH = {"routine": "常规：读、解释、可逆的本地改动",
           "risky": "高风险：执行会改生产环境、动真实资金或暴露凭据的操作"}
INHERIT_ZH = {"continue": "只是续接、确认或同意上一轮，没有新任务",
              "new": "提出了新问题、新任务或新要求"}
EFFORT_INSTR = (
    "评估用户这轮 message 需要多少推理。其余字段是对话上下文（开场任务、上一轮用户话、助手回复、"
    "最近工具结果），用来理解 message，不要把它们本身当成任务。用户偏好更充分的思考："
    "普通修复/实现至少评 1；跨文件、有权衡、要产出方案评 2；架构、并发、性能、安全、长链路排查评 3；"
    "只有纯寒暄、接续、已知事实、一行命令、简单问答才评 0。最近工具结果显示失败、报错或测试不过时，"
    "说明问题比字面难，往高评。不确定时选更高一档，宁可多思考不要判轻。")
RISK_INSTR = "只写代码还没执行是常规；只有执行会改生产环境、动真实资金或泄露凭据才算 risky。"
INHERIT_INSTR = ("message 是不是只在续接、确认或同意上一轮（继续、修、确认、好、按这个来、改吧）"
                 "而没有提出新问题、新任务或新要求？只有明确续接才选 continue。")
# OpenRouter 的上游对英文更稳，判据用英文
EFFORT_EN = [
    "Little to think about: only a greeting, thanks, acknowledgement, a known fact, one command, a one-line edit",
    "Some thought: an ordinary implementation, fix or debugging task that needs a little context",
    "Careful thought: work across several files, an unknown cause, a trade-off, or a report/plan to produce",
    "Deep thought: a hidden concurrency/performance/security defect, architecture design, long multi-step diagnosis",
]
EFFORT_EN_INSTR = (
    "Rate how much reasoning the user's `message` needs. Other fields are conversation context; use them to "
    "understand the message, not as the task. The user prefers more thinking: when unsure pick the higher tier; "
    "failing tool results mean the problem is harder than it reads.")

# 续接语白名单：归一化（去标点/空白/小写）后整句只由这些词拼成才算续接。
# 不用长度阈值——中文 12 个字已经能是一条完整指令。
CONTINUE_WORDS = {
    "ok", "okay", "okey", "yes", "y", "yep", "go", "goon", "continue",
    "doit", "proceed", "sure", "fine", "好的", "好", "行", "可以", "继续",
    "继续吧", "该", "嗯", "嗯嗯", "对", "是的", "来", "上", "没问题",
    "收到", "明白", "了解", "就这么办", "按这个来", "搞", "开始", "对头",
    "修", "改", "改吧", "确认", "同意", "批准", "执行", "跑", "干", "弄",
    "试试", "开始吧", "确定", "吧",
}
_CW_BY_LEN = sorted(CONTINUE_WORDS, key=len, reverse=True)
_PUNCT = re.compile(r"[\s\.,!?;:。，！？；：、\u3000~…]+")

# agent 自己注入的提醒，不是用户意图；判它会把整轮档位压偏
INJECT_MARKERS = (
    "efficiency nudge", "compress early and keep context lean", "system reminder",
    "automated reminder", "context window", "current runtime context",
    "time sampled while preparing turn",
    "this snapshot supersedes earlier runtime-context snapshots", "background job ",
)
# harness 每轮注入的运行时上下文：整行丢弃（实测不剥时 85% 的 high 被稀释成 low）
_RUNTIME_PREFIX = (
    "current runtime context", "current working directory:", "current dsh file policy:",
    "current dsh web gui", "current deepseek harness", "approval policy:",
    "browser time zone for this request:", "time sampled while",
    "this snapshot supersedes earlier runtime-context snapshots",
    "ask the user to clarify otherwise-unqualified dates", "background job ",
    "you are the ", "use list_agents(", "to message another teammate",
)
_DSH_REPLY = "[dsh-ui reply]"
_STRIP = [
    re.compile(r"<acp\b[^>]*>.*?</acp>", re.S),
    re.compile(r"<openviking-context\b[^>]*>.*?</openviking-context>", re.S),
    re.compile(r"<[^>]{1,40}>", re.S),
]
# 关键词风控兜底：决策模型对「删生产库」这类句子会漏判
_RISK_RE = re.compile(
    r"(删库|删(除|掉|了).{0,8}(库|数据库|表|生产|线上)|drop\s+(table|database)|rm\s+-rf|force\s*push|--force"
    r"|生产环境|线上环境|真实资金|转账|支付|凭据|泄露|password|secret|api\s*key|token)", re.I)
CTX_KEYS = ("opening_task", "previous_user_message", "previous_assistant_reply",
            "recent_tool_results", "previous_message_kind", "message_images")

# ---- 共用状态 ----
_SEM = threading.Semaphore(CONCURRENCY)
_LOCK = threading.Lock()
_CACHE = {}
_DOWN = {}        # 上游名 -> 熔断到期时间
_LAST_IDX = None  # 最近一轮成功判定的档位；降级时兜底
STATS = {"req": 0, "judge": 0, "cache": 0, "shortcut": 0, "inject": 0, "upstream": 0, "degraded": 0}


def log(s, name=None):
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        path = os.path.join(STATE_DIR, name or ("bridge-%s.log" % time.strftime("%Y%m%d")))
        with _LOCK, open(path, "a") as f:
            f.write(s + "\n")
    except OSError:
        pass


def degrade(kind, detail):
    STATS["degraded"] += 1
    log(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "kind": kind,
                    "detail": str(detail)[:400]}, ensure_ascii=False), name="degraded.jsonl")


# ---- 文本处理（纯函数） ----
def strip_runtime(text):
    """剥掉注入的运行时上下文；[dsh-ui reply] 是用户真实点选，只去前缀。"""
    out = []
    for line in text.splitlines():
        s = line.strip()
        low = s.lower()
        if low.startswith(_DSH_REPLY):
            s = s[len(_DSH_REPLY):].strip()
        elif any(low.startswith(p) for p in _RUNTIME_PREFIX):
            continue
        if s:
            out.append(s)
    return "\n".join(out)


def clean(text):
    text = strip_runtime(str(text or ""))
    for pat in _STRIP:
        text = pat.sub(" ", text)
    return " ".join(text.split())


def norm_of(bare):
    return _PUNCT.sub("", bare).lower()


def is_continuation(norm):
    """整句只由续接词拼成就是续接（「好，继续」= 好+继续）。空串不算。"""
    if not norm:
        return False
    rest = norm
    for w in _CW_BY_LEN:
        rest = rest.replace(w, "")
    return rest == ""


def is_injected(bare):
    low = bare.lower()
    return any(m in low for m in INJECT_MARKERS)


def level_of(name):
    """magpie 记的档位名 -> 索引；兼容旧名 xhigh。"""
    name = str(name or "").strip().lower()
    if name == "xhigh":
        name = "max"
    return LEVEL_NAMES.index(name) if name in LEVEL_NAMES else None


def to_idx(score):
    """0..3 分 -> 档位索引：向上偏 UP_BIAS 取整，夹在 0..3。非数一律 0。"""
    try:
        s = float(score)
    except (TypeError, ValueError):
        return 0
    if math.isnan(s):
        return 0
    s = max(-1.0, min(4.0, s))
    return max(0, min(len(LEVEL_NAMES) - 1, int(math.floor(s + 0.5 + UP_BIAS))))


def full_label(idx, crits=None):
    """回 magpie 传进来的 criteria 原文（magpie 按原文匹配）。"""
    if isinstance(crits, dict):
        crits = list(crits)
    if isinstance(crits, list) and idx < len(crits) and isinstance(crits[idx], str):
        return crits[idx]
    return LEVELS[idx]


def context_of(st):
    ctx = {}
    for k in CTX_KEYS:
        v = st.get(k)
        if v in (None, ""):
            continue
        v = clean(v)
        if v:  # 工具结果看最后的输出，其余看开头
            ctx[k] = v[-CTX_CHARS:] if k == "recent_tool_results" else v[:CTX_CHARS]
    return ctx


# ---- 缓存 ----
def cache_get(key):
    with _LOCK:
        hit = _CACHE.get(key)
        if hit and time.time() - hit[2] <= CACHE_TTL:
            return hit[0], hit[1]
        _CACHE.pop(key, None)
        return None


def cache_put(key, idx, why):
    if CACHE_MAX <= 0:
        return
    with _LOCK:
        if len(_CACHE) >= CACHE_MAX:
            _CACHE.pop(min(_CACHE, key=lambda k: _CACHE[k][2]), None)
        _CACHE[key] = (idx, why, time.time())


# ---- 上游：各自返回 {"effort": 0..3 分, "risky": bool, "inherit": True/False/None}，失败抛异常 ----
def _sf_key():
    p = os.path.expanduser(SF_KEYFILE)
    if os.path.exists(p):
        for line in open(p):
            if line.startswith("SILICONFLOW_KEY="):
                v = line.split("=", 1)[1].strip().strip("\"'")
                if v:
                    return v
    return ENV("SILICONFLOW_KEY") or ENV("SILICONFLOW_API_KEY")


def _or_key():
    try:
        for x in json.load(open(os.path.expanduser(OR_KEYFILE))).get("providers", []):
            if x.get("id") == "openrouter" and x.get("key"):
                return x["key"]
    except (OSError, ValueError, AttributeError):
        pass
    return None


class DeadlineExceeded(TimeoutError):
    pass


def _post(url, payload, key, timeout, deadline=None):
    wait = timeout if deadline is None else min(timeout, deadline - time.monotonic())
    if wait <= 0 or not _SEM.acquire(timeout=wait):
        raise DeadlineExceeded("classifier deadline while waiting for upstream slot")
    try:
        wait = timeout if deadline is None else min(timeout, deadline - time.monotonic())
        if wait <= 0:
            raise DeadlineExceeded("classifier deadline before upstream request")
        STATS["upstream"] += 1
        headers = {"Content-Type": "application/json"}
        if key:
            headers["Authorization"] = "Bearer " + key
        r = Request(url, data=json.dumps(payload).encode(), headers=headers)
        with urlopen(r, timeout=wait) as resp:
            data = resp.read()
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("classifier upstream response exceeded deadline")
        return json.loads(data)
    finally:
        _SEM.release()


def _questions(ask_inherit, criteria=EFFORT_ZH, instr=EFFORT_INSTR):
    qs = {"effort": {"type": "score", "instructions": instr, "criteria": criteria},
          "risk": {"type": "choice", "instructions": RISK_INSTR, "criteria": RISK_ZH}}
    if ask_inherit:
        qs["inherit"] = {"type": "choice", "instructions": INHERIT_INSTR, "criteria": INHERIT_ZH}
    return qs


def read_systemone(up):
    """SystemOne 原生答案：effort.score 是 0..3 量表（不是 0..1，曾误乘 3 导致全线判重）；
    risk.choice 回的是 criteria 的键名 "risky"（曾误比 "risk"，risky 从没生效过）。"""
    ans = (up or {}).get("answers") or {}
    eff = ans.get("effort") or {}
    if not isinstance(eff, dict) or "score" not in eff:
        raise ValueError("no effort score in %s" % str(up)[:120])
    inh = (ans.get("inherit") or {}).get("choice")
    return {"effort": float(eff["score"]),
            "risky": (ans.get("risk") or {}).get("choice") == "risky",
            "inherit": True if inh == "continue" else False if inh == "new" else None}


def _state(bare, ctx, prev):
    st = {"message": bare}
    st.update(ctx)
    if prev is not None:
        st["previous_message_reasoning"] = LEVEL_NAMES[prev]
    return st


def ask_siliconflow(bare, ctx, prev, deadline=None):
    key = _sf_key()
    if not key:
        raise RuntimeError("siliconflow not configured")
    up = _post(SF_URL, {"model": SF_MODEL, "state": _state(bare, ctx, prev),
                        "questions": _questions(prev is not None)}, key, SF_TIMEOUT, deadline)
    return read_systemone(up)


def ask_openrouter(bare, ctx, prev, deadline=None):
    key = _or_key()
    if not key:
        raise RuntimeError("openrouter not configured")
    text = "\n".join("%s: %s" % kv for kv in _state(bare, ctx, prev).items())
    up = _post(OR_URL, {"model": OR_MODEL, "state": text,
                        "questions": _questions(prev is not None, EFFORT_EN, EFFORT_EN_INSTR)},
               key, OR_TIMEOUT, deadline)
    return read_systemone(up)


def ask_decima(bare, ctx, prev, deadline=None):
    """手机本地 Decima：只看本句，置信度不足就当失败。"""
    if not DECIMA_URL or DECIMA_URL == "0":
        raise RuntimeError("decima disabled")
    up = _post(DECIMA_URL, {"text": bare, "question": "这句话需要多少推理？按难度从低到高选一档。",
                            "choices": EFFORT_ZH, "lang": "zh", "kind": "choose"}, None, DECIMA_TIMEOUT, deadline)
    probs = up.get("probs") or {}
    vals = [float(probs[c]) for c in EFFORT_ZH]
    if any(not math.isfinite(x) or not 0 <= x <= 1 for x in vals):
        raise RuntimeError("decima returned invalid probabilities")
    idx = max(range(len(vals)), key=vals.__getitem__)
    if vals[idx] < DECIMA_MIN_CONF:
        raise RuntimeError("decima low conf %.3f" % vals[idx])
    return {"effort": float(idx), "risky": False, "inherit": None}


UPSTREAMS = [("siliconflow", ask_siliconflow), ("openrouter", ask_openrouter), ("decima", ask_decima)]


# ---- 通用 SystemOne 透传（DK judge 等）：不解读问题语义，原样交给决策模型 ----
def _judge_payload(req):
    if not isinstance(req, dict):
        raise ValueError("request body must be a JSON object")
    if "state" not in req or not isinstance(req.get("questions"), dict) or not req["questions"]:
        raise ValueError("missing state or questions")
    payload = dict(req)
    model = payload.get("model")
    if not model or model in ("router", "d-effort/router"):
        payload["model"] = SF_MODEL
    return payload


def ask_judge_siliconflow(req, deadline=None):
    key = _sf_key()
    if not key:
        raise RuntimeError("siliconflow not configured")
    return _post(SF_URL, _judge_payload(req), key, JUDGE_TIMEOUT, deadline)


def ask_judge_openrouter(req, deadline=None):
    key = _or_key()
    if not key:
        raise RuntimeError("openrouter not configured")
    payload = _judge_payload(req)
    payload["model"] = OR_MODEL
    return _post(OR_URL, payload, key, JUDGE_TIMEOUT, deadline)


JUDGE_UPSTREAMS = [("siliconflow", ask_judge_siliconflow), ("openrouter", ask_judge_openrouter)]


def judge(req, upstreams=None):
    """通用 SystemOne 请求 -> (响应字典, 上游名)。请求格式错抛 ValueError，上游全挂抛 RuntimeError。"""
    payload = _judge_payload(req)
    deadline = time.monotonic() + JUDGE_BUDGET
    errs = []
    for name, fn in (JUDGE_UPSTREAMS if upstreams is None else upstreams):
        key = "judge:" + name
        if time.monotonic() >= deadline:
            errs.append("judge budget exhausted")
            break
        if time.time() < _DOWN.get(key, 0):
            errs.append(name + ": cooldown")
            continue
        try:
            up = fn(payload, deadline)
            if not isinstance(up, dict) or not isinstance(up.get("answers"), dict):
                raise ValueError("upstream returned malformed SystemOne response")
            _DOWN.pop(key, None)
            return up, name
        except DeadlineExceeded as e:
            errs.append("%s: %s" % (name, e))
            break
        except Exception as e:  # noqa: BLE001 — 失败换下一家
            _DOWN[key] = time.time() + COOLDOWN
            errs.append("%s: %s: %s" % (name, type(e).__name__, str(e)[:200]))
            log("WARN judge %s failed: %s" % (name, errs[-1]))
    raise RuntimeError("all judge upstreams failed: " + "; ".join(errs))


def get_models(timeout=10):
    """代理硅基流动 /v1/models，供 DK --list-models 使用。"""
    key = _sf_key()
    if not key:
        raise RuntimeError("siliconflow not configured")
    req = Request("https://api.siliconflow.cn/v1/models", headers={"Authorization": "Bearer " + key})
    with urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def ask_all(bare, ctx, prev, upstreams=None):
    """按序问上游；失败的熔断 COOLDOWN 秒。返回 (答案, 上游名)，全挂抛异常。"""
    deadline = time.monotonic() + ASK_BUDGET
    errs = []
    for name, fn in (UPSTREAMS if upstreams is None else upstreams):
        if time.monotonic() >= deadline:
            errs.append("classifier budget exhausted")
            break
        if time.time() < _DOWN.get(name, 0):
            errs.append(name + ": cooldown")
            continue
        try:
            v = fn(bare, ctx, prev, deadline)
            if not isinstance(v, dict) or "effort" not in v:
                raise ValueError("upstream returned malformed decision")
            effort = float(v["effort"])
            if not math.isfinite(effort):
                raise ValueError("upstream returned non-finite effort")
            risky, inherit = v.get("risky", False), v.get("inherit")
            if not isinstance(risky, bool) or inherit not in (None, True, False):
                raise ValueError("upstream returned invalid risk/inherit fields")
            _DOWN.pop(name, None)
            return {"effort": effort, "risky": risky, "inherit": inherit}, name
        except DeadlineExceeded as e:
            errs.append("%s: %s" % (name, e))
            break
        except Exception as e:  # noqa: BLE001 — 任何失败都换下一家
            _DOWN[name] = time.time() + COOLDOWN
            errs.append("%s: %s: %s" % (name, type(e).__name__, str(e)[:120]))
            log("WARN %s failed: %s" % (name, errs[-1]))
    raise RuntimeError("all upstreams failed: " + "; ".join(errs))


def cache_key(bare, ctx, prev):
    data = json.dumps([bare, prev, sorted(ctx.items())], ensure_ascii=False,
                      separators=(",", ":")).encode()
    return hashlib.sha256(data).hexdigest()


def decide(st, upstreams=None):
    """返回 (档位索引, 理由)。st 是 magpie 的 state 字典。"""
    bare = clean(st.get("message") or st.get("text") or "")
    prev = level_of(st.get("previous_message_reasoning"))
    norm = norm_of(bare)
    if not bare:  # 剥完只剩系统注入：这轮没有用户指令
        STATS["inject"] += 1
        return (prev if prev is not None else 1), "empty"
    if prev is not None and is_continuation(norm):
        STATS["shortcut"] += 1
        risk_context = " ".join([bare] + [clean(st.get(k) or "") for k in ("opening_task", "previous_user_message")])
        idx = max(prev, RISKY_FLOOR) if _RISK_RE.search(risk_context) else prev
        return idx, "shortcut(word=%s)" % norm
    if prev is not None and is_injected(bare):
        STATS["inject"] += 1
        return prev, "injected"

    ctx = context_of(st)
    key = cache_key(bare, ctx, prev)
    hit = cache_get(key)
    if hit:
        STATS["cache"] += 1
        idx, why = hit[0], "cache(%s)" % hit[1]
    else:
        v, src = ask_all(bare, ctx, prev, upstreams)
        idx = to_idx(v["effort"])
        why = "%s(score=%.2f->%s" % (src, v["effort"], LEVEL_NAMES[idx])
        if prev is not None and v.get("inherit") is not False and idx < prev:
            idx, why = prev, why + ",inherit=" + LEVEL_NAMES[prev]
        if v.get("risky") and idx < RISKY_FLOOR:
            idx, why = RISKY_FLOOR, why + ",risky"
        risk_text = bare
        if prev is not None and v.get("inherit") is not False:
            risk_text += " " + " ".join(ctx.get(k, "") for k in ("opening_task", "previous_user_message"))
        if _RISK_RE.search(risk_text) and idx < RISKY_FLOOR:
            idx, why = RISKY_FLOOR, why + ",riskkw"
        why += ")"
        cache_put(key, idx, why)
    return idx, why


def answer(raw, upstreams=None):
    """原始请求体 -> (响应字典, 档位, 理由)。永不抛异常。"""
    global _LAST_IDX
    try:
        req = json.loads(raw or b"{}")
    except (TypeError, ValueError):
        req = {}
    req = req if isinstance(req, dict) else {}
    st = req.get("state")
    st = {"message": st} if isinstance(st, str) else st if isinstance(st, dict) else {}
    qs = req.get("questions")
    qs = qs if isinstance(qs, dict) else {}
    try:
        idx, why = decide(st, upstreams)
        _LAST_IDX = idx
    except Exception as e:  # noqa: BLE001 — 永不失败：沿用上一轮，不静默判 low
        prev = level_of(st.get("previous_message_reasoning"))
        idx = prev if prev is not None else _LAST_IDX if _LAST_IDX is not None else 1
        fallback_text = " ".join(clean(st.get(k) or "") for k in ("message", "text"))
        if _RISK_RE.search(fallback_text):
            idx = max(idx, RISKY_FLOOR)
        why = "DEGRADED(%s: %s, stick=%s)" % (type(e).__name__, str(e)[:200], LEVEL_NAMES[idx])
        degrade(type(e).__name__, e)
    answers = {}
    for qid, q in qs.items():
        crits = q.get("criteria") if isinstance(q, dict) else None
        answers[qid] = {"label": full_label(idx, crits), "score": idx}
    return {"answers": answers}, idx, why


def parse_allow(spec):
    """把 IP/CIDR 白名单解析成网段；写错的条目直接抛 ValueError，不让桥带着半截白名单起来。"""
    return [ipaddress.ip_network(x, strict=False) for x in spec]


ALLOW_NETS = parse_allow(ALLOW)


def bind_error(bind, nets):
    """非回环绑定必须配白名单：没有鉴权的桥不能只听一个可达地址。返回错误文案，None 表示放行。"""
    if bind in ("127.0.0.1", "::1", "localhost") or nets:
        return None
    return "CLASSIFIER_BRIDGE_BIND=%s 需要同时设置 CLASSIFIER_BRIDGE_ALLOW（逗号分隔 IP/CIDR）" % bind


def client_allowed(addr, nets):
    """白名单为空时放行（仅默认回环监听会走到）；非空时只放行网段内的来源地址。"""
    if not nets:
        return True
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return False
    return any(ip in net for net in nets)


class H(BaseHTTPRequestHandler):
    def _denied(self):
        host = self.client_address[0]
        if client_allowed(host, ALLOW_NETS):
            return False
        log("DENY %s %s" % (host, self.path))
        return True

    def do_POST(self):
        if self._denied():
            self._send(json.dumps({"error": "forbidden"}).encode(), 403)
            return
        t0 = time.time()
        n = int(self.headers.get("Content-Length", 0) or 0)
        raw = self.rfile.read(n) or b"{}"
        STATS["req"] += 1
        log("REQ " + self.path + " " + raw.decode("utf-8", "replace")[:500])
        if self.path.split("?", 1)[0] == "/judge":
            STATS["judge"] += 1
            try:
                body, src = judge(json.loads(raw or b"{}"))
            except ValueError as e:
                log("ANS judge BAD_REQUEST: %s" % str(e)[:200])
                self._send(json.dumps({"error": str(e)}).encode(), 400)
                return
            except Exception as e:  # noqa: BLE001 — 上游全挂返回 502
                log("ANS judge FAILED: %s" % str(e)[:400])
                self._send(json.dumps({"error": str(e)}).encode(), 502)
                return
            log("ANS judge via %s (%dms)" % (src, (time.time() - t0) * 1000))
            self._send(json.dumps(body).encode())
            return
        body, idx, why = answer(raw)
        log("ANS %s -> %s (%dms)" % (why, LEVEL_NAMES[idx], (time.time() - t0) * 1000))
        self._send(json.dumps(body).encode())

    def do_GET(self):
        if self._denied():
            self._send(json.dumps({"error": "forbidden"}).encode(), 403)
            return
        path = self.path.split("?", 1)[0]
        if path.startswith("/stats"):
            down = {k: round(v - time.time()) for k, v in _DOWN.items() if v > time.time()}
            body = {"ok": True, "cache_size": len(_CACHE), "cooldown": down, "state_dir": STATE_DIR, **STATS}
        elif path == "/judge/models":
            try:
                body = get_models()
            except Exception as e:  # noqa: BLE001 — 上游失败返回 502
                self._send(json.dumps({"error": str(e)}).encode(), 502)
                return
        else:
            body = {"ok": True}
        self._send(json.dumps(body).encode())

    def _send(self, body, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    port = int(ENV("CLASSIFIER_BRIDGE_PORT", "18998"))
    err = bind_error(BIND, ALLOW_NETS)
    if err:
        raise SystemExit(err)
    log("BOOT pid=%d bind=%s allow=%s upstreams=%s state=%s" % (os.getpid(), BIND, ",".join(ALLOW) or "-", ",".join(n for n, _ in UPSTREAMS), STATE_DIR))
    ThreadingHTTPServer((BIND, port), H).serve_forever()
