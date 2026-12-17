"""classifier-bridge.py 的性质测试：每条对应一个历史 bug 或隐含不变式。
只用标准库（随机生成输入），不打网络：上游用假函数替换。
跑法：python3 -m unittest /home/duanz/bin/tests/test_classifier_bridge.py
"""
import importlib.util, json, os, random, string, tempfile, time, unittest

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
    def fn(bare, ctx, prev):
        if calls is not None:
            calls.append((bare, ctx, prev))
        return {"effort": score, "risky": risky, "inherit": inherit}
    return [("fake", fn)]


def boom(bare, ctx, prev):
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

    def test_degraded_sticks_to_prev_not_low(self):
        # 历史 bug：上游全挂时静默判 low
        for prev in cb.LEVEL_NAMES:
            reset()
            st = {"message": "分析这段代码为什么慢", "previous_message_reasoning": prev}
            _, idx, why = cb.answer(json.dumps({"state": st}).encode(), upstreams=[("x", boom)])
            self.assertEqual(idx, cb.level_of(prev))
            self.assertIn("DEGRADED", why)

    def test_continuation_never_downgrades(self):
        for _ in range(N):
            prev = R.randrange(4)
            st = {"message": R.choice(sorted(cb.CONTINUE_WORDS)), "previous_message_reasoning": cb.LEVEL_NAMES[prev]}
            idx, _ = cb.decide(st, upstreams=[("x", boom)])  # 快路径不该碰上游
            self.assertEqual(idx, prev)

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

    def test_context_sent_and_truncated(self):
        calls = []
        st = {"message": "接着修", "recent_tool_results": "x" * 5000 + "FAILED",
              "opening_task": "y" * 5000, "previous_message_reasoning": "medium"}
        cb.decide(st, upstreams=fake(1, calls=calls))
        ctx = calls[0][1]
        self.assertTrue(ctx["recent_tool_results"].endswith("FAILED"))  # 工具结果保留末尾
        self.assertTrue(all(len(v) <= cb.CTX_CHARS for v in ctx.values()))

    def test_cooldown_skips_dead_upstream(self):
        # 历史 bug：死掉的上游每轮都先等满超时，整轮超过 magpie 的 15s
        hits = []

        def slow_dead(b, c, p):
            hits.append(1)
            raise TimeoutError

        ups = [("dead", slow_dead)] + fake(2)
        for i in range(5):
            cb._CACHE.clear()
            idx, why = cb.decide({"message": "分析一下第%d个模块" % i}, upstreams=ups)
            self.assertEqual(idx, 2)
        self.assertEqual(len(hits), 1)

    def test_worst_case_deadline_under_magpie_timeout(self):
        # 不变式：所有上游超时之和 < magpie 给判档的 15s
        self.assertLess(cb.SF_TIMEOUT + cb.OR_TIMEOUT + cb.DECIMA_TIMEOUT, 15)

    def test_label_echoes_magpie_criteria(self):
        crits = ["L0 原文", "L1 原文", "L2 原文", "L3 原文"]
        raw = json.dumps({"state": {"message": "设计一个分布式锁"}, "questions": {"e": {"criteria": crits}}})
        body, idx, _ = cb.answer(raw.encode(), upstreams=fake(3))
        self.assertEqual(body["answers"]["e"], {"label": "L3 原文", "score": 3})


if __name__ == "__main__":
    unittest.main()
