"""classifier-bridge.py 的性质测试：每条对应一个历史 bug 或隐含不变式。
只用标准库（随机生成输入），不打网络：上游用假函数替换。
跑法：python3 tests/test_classifier_bridge.py
"""
import importlib.util, ipaddress, json, os, random, string, tempfile, threading, time, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("CLASSIFIER_BRIDGE_STATE_DIR", tempfile.mkdtemp())
_spec = importlib.util.spec_from_file_location("cb", os.path.join(HERE, "..", "classifier-bridge.py"))
cb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cb)

R = random.Random(1214)
N = 500
ALPHA = string.ascii_letters + string.digits + " ,.!?。，！？好继续修改的了吗代码并发死锁架构"


def rtext(n=40):
    return "".join(R.choice(ALPHA) for _ in range(R.randint(0, n)))


def fake(score, risky=False, inherit=None, calls=None):
    def fn(bare, ctx, prev, deadline=None):
        if calls is not None:
            calls.append((bare, ctx, prev))
        return {"effort": score, "risky": risky, "inherit": inherit}
    return [("fake", fn)]


def boom(bare, ctx, prev, deadline=None):
    raise TimeoutError("upstream hang")


def reset():
    cb._CACHE.clear()
    cb._DOWN.clear()
    cb._LAST_IDX = None


class Scoring(unittest.TestCase):
    def test_idx_always_in_range(self):
        # 不变式：任何分数（含越界、NaN、字符串、None）都映射到合法档位
        for _ in range(N):
            s = R.choice([R.uniform(-10, 10), float("nan"), float("inf"), None, "x", R.randint(-3, 7)])
            self.assertIn(cb.to_idx(s), range(len(cb.LEVEL_NAMES)))

    def test_monotonic(self):
        # 不变式：分数越高档位不降
        xs = sorted(R.uniform(-1, 4) for _ in range(N))
        idx = [cb.to_idx(x) for x in xs]
        self.assertEqual(idx, sorted(idx))

    def test_score_is_0_to_3_scale(self):
        # 历史 bug：把 0..3 的分当 0..1 再乘 3，导致全线判重。整数分必须原样落档
        for k in range(4):
            self.assertEqual(cb.to_idx(k), k)

    def test_up_bias_rounds_up(self):
        self.assertEqual(cb.to_idx(1.4), 2)   # 偏重：x.35 起进位
        self.assertEqual(cb.to_idx(1.3), 1)

    def test_top_level_is_max_and_xhigh_alias(self):
        # 历史 bug：最高档曾是 xhigh，DeepSeek 把 xhigh 映射成 High，Max 永远到不了
        self.assertEqual(cb.LEVEL_NAMES[-1], "max")
        self.assertEqual(cb.level_of("xhigh"), 3)
        self.assertEqual(cb.level_of("MAX"), 3)
        self.assertIsNone(cb.level_of("ultra-bogus"))


class Parsing(unittest.TestCase):
    def test_risky_key_is_risky(self):
        # 历史 bug：比对 "risk" 而 criteria 键是 "risky"，risky 从未生效
        up = {"answers": {"effort": {"score": 0.2}, "risk": {"choice": "risky"}}}
        self.assertTrue(cb.read_systemone(up)["risky"])
        self.assertIn("risky", cb.RISK_ZH)

    def test_inherit_parse(self):
        for ch, want in [("continue", True), ("new", False), ("??", None)]:
            up = {"answers": {"effort": {"score": 1}, "inherit": {"choice": ch}}}
            self.assertIs(cb.read_systemone(up)["inherit"], want)

    def test_missing_score_raises(self):
        for up in [{}, None, {"answers": {}}, {"answers": {"effort": "x"}}]:
            with self.assertRaises(Exception):
                cb.read_systemone(up)


class Cleaning(unittest.TestCase):
    def test_strip_is_idempotent(self):
        for _ in range(N):
            t = rtext(80) + R.choice(["", "<acp tokens=\"1\">m001</acp>", "\nCurrent working directory: /x\n"])
            self.assertEqual(cb.clean(cb.clean(t)), cb.clean(t))

    def test_runtime_context_removed(self):
        t = "Current runtime context\nCurrent working directory: /a\n帮我重构调度器"
        self.assertEqual(cb.clean(t), "帮我重构调度器")

    def test_empty_after_cleaning_skips_upstream(self):
        calls = []
        idx, why = cb.decide({"message": "Current working directory: /a", "previous_message_reasoning": "high"},
                             upstreams=fake(3, calls=calls))
        self.assertEqual(idx, 2)
        self.assertEqual(calls, [])

    def test_continuation_only_whitelist_words(self):
        # 不变式：续接判定只认白名单拼接；任何夹带其它字符的句子都不是续接
        words = list(cb.CONTINUE_WORDS)
        for _ in range(N):
            s = "，".join(R.choice(words) for _ in range(R.randint(1, 4)))
            self.assertTrue(cb.is_continuation(cb.norm_of(s)), s)
        self.assertFalse(cb.is_continuation(""))
        self.assertFalse(cb.is_continuation(cb.norm_of("继续排查这个死锁")))
        self.assertFalse(cb.is_continuation(cb.norm_of("修一下登录页的并发 bug")))


class Decide(unittest.TestCase):
    def setUp(self):
        reset()

    def test_never_throws_on_garbage(self):
        # 历史 bug：state 是字符串时 AttributeError 整轮挂掉
        for _ in range(N):
            raw = R.choice([b"", b"null", b"[]", b"{", json.dumps({"state": rtext()}).encode(),
                            json.dumps({"state": {"message": rtext()}, "questions": rtext()}).encode(),
                            json.dumps({"state": R.randint(0, 9), "questions": {"e": {"criteria": 3}}}).encode()])
            body, idx, why = cb.answer(raw, upstreams=[("x", boom)])
            self.assertIn(idx, range(4))
            self.assertIsInstance(body["answers"], dict)

    def test_answer_handles_non_json_types(self):
        body, idx, why = cb.answer(1, upstreams=[("x", boom)])
        self.assertEqual(body, {"answers": {}})
        self.assertIn(idx, range(4))

    def test_degraded_sticks_to_prev_not_low(self):
        # 历史 bug：上游全挂时静默判 low
        for prev in cb.LEVEL_NAMES:
            reset()
            st = {"message": "分析这段代码为什么慢", "previous_message_reasoning": prev}
            _, idx, why = cb.answer(json.dumps({"state": st}).encode(), upstreams=[("x", boom)])
            self.assertEqual(idx, cb.level_of(prev))
            self.assertIn("DEGRADED", why)

    def test_degraded_risky_request_keeps_risk_floor(self):
        raw = json.dumps({"state": {"message": "删除线上生产数据库"}}).encode()
        _, idx, why = cb.answer(raw, upstreams=[("x", boom)])
        self.assertEqual(idx, cb.RISKY_FLOOR)
        self.assertIn("DEGRADED", why)

    def test_degraded_cold_start_is_medium(self):
        _, idx, why = cb.answer(b'{"state":{"message":"x"}}', upstreams=[("x", boom)])
        self.assertEqual(idx, 1)
        self.assertIn("DEGRADED", why)

    def test_continuation_never_downgrades(self):
        for _ in range(N):
            prev = R.randrange(4)
            st = {"message": R.choice(sorted(cb.CONTINUE_WORDS)), "previous_message_reasoning": cb.LEVEL_NAMES[prev]}
            idx, _ = cb.decide(st, upstreams=[("x", boom)])  # 快路径不该碰上游
            self.assertEqual(idx, prev)

    def test_continuation_risk_floor_uses_previous_context(self):
        idx, why = cb.decide({"message": "确认", "previous_message_reasoning": "low",
                              "previous_user_message": "删除线上生产数据库"}, upstreams=[("x", boom)])
        self.assertEqual(idx, cb.RISKY_FLOOR)
        self.assertIn("shortcut", why)

    def test_inherit_takes_max(self):
        for _ in range(N):
            reset()
            prev, score = R.randrange(4), R.uniform(0, 3)
            st = {"message": "按这个思路往下做 " + rtext(5), "previous_message_reasoning": cb.LEVEL_NAMES[prev]}
            idx, _ = cb.decide(st, upstreams=fake(score, inherit=True))
            self.assertEqual(idx, max(prev, cb.to_idx(score)))

    def test_new_task_can_go_down(self):
        st = {"message": "顺便问下现在几点", "previous_message_reasoning": "max"}
        idx, _ = cb.decide(st, upstreams=fake(0.0, inherit=False))
        self.assertEqual(idx, 0)

    def test_unknown_inherit_does_not_downgrade(self):
        st = {"message": "接着修", "previous_message_reasoning": "max"}
        idx, _ = cb.decide(st, upstreams=fake(0.0, inherit=None))
        self.assertEqual(idx, 3)

    def test_risky_floor(self):
        for _ in range(N):
            reset()
            st = {"message": "部署 " + rtext(10)}
            idx, _ = cb.decide(st, upstreams=fake(R.uniform(0, 3), risky=True))
            self.assertGreaterEqual(idx, cb.RISKY_FLOOR)
        idx, _ = cb.decide({"message": "帮我 rm -rf 掉生产环境的旧目录"}, upstreams=fake(0))
        self.assertGreaterEqual(idx, cb.RISKY_FLOOR)

    def test_injected_reminder_keeps_prev(self):
        st = {"message": "Efficiency nudge: compress early and keep context lean", "previous_message_reasoning": "high"}
        idx, why = cb.decide(st, upstreams=[("x", boom)])
        self.assertEqual((idx, why), (2, "injected"))

    def test_cache_key_includes_context_for_short(self):
        # 历史 bug：缓存键只看本句，同一句「看看」在不同上下文里复用了旧档位
        calls = []
        a = {"message": "看看原因", "previous_user_message": "你好"}
        b = {"message": "看看原因", "previous_user_message": "三个服务之间的分布式死锁"}
        cb.decide(a, upstreams=fake(0, calls=calls))
        cb.decide(b, upstreams=fake(3, calls=calls))
        self.assertEqual(len(calls), 2)
        cb.decide(a, upstreams=fake(0, calls=calls))
        self.assertEqual(len(calls), 2)  # 同上下文命中缓存

    def test_cache_key_uses_full_message_and_all_context(self):
        calls = []
        prefix = "x" * 400
        cases = [
            ({"message": prefix + "A", "opening_task": "简单任务"}, 0),
            ({"message": prefix + "B", "opening_task": "跨服务并发故障"}, 3),
            ({"message": "看看", "opening_task": "部署生产系统"}, 2),
            ({"message": "看看", "opening_task": "你好"}, 0),
        ]
        for st, score in cases:
            cb.decide(st, upstreams=fake(score, calls=calls))
        self.assertEqual(len(calls), len(cases))
        cb.decide(cases[0][0], upstreams=fake(3, calls=calls))
        self.assertEqual(len(calls), len(cases))  # 完全相同输入仍复用缓存

    def test_context_sent_and_truncated(self):
        calls = []
        st = {"message": "接着修", "recent_tool_results": "x" * 5000 + "FAILED",
              "opening_task": "y" * 5000, "previous_message_reasoning": "medium"}
        cb.decide(st, upstreams=fake(1, calls=calls))
        ctx = calls[0][1]
        self.assertTrue(ctx["recent_tool_results"].endswith("FAILED"))  # 工具结果保留末尾
        self.assertTrue(all(len(v) <= cb.CTX_CHARS for v in ctx.values()))

    def test_cache_disabled_when_max_is_zero(self):
        old = cb.CACHE_MAX
        cb.CACHE_MAX = 0
        try:
            cb.cache_put("k", 2, "why")
            self.assertNotIn("k", cb._CACHE)
        finally:
            cb.CACHE_MAX = old

    def test_cooldown_skips_dead_upstream(self):
        # 历史 bug：死掉的上游每轮都先等满超时，整轮超过 magpie 的 15s
        hits = []

        def slow_dead(b, c, p, deadline=None):
            hits.append(1)
            raise TimeoutError

        ups = [("dead", slow_dead)] + fake(2)
        for i in range(5):
            cb._CACHE.clear()
            idx, why = cb.decide({"message": "分析一下第%d个模块" % i}, upstreams=ups)
            self.assertEqual(idx, 2)
        self.assertEqual(len(hits), 1)

    def test_malformed_upstream_falls_through(self):
        good = fake(3)[0][1]
        idx, why = cb.decide({"message": "设计服务架构"}, upstreams=[("bad", lambda *a: {}), ("good", good)])
        self.assertEqual(idx, 3)
        self.assertIn("good", why)

    def test_queue_wait_is_bounded_by_deadline(self):
        old = cb._SEM
        cb._SEM = threading.Semaphore(0)
        try:
            start = time.monotonic()
            with self.assertRaises(cb.DeadlineExceeded):
                cb._post("http://invalid", {}, None, 1, time.monotonic() + 0.03)
            self.assertLess(time.monotonic() - start, 0.2)
        finally:
            cb._SEM = old

    def test_concurrency_is_bounded_by_semaphore(self):
        old_sem, old_urlopen = cb._SEM, cb.urlopen
        cb._SEM = threading.BoundedSemaphore(2)
        lock, state = threading.Lock(), {"active": 0, "maximum": 0}
        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self):
                time.sleep(0.01)
                with lock: state["active"] -= 1
                return b"{}"
        def fake_urlopen(*args, **kwargs):
            with lock:
                state["active"] += 1
                state["maximum"] = max(state["maximum"], state["active"])
            return Response()
        cb.urlopen = fake_urlopen
        errors = []
        def call():
            try: cb._post("http://local", {}, None, 1, time.monotonic() + 2)
            except Exception as e: errors.append(e)
        threads = [threading.Thread(target=call) for _ in range(8)]
        try:
            for thread in threads: thread.start()
            for thread in threads: thread.join(2)
            self.assertFalse(errors)
            self.assertEqual(state["maximum"], 2)
        finally:
            cb.urlopen, cb._SEM = old_urlopen, old_sem

    def test_decima_rejects_nan_probabilities(self):
        old_post, old_url = cb._post, cb.DECIMA_URL
        cb._post = lambda *a, **kw: {"probs": {label: float("nan") for label in cb.EFFORT_ZH}}
        cb.DECIMA_URL = "http://local"
        try:
            with self.assertRaisesRegex(RuntimeError, "invalid probabilities"):
                cb.ask_decima("message", {}, None)
        finally:
            cb._post, cb.DECIMA_URL = old_post, old_url

    def test_worst_case_deadline_under_magpie_timeout(self):
        self.assertLess(cb.ASK_BUDGET, 15)
        self.assertLess(cb.SF_TIMEOUT + cb.OR_TIMEOUT + cb.DECIMA_TIMEOUT, 15)

    def test_label_echoes_magpie_criteria(self):
        crits = ["L0 原文", "L1 原文", "L2 原文", "L3 原文"]
        raw = json.dumps({"state": {"message": "设计一个分布式锁"}, "questions": {"e": {"criteria": crits}}})
        body, idx, _ = cb.answer(raw.encode(), upstreams=fake(3))
        self.assertEqual(body["answers"]["e"], {"label": "L3 原文", "score": 3})


class Judge(unittest.TestCase):
    def test_passthrough_and_default_model(self):
        seen = {}

        def up(req, deadline=None):
            seen.update(req)
            return {"answers": {"which": {"type": "choice", "choice": "A"}}}

        req = {"state": {"message": "选哪个"}, "questions": {"which": {"type": "choice"}}}
        body, src = cb.judge(req, upstreams=[("fake", up)])
        self.assertEqual(body["answers"]["which"]["choice"], "A")
        self.assertEqual(src, "fake")
        self.assertEqual(seen["model"], cb.SF_MODEL)
        self.assertNotIn("model", req)  # 不修改调用方对象

    def test_explicit_model_is_kept(self):
        seen = {}

        def up(req, deadline=None):
            seen.update(req)
            return {"answers": {"q": {"type": "noul", "noul": 0.5}}}

        cb.judge({"state": "x", "model": "Kev-4B", "questions": {"q": {"type": "noul"}}},
                 upstreams=[("fake", up)])
        self.assertEqual(seen["model"], "Kev-4B")

    def test_falls_back_to_next_upstream(self):
        def bad(req, deadline=None):
            raise TimeoutError("sf down")

        def good(req, deadline=None):
            return {"answers": {"q": {"type": "noul", "noul": 0.25}}}

        body, src = cb.judge({"state": "x", "questions": {"q": {"type": "noul"}}},
                             upstreams=[("sf", bad), ("or", good)])
        self.assertEqual(src, "or")
        self.assertEqual(body["answers"]["q"]["noul"], 0.25)

    def test_malformed_response_falls_through(self):
        def bad(req, deadline=None):
            return {"not_answers": {}}

        def good(req, deadline=None):
            return {"answers": {"q": {"noul": 0.1}}}

        _, src = cb.judge({"state": "x", "questions": {"q": {"type": "noul"}}},
                          upstreams=[("bad", bad), ("good", good)])
        self.assertEqual(src, "good")

    def test_rejects_bad_request(self):
        for bad in [None, [], {}, {"state": "x"}, {"state": "x", "questions": {}}, {"questions": {"q": {}}}]:
            with self.assertRaises(ValueError):
                cb.judge(bad, upstreams=[])

    def test_judge_cooldown_is_separate_from_classifier(self):
        reset()
        cb._DOWN["siliconflow"] = time.time() + 60
        try:
            body, src = cb.judge(
                {"state": "x", "questions": {"q": {"type": "noul"}}},
                upstreams=[("siliconflow", lambda req, deadline=None: {"answers": {"q": {"noul": 0.1}}})])
            self.assertEqual(src, "siliconflow")
            self.assertEqual(body["answers"]["q"]["noul"], 0.1)
        finally:
            reset()


class Access(unittest.TestCase):
    def test_default_bind_is_loopback(self):
        self.assertEqual(cb.BIND, "127.0.0.1")

    def test_public_bind_requires_allowlist(self):
        self.assertIsNone(cb.bind_error("127.0.0.1", []))
        self.assertIsNone(cb.bind_error("0.0.0.0", [ipaddress.ip_network("192.168.5.0/24")]))
        self.assertIsNotNone(cb.bind_error("0.0.0.0", []))
        self.assertIsNotNone(cb.bind_error("192.168.5.242", []))

    def test_allowlist_filters_sources(self):
        nets = cb.parse_allow(["127.0.0.1/32", "192.168.5.0/24", "10.7.0.0/24"])
        for ip in ("127.0.0.1", "192.168.5.99", "192.168.5.242", "10.7.0.3"):
            self.assertTrue(cb.client_allowed(ip, nets), ip)
        for ip in ("8.8.8.8", "192.168.6.5", "10.8.0.1", "nonsense"):
            self.assertFalse(cb.client_allowed(ip, nets), ip)

    def test_bad_allow_entry_raises(self):
        with self.assertRaises(ValueError):
            cb.parse_allow(["192.168.5.0/24", "nonsense"])

    def test_empty_allowlist_allows(self):
        self.assertTrue(cb.client_allowed("8.8.8.8", []))


if __name__ == "__main__":
    unittest.main()
