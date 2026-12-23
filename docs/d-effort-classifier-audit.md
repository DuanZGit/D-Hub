# D-Effort classifier bridge: property tests and invariants

Scope: `plugins/d-effort-magpie/classifier-bridge.py` and its offline tests. This is a behavior audit, not a proof of network infrastructure or model judgment quality.

## Performance and size evidence

The pre-rewrite backup is 752 physical lines / 631 nonblank noncomment lines. The bridge before this audit was 465 / 370, a 38.2% physical-line and 41.4% nonblank noncomment reduction. That is short of half; further cuts would remove behavior or compress prompts and make them harder to verify. The present audit adds validation code, so it does not claim a 50% reduction.

A current log snapshot contains 233 requests: 61 fast-path requests had median 0 ms, p90 1 ms, max 2 ms; 172 SiliconFlow decisions had median 342 ms, p90 524 ms, max 3,610 ms. Historical notes record a system-notification path falling from about 5.5 s to 0.04 s (over 100x for that path), while normal model-backed decisions remain network-bound. These are different samples and periods; they do not establish a general 100x speedup. A same-input, same-provider pre/post benchmark does not exist.

## Documented bugs and newly found counterexamples

There is no complete issue or bug ledger in the D-Hub Git history: the plugin file first appears in commit `e145a93`. The following list is reconstructed from dated OpenViking incident notes, the pre-rewrite backup, current source comments, and tests. It covers documented issues, not necessarily every bug ever fixed.

| Documented issue | Evidence source | Regression coverage |
|---|---|---|
| Runtime/harness text polluted task classification; empty system notifications still called the model | 2026-11-05 incident note; source comments | `test_runtime_context_removed`, `test_injected_reminder_keeps_prev`, `test_empty_after_cleaning_skips_upstream` |
| Criteria response did not echo Magpie's label text | 2026-11-05 note | `test_label_echoes_magpie_criteria` |
| Upstream failure could silently fall to low | 2026-11-02 / 11-12 notes | `test_degraded_sticks_to_prev_not_low`, `test_degraded_cold_start_is_medium`, `test_degraded_risky_request_keeps_risk_floor` |
| Repeated dead upstream caused repeated timeout waits | 2026-11-02 note | `test_cooldown_skips_dead_upstream`; total queue deadline now has `test_queue_wait_is_bounded_by_deadline` |
| Score was treated as 0..1 instead of 0..3 | 2026-12-18 source note | `test_score_is_0_to_3_scale`, `test_monotonic`, `test_idx_always_in_range` |
| Risk answer key was read as `risk` instead of `risky`; risky continuation skipped the floor | 2026-12-18 note and audit counterexample | `test_risky_key_is_risky`, `test_risky_floor`, `test_continuation_risk_floor_uses_previous_context` |
| Max reasoning tier was unreachable through legacy `xhigh` naming | 2026-12-18 note | `test_top_level_is_max_and_xhigh_alias` |
| Malformed state could crash the whole request | 2026-12-18 source note | `test_never_throws_on_garbage`, `test_answer_handles_non_json_types` |
| Cache could reuse a short message under different context | 2026-11-02 note and pre-rewrite backup | `test_cache_key_includes_context_for_short`; expanded to full message and all passed context fields by `test_cache_key_uses_full_message_and_all_context` |
| `CACHE_MAX=0` caused an eviction error | Counterexample from audit | `test_cache_disabled_when_max_is_zero` |
| Decima could accept NaN confidence; malformed upstream output could prevent trying the next provider | Counterexamples from audit | `test_decima_rejects_nan_probabilities`, `test_malformed_upstream_falls_through` |

The 2026-11-02 note also records persistent-log location and a concurrency cap. Logging location has no regression test; the semaphore's concurrency cap now has a parallel-load test, but the test does not measure provider load behavior or cooldown races.

## Invariants: proof obligations and boundaries

| Property | Evidence / status | Boundary or counterexample |
|---|---|---|
| `to_idx` returns an index in 0..3 and is monotone for finite numeric scores | Clamp + floor implementation; randomized range and monotonic tests | `UP_BIAS` is environment-configurable and not validated; NaN/infinite configuration values can still break `floor` |
| Cached decisions are keyed by the entire cleaned message, prior level, and all context fields actually sent upstream | SHA-256 over canonical JSON; tests vary text after character 400 and opening task | Cryptographic collision is theoretically possible; cache TTL still uses wall-clock time, so clock rollback can extend validity |
| Cache entries do not exceed configured positive `CACHE_MAX`; non-positive capacity disables insertion | `cache_put` guard and zero-capacity test | Expiry is lazy; stale unrelated entries stay resident until eviction/access |
| A risky model result or matching risk text in normal/degraded handling, or risky prior context during continuation, is at least `high` | Post-classification floor and risk tests | The finite keyword regex can miss wording outside its patterns; the injected-text shortcut intentionally returns the prior tier and does not interpret reminder contents |
| An explicit new-task judgment may lower the tier; continuation or unknown inherit preserves the prior tier | `inherit=False` is the only downgrading case; tests cover explicit new and unknown | Decima only judges effort. In fallback its `inherit=None` conservatively sticks to the prior level when one exists; it still cannot understand task context by itself |
| Invalid upstream shapes are treated as provider failures and allow ordered failover | `ask_all` validates response before accepting; malformed-provider test | A hard overall deadline can stop failover before later providers are tried |
| Upstream slot waiting and request timeouts share a 13.5 s monotonic budget | `ASK_BUDGET`, deadline passed through `_post`, queue-timeout test | This bounds application waits in the normal urllib path, not a formal wall-clock guarantee: DNS resolution, OS scheduling, logging, and repeated socket reads can add time |
| Concurrent upstream requests are capped by the semaphore | `_SEM` wraps each request; `test_concurrency_is_bounded_by_semaphore` verifies the active call ceiling | Concurrent cache misses can issue duplicate identical model calls; cooldown check/set also races, so simultaneous failures can duplicate one dead-provider call |
| Cold-start all-upstream failure returns medium unless the current text matches a risky keyword; otherwise failure sticks to the incoming prior tier, with a direct risk floor | `answer` fallback and tests | `_LAST_IDX` is process-global when the request has no prior level; concurrent sessions can influence that last-resort value |
| A normalized exact whitelist continuation avoids model calls | Whole-string whitelist reducer and randomized whitelist test | The whitelist is finite; “确认”/“执行” is context-sensitive, so risk from opening/previous user text is checked before passthrough |
| HTTP listener defaults to loopback; a non-loopback `CLASSIFIER_BRIDGE_BIND` refuses to start without an IP/CIDR `CLASSIFIER_BRIDGE_ALLOW`, and sources outside the allowlist get 403 | `bind_error` / `client_allowed` + `Access` tests | The allowlist is source-IP based and requests carry no authentication: any host in an allowed subnet can call the bridge. POST path and body size are not bounded/validated; malformed `Content-Length` may escape the handler |

“Formally prove every invariant” is limited by the Python runtime, urllib, DNS, concurrency scheduling, and model outputs. The table states what follows from local code and tests, then records counterexamples where a universal guarantee does not hold. The 46 offline tests validate deterministic code behavior only; they do not prove model classification accuracy, service latency under load, or external-provider reliability.
