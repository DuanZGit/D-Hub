import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../extensions/d-usage/assets/pi-web-usage.js", import.meta.url), "utf8");
const start = source.indexOf("  function scheduleInitialPiStats() {");
const end = source.indexOf("  // ── 聚合计算", start);
assert.ok(start >= 0 && end > start, "test the shipped startup scheduler");
const scheduler = source.slice(start, end);

function harness({ idle = true, initialReady = false } = {}) {
  let now = 0;
  let ready = initialReady;
  let callback;
  let disconnected = false;
  let nextId = 0;
  const timers = new Map();
  const idleJobs = [];
  const requests = [];
  const model = { textContent: "model", getAttribute: () => "false" };
  const context = vm.createContext({
    Boolean,
    window: idle ? { requestIdleCallback: (run, options) => idleJobs.push({ run, options }) } : {},
    document: {
      documentElement: {},
      querySelector: (selector) => ready ? (selector === ".model-selector button" ? model : {}) : null,
    },
    MutationObserver: class {
      constructor(run) { callback = run; }
      observe() {}
      disconnect() { disconnected = true; }
    },
    setTimeout: (run, delay) => {
      const id = ++nextId;
      timers.set(id, { run, at: now + delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    fetchPiStats: (force) => requests.push({ at: now, force }),
  });
  vm.runInContext(scheduler + "\nscheduleInitialPiStats();", context);
  return {
    requests,
    idleJobs,
    get disconnected() { return disconnected; },
    ready() { ready = true; callback(); },
    mutate() { callback(); },
    idle() { for (const job of idleJobs.splice(0)) job.run(); },
    advance(ms) {
      const target = now + ms;
      while (true) {
        const next = [...timers].filter(([, job]) => job.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].run();
      }
      now = target;
    },
  };
}

test("usage startup waits for the UI for every readiness time before the fallback", () => {
  for (const delay of [0, 1, 50, 999, 1000, 2000, 4999]) {
    const h = harness();
    h.advance(delay);
    assert.equal(h.requests.length, 0, `stats started before UI at ${delay}ms`);
    assert.equal(h.idleJobs.length, 0);
    h.ready();
    assert.equal(h.disconnected, true);
    assert.equal(h.idleJobs.length, 1);
    assert.equal(h.idleJobs[0].options.timeout, 1200);
    h.idle();
    assert.deepEqual(h.requests, [{ at: delay, force: false }]);
    h.advance(10000);
    h.mutate();
    h.idle();
    assert.equal(h.requests.length, 1, "fallback and queued mutations cannot repeat startup");
  }
});

test("an already ready UI schedules once and honors the existing statistics cache", () => {
  const h = harness({ initialReady: true });
  assert.equal(h.requests.length, 0);
  h.idle();
  assert.deepEqual(h.requests, [{ at: 0, force: false }]);
  h.ready();
  h.idle();
  assert.equal(h.requests.length, 1);
});

test("a missing readiness selector has a bounded fallback and disconnects the observer", () => {
  const h = harness();
  h.advance(4999);
  assert.equal(h.idleJobs.length, 0);
  h.advance(1);
  assert.equal(h.disconnected, true);
  h.idle();
  assert.deepEqual(h.requests, [{ at: 5000, force: false }]);
  h.ready();
  h.idle();
  assert.equal(h.requests.length, 1);
});

test("browsers without requestIdleCallback still load usage after the UI or fallback", () => {
  for (const initialReady of [false, true]) {
    const h = harness({ idle: false, initialReady });
    if (!initialReady) h.advance(5000);
    assert.equal(h.requests.length, 0);
    h.advance(99);
    assert.equal(h.requests.length, 0);
    h.advance(1);
    assert.deepEqual(h.requests, [{ at: initialReady ? 100 : 5100, force: false }]);
    h.ready();
    h.advance(10000);
    assert.equal(h.requests.length, 1);
  }
});
