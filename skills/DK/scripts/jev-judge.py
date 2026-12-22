#!/usr/bin/env python3
"""DK 决策验证层 —— 本机 d-effort 决策路由桥的 TypeSafe System One 客户端。

协议（与 TypeSafe System One 相同）：
  POST {DK_JUDGE_URL}
    body: {"state": <str|obj>, "model": "<id>", "questions": {name: question}}
    question: {"type": "noul",   "instructions", "criteria": {"true","false"}}
            | {"type": "choice", "instructions", "criteria": {label: desc}}
            | {"type": "score",  "instructions", "criteria": [level0, level1, ...]}
  resp: {"model", "answers": {name: answer}, "usage": {"input_tokens","output_tokens"}}
    answer: {"type":"noul","noul":float}        # P(yes)∈[0,1]
          | {"type":"choice","choice":str,"confidence":float,"probabilities":{label:p}}
          | {"type":"score","score":float,"confidence":float,"legend","probabilities"}

默认请求本机 d-effort 决策路由桥 http://127.0.0.1:18998/judge（与 Magpie 判档共用服务），
默认模型 SemIf；桥按序转发硅基流动 SemIf → OpenRouter pplx-decider，密钥由桥管理。
可用 DK_JUDGE_URL 覆盖地址。

用法：
  jev-judge.py --list-models
  echo '{"state":"...","questions":{...}}' | jev-judge.py [--model SemIf]
  jev-judge.py --model Kev-4B --input req.json --output out.json
未指定 --model 时用 DEFAULT_MODEL。questions 缺省 type=choice 不允许，必须显式。
"""
import argparse
import http.client
import json
import os
import sys
from urllib.parse import urlparse

JUDGE_URL = os.environ.get("DK_JUDGE_URL", "http://127.0.0.1:18998/judge")
DEFAULT_MODEL = "SemIf"


def _request(method: str, suffix: str, body: dict | None) -> dict:
    u = urlparse(JUDGE_URL)
    if u.scheme not in ("http", "https") or not u.hostname:
        sys.stderr.write(f"invalid DK_JUDGE_URL: {JUDGE_URL}\n")
        raise SystemExit(2)
    data = None if body is None else json.dumps(body).encode("utf-8")
    port = u.port or (443 if u.scheme == "https" else 80)
    conn_cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
    conn = conn_cls(u.hostname, port, timeout=60)
    path = u.path.rstrip("/") + suffix
    try:
        conn.request(
            method,
            path,
            body=data,
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        payload = resp.read().decode("utf-8", "replace")
        if resp.status >= 400:
            sys.stderr.write(f"HTTP {resp.status} {path}: {payload[:500]}\n")
            raise SystemExit(2)
        return json.loads(payload)
    finally:
        conn.close()


def main() -> None:
    ap = argparse.ArgumentParser(description="DK judge via local d-effort router bridge")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--input", help="请求 JSON 文件；缺省读 stdin")
    ap.add_argument("--output", help="响应写入文件；缺省打印 stdout")
    ap.add_argument("--list-models", action="store_true", help="GET /judge/models 列出可用模型名")
    args = ap.parse_args()

    if args.list_models:
        out = _request("GET", "/models", None)
        models = out.get("data", out.get("models", out))
        print(json.dumps(models, ensure_ascii=False, indent=2))
        return

    if args.input:
        with open(args.input, encoding="utf-8") as fh:
            raw = fh.read()
    else:
        raw = sys.stdin.read()
    body = json.loads(raw)
    body.setdefault("model", args.model)
    missing = {"state", "questions"} - body.keys()
    if missing:
        sys.stderr.write(f"missing keys: {sorted(missing)}\n")
        raise SystemExit(2)
    resp = _request("POST", "", body)
    text = json.dumps(resp, ensure_ascii=False, indent=2)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    else:
        print(text)


if __name__ == "__main__":
    main()
