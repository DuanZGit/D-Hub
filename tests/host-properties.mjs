import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import test from 'node:test';

// Run: node --experimental-vm-modules --test tests/host-properties.mjs
// DHUB_TEST_REV=c5f4fae replays the same behavior cases against the migration commit.
// DHUB_NATIVE_MODULE optionally selects an already-built addon/package; never builds it.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const files = {
  trigger: 'extensions/skill-trigger/index.ts',
  collector: 'extensions/d-usage/src/collector.ts',
  search: 'extensions/skill-search/index.ts',
  keeper: 'extensions/pi-web-patch-keeper/index.ts',
};
const skillPath = '/home/duanz/.agents/skills/d-reach/SKILL.md';
const now = Date.parse('2026-12-15T12:00:00Z');
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

// Small boundary doubles keep host tests runnable without Rust, TypeBox or Pi.
// They are not a replacement for the optional native integration cases below.
const contract = {
  skillTriggerInputStrings(raw) {
    try {
      const value = JSON.parse(raw);
      return value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
    } catch { return ''; }
  },
  skillTriggerShouldBlock(tool, raw, off, read) {
    return !off && !read && ['web_search', 'fetch_content'].includes(tool)
      && (tool !== 'fetch_content' || /https?:\/\//i.test(raw))
      && !/#\s*d-reach\s*:\s*allow/i.test(raw);
  },
  dUsageParseAgy(raw) {
    const input = JSON.parse(raw);
    return JSON.stringify({ available: true, ok: true, stale: false,
      fetched_at: Math.trunc(input.nowSec), description: input.description,
      groups: input.command?.data?.groups ?? [], summary: null, error: null });
  },
  dUsageAggregateMagpie(raw) {
    const { today, rows, dayKeys } = JSON.parse(raw);
    const calls = rows.filter(row => !row.routing);
    const current = calls.filter(row => row.day === today);
    return JSON.stringify({ today: {
      requests: current.length,
      routing_requests: rows.filter(row => row.routing && row.day === today).length,
      input_tokens: current.reduce((sum, row) => sum + row.input, 0),
    }, daily_7d: dayKeys.map(date => ({ date })), recent_calls: calls.slice(0, 8) });
  },
  skillSearchRank(raw, query, limit) {
    return JSON.stringify(JSON.parse(raw).filter(s => s.name === query).slice(0, limit));
  },
  piWebPatchKeeperParseOutput(raw) {
    const request = JSON.parse(raw);
    if (request.phase === 'throttle') {
      let state;
      try { state = JSON.parse(request.state); } catch {}
      return JSON.stringify({ stateAt: request.now, throttleElapsed: state == null
        || request.now - Number(state.at ?? 0) >= Math.max(0, Number(request.intervalHours)) * 3600000 });
    }
    const output = request.output;
    const applied = Number(/(\d+) 处替换已处理/.exec(output)?.[1] ?? 0);
    return JSON.stringify({ applied, broken: Number(/(\d+) 处失效/.exec(output)?.[1] ?? 0),
      changed: applied > 0, logOutput: output.trim().replace(/\n/g, ' | '),
      pendingNote: applied > 0 ? `pi-web 补丁被升级冲掉 ${applied} 处，已自动重放。重启 pi-web 才生效：d_restart` : null });
  },
};
let native;
let nativeUnavailable;
try {
  native = require(process.env.DHUB_NATIVE_MODULE
    ? resolve(process.env.DHUB_NATIVE_MODULE) : join(root, 'native/pi-rust-core/index.js'));
  for (const name of Object.keys(contract)) assert.equal(typeof native[name], 'function', name);
} catch (err) {
  if (process.env.DHUB_NATIVE_MODULE) throw err;
  native = undefined;
  nativeUnavailable = err.message;
}

async function harness(t, { env = {}, core = contract, exec, fsOverrides = {} } = {}) {
  const home = fs.mkdtempSync(join(tmpdir(), 'dhub-host-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const calls = [];
  const nativeCalls = [];
  const nativeApi = Object.fromEntries(Object.entries(core).map(([name, fn]) => [name, (...args) => {
    nativeCalls.push({ name, args });
    return fn(...args);
  }]));
  const execFile = (file, args, options, callback) => {
    calls.push({ file, args, options });
    queueMicrotask(() => {
      try {
        const result = exec?.(file, args, options) ?? { error: new Error('not running') };
        callback(result.error ?? null, result.stdout ?? '', result.stderr ?? '');
      } catch (err) { callback(err, '', ''); }
    });
  };
  execFile[promisify.custom] = (...args) => new Promise((resolve, reject) => {
    execFile(...args, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr }));
  });
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({ Buffer, Date: Clock, console, process: {
    env: { ...process.env, HOME: home, AGY_BIN: '', PI_AGENT_DIR: join(home, 'agent'),
      MAGPIE_CONFIG_DIR: join(home, 'magpie'), PI_WEB_PATCH_OFF: '',
      PI_WEB_PATCH_INTERVAL_H: '6', PI_SKILL_TRIGGER_GATE: '', ...env },
    pid: process.pid, cwd: () => home,
    kill(pid, signal) { if (pid !== process.pid || signal !== 0) throw new Error('no process'); },
  } });
  const modules = new Map();
  const synthetic = (key, exports) => {
    if (!modules.has(key)) modules.set(key, new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context, identifier: key }));
    return modules.get(key);
  };
  async function source(path) {
    if (modules.has(path)) return modules.get(path);
    const text = process.env.DHUB_TEST_REV
      ? execFileSync('git', ['show', `${process.env.DHUB_TEST_REV}:${path}`], { cwd: root, encoding: 'utf8' })
      : fs.readFileSync(join(root, path), 'utf8');
    const module = new vm.SourceTextModule(stripTypeScriptTypes(text), { context, identifier: path });
    modules.set(path, module);
    await module.link(async (specifier, parent) => {
      if (specifier === '@duanz/pi-rust-core') return synthetic(specifier, nativeApi);
      if (specifier === 'typebox') return synthetic(specifier, { Type: {
        Object: x => x, Optional: x => x, String: x => ({ type: 'string', ...x }),
        Number: x => ({ type: 'number', ...x }),
      } });
      if (specifier === 'node:os') return synthetic(specifier, { ...require(specifier), homedir: () => home });
      if (specifier === 'node:fs') return synthetic(specifier, { ...fs, ...fsOverrides });
      if (specifier === 'node:child_process') return synthetic(specifier, {
        execFile, execFileSync() { throw new Error('Unexpected synchronous subprocess'); },
      });
      if (specifier.startsWith('node:')) return synthetic(specifier, require(specifier));
      if (specifier.startsWith('.')) return source(join(dirname(parent.identifier), `${specifier}.ts`));
      throw new Error(`Unexpected dependency: ${specifier}`);
    });
    return module;
  }
  async function load(kind) {
    const module = await source(files[kind]);
    await module.evaluate();
    if (kind === 'collector') return module.namespace;
    const handlers = new Map();
    const tools = new Map();
    module.namespace.default({ on: (name, fn) => handlers.set(name, fn),
      registerTool: tool => tools.set(tool.name, tool) });
    await tick();
    return { event: (name, ...args) => handlers.get(name)(...args), tools };
  }
  function put(path, value) {
    const file = join(home, path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  }
  const read = path => JSON.parse(fs.readFileSync(join(home, path), 'utf8'));
  return { home, load, put, read, calls, nativeCalls };
}

for (const [mode, core] of [['contract', contract], ...(native ? [['native', native]] : [])]) {
  test(`${mode}: trigger gate boundaries, malformed inputs and session reset`, async t => {
    const h = await harness(t, { core });
    const pi = await h.load('trigger');
    const invoke = (toolName, input) => pi.event('tool_call', { toolName, input });
    for (const input of [null, undefined, '', {}, { query: 'look up' }, 1n]) {
      assert.equal((await invoke('web_search', input))?.block, true);
    }
    const circular = {}; circular.self = circular;
    assert.equal((await invoke('web_search', circular))?.block, true);
    assert.equal(await pi.event('tool_call', {}), undefined);
    for (const tool of ['bash', 'read', 'custom_tool']) assert.equal(await invoke(tool, { url: 'https://site.test' }), undefined);
    for (const url of ['file:///tmp/a', '/tmp/image.png', '']) assert.equal(await invoke('fetch_content', { url }), undefined);
    assert.equal((await invoke('fetch_content', { url: 'HTTPs://site.test' }))?.block, true);
    for (const input of ['#d-reach:allow', { nested: ['#  D-REACH : allow'] }, { '#d-reach:allow': true }]) {
      assert.equal(await invoke('web_search', input), undefined);
    }
    await pi.event('tool_execution_start', { input: circular });
    assert.equal((await invoke('web_search', {}))?.block, true);
    await pi.event('tool_execution_start', { input: { path: skillPath } });
    assert.equal(await invoke('web_search', {}), undefined);
    await pi.event('session_start');
    assert.equal((await invoke('web_search', {}))?.block, true);
  });

  test(`${mode}: reminder cap, loaded-skill guard and gate switch`, async t => {
    const h = await harness(t, { core });
    const pi = await h.load('trigger');
    const prompt = { prompt: '全网搜索这个项目' };
    assert.equal(await pi.event('before_agent_start', { prompt: '本地重命名' }), undefined);
    assert.equal(await pi.event('before_agent_start', { ...prompt,
      systemPromptOptions: { skills: [{ name: 'd-reach' }] } }), undefined);
    for (let i = 0; i < 5; i++) {
      const result = await pi.event('before_agent_start', prompt);
      assert.equal(result.message.display, false);
      assert.match(result.message.content, /d-reach/);
    }
    assert.equal(await pi.event('before_agent_start', prompt), undefined);
    await pi.event('session_start');
    const badSkill = {}; badSkill.self = badSkill;
    assert.ok(await pi.event('before_agent_start', { ...prompt, systemPromptOptions: { skills: [badSkill] } }));
    for (const value of ['1', 'true', 'off', 'no', 'DISABLED']) {
      const off = await harness(t, { core, env: { PI_SKILL_TRIGGER_GATE: value } });
      const disabled = await off.load('trigger');
      assert.equal(await disabled.event('tool_call', { toolName: 'web_search', input: {} }), undefined);
    }
  });

  test(`${mode}: collector routing, coercion, local calendar and reverse chunk boundaries`, async t => {
    const h = await harness(t, { core });
    const { collectUsage } = await h.load('collector');
    const today = new Date(now).toLocaleDateString('en-CA');
    const old = { t: '2026-11-01T00:00:00Z', in: 999 };
    const regular = { t: '2026-12-15T10:20:30.123456789Z', in: '7', out: '2',
      cache_read: '11', cache_write: 3, ms: '80', served: 'actual', model: 'requested', provider: 'p' };
    // A JSON row longer than the reader's 256 KiB block, with non-ASCII text.
    const large = { ...regular, in: 9, agent: '中'.repeat(100000) };
    h.put('magpie/usage.jsonl', [JSON.stringify(old), 'bad-json', 'null',
      JSON.stringify({ t: 'invalid' }), JSON.stringify(regular), '', JSON.stringify(large),
      JSON.stringify({ t: regular.t, kind: 'routing', in: 1000 })].join('\r\n'));
    h.put('.pi/agent/cn-assets/keep', '');
    const result = await collectUsage({ dataJsonPath: join(h.home, 'public/data.json') }, { force: true });
    assert.equal(result.skipped, false);
    assert.equal(result.newlyCreated, true);
    const payload = h.read('public/data.json');
    assert.equal(payload.agy.available, false);
    assert.equal(payload.magpie.today.routing_requests, 1);
    assert.equal(payload.magpie.today.requests, 2);
    assert.equal(payload.magpie.today.input_tokens, 16);
    assert.equal(payload.magpie.daily_7d.length, 7);
    assert.deepEqual(payload, h.read('.pi/agent/cn-assets/pi-web-usage-data.json'));
    const input = JSON.parse(h.nativeCalls.find(x => x.name === 'dUsageAggregateMagpie').args[0]);
    assert.equal(input.today, today);
    assert.equal(input.rows.length, 3);
    assert.equal(input.rows[0].routing, true);
    assert.equal(input.rows[1].input, 9);
    assert.equal(input.rows[1].agent.length, 100000);
    assert.deepEqual(input.rows[2], { day: today, time: new Date(regular.t).toTimeString().slice(0, 8),
      routing: false, input: 7, output: 2, cacheRead: 11, cacheWrite: 3, ms: 80,
      provider: 'p', model: 'actual', agent: 'api', status: 200 });
    assert.equal(fs.existsSync(join(h.home, '.cache/pi-web-usage/collector.lock.json')), false);
  });

  test(`${mode}: collector preserves the local seven-day cutoff and skips future days`, async t => {
    const h = await harness(t, { core });
    const { collectUsage } = await h.load('collector');
    const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
    const cutoff = midnight.getTime() - 6 * 86400000;
    const times = [cutoff - 301000, cutoff - 299000, cutoff - 1000, cutoff, cutoff + 1000, now, midnight.getTime() + 86400000];
    h.put('magpie/usage.jsonl', times.map((time, index) => JSON.stringify({ t: new Date(time).toISOString(), in: index + 1 })).join('\n'));
    await collectUsage({ dataJsonPath: join(h.home, 'data.json') }, { force: true });
    const input = JSON.parse(h.nativeCalls.find(x => x.name === 'dUsageAggregateMagpie').args[0]);
    assert.deepEqual(input.rows.map(row => row.input), [6, 5, 4]);
    assert.equal(input.dayKeys.length, 7);
    assert.equal(input.rows[2].day, input.dayKeys[0]);
    assert.equal(input.rows[0].day, input.today);
  });

  test(`${mode}: collector quotas keep masking, alerts, invalid-data filtering and sort`, async t => {
    const h = await harness(t, { core });
    const { collectUsage } = await h.load('collector');
    const fresh = new Date(now - 3600000).toISOString();
    const expiry = new Date(now + 86400000).toISOString();
    h.put('magpie/quotas.json', {
      _meta: {}, invalid: null,
      'normal/user@sample.test': { readAt: fresh, name: 'user@sample.test', windows: [{ used: 1 }] },
      stale: { readAt: '2026-11-01T00:00:00Z', windows: [{ used: 99 }] },
      alert: { readAt: fresh, user: 'x@sample.test', plan: 'ab@sample.test',
        windows: [null, { used: 80, display: 'user@sample.test', amount: 123, balance: 42, limit: 100 }] },
      expiry: { readAt: fresh, windows: [{ runsOutAt: expiry, runsOut: 4 }] },
      daily: { readAt: fresh, windows: [{ runsOutAt: expiry, resetsAt: expiry, runsOut: 4 }] },
      aside: { readAt: fresh, windows: [{ used: 99, aside: true }] },
      text: { readAt: fresh, windows: [{ used: 99, unit: 'text' }] },
      invalidDate: { readAt: 'garbage', windows: [{ used: 100 }] },
    });
    await collectUsage({ dataJsonPath: join(h.home, 'data.json') }, { force: true });
    const quotas = h.read('data.json').magpie.quotas;
    assert.equal(quotas.length, 8);
    assert.deepEqual(quotas.slice(0, 2).map(q => q.key), ['alert', 'expiry']);
    const byKey = Object.fromEntries(quotas.map(q => [q.key, q]));
    assert.equal(byKey.alert.user, '***@sample.test');
    assert.equal(byKey.alert.plan, 'a***@sample.test');
    assert.equal(byKey.alert.windows[0].display, 'use***@sample.test');
    assert.equal(byKey.alert.windows[0].remain_pct, 20);
    assert.equal(byKey.alert.windows[0].balance, 42);
    assert.equal(byKey['normal/use***@sample.test'].name, 'use***@sample.test');
    for (const key of ['stale', 'daily', 'aside', 'text', 'invalidDate']) assert.equal(byKey[key].alert, false, key);
    assert.equal(byKey.text.windows[0].has_pct, false);
    assert.equal(byKey.invalidDate.age_hours, 9999);
  });

  test(`${mode}: collector fresh skip, active/stale/corrupt locks and failure release`, async t => {
    const h = await harness(t, { core });
    const { collectUsage } = await h.load('collector');
    const dataJsonPath = h.put('data.json', { marker: 'keep' });
    fs.utimesSync(dataJsonPath, now / 1000, now / 1000);
    const fresh = plain(await collectUsage({ dataJsonPath }));
    assert.equal(fresh.skipped, true);
    assert.deepEqual(h.read('data.json'), { marker: 'keep' });
    assert.equal(h.calls.length, 0);
    h.put('.cache/pi-web-usage/collector.lock.json', { pid: process.pid, ts: now });
    assert.deepEqual(plain(await collectUsage({ dataJsonPath }, { force: true })), fresh);
    for (const lock of [{ pid: process.pid, ts: now - 60001 }, { pid: -1, ts: now }, '{broken']) {
      h.put('.cache/pi-web-usage/collector.lock.json', lock);
      assert.equal((await collectUsage({ dataJsonPath }, { force: true })).skipped, false);
    }
    // Writing over a directory fails during atomic rename, then finally releases the lock.
    fs.mkdirSync(join(h.home, 'unwritable-target'));
    await assert.rejects(collectUsage({ dataJsonPath: join(h.home, 'unwritable-target') }, { force: true }));
    assert.equal(fs.existsSync(join(h.home, '.cache/pi-web-usage/collector.lock.json')), false);
    assert.equal(fs.readdirSync(h.home).some(name => name.startsWith('.tmp-pwu-')), false);
  });

  test(`${mode}: AGY cache, force, stale fallback, timeout and process matching`, async t => {
    let failure = false;
    let exactOutput = null;
    const h = await harness(t, { core, env: { AGY_BIN: '/virtual/agy' },
      fsOverrides: { existsSync: path => path === '/virtual/agy' || fs.existsSync(path) },
      exec(file, args) {
        if (file === '/virtual/agy') return failure ? { error: new Error('x'.repeat(300)) }
          : { stdout: JSON.stringify({ command: { data: { groups: [{ name: 'Gemini', buckets: [] }] } } }) };
        if (args[0] === '-x') return exactOutput === null ? { error: new Error('no exact match') } : { stdout: exactOutput };
        return { stdout: '1234\n5678\n' };
      } });
    const { collectUsage } = await h.load('collector');
    h.put('magpie/quotas.json', {});
    const dataJsonPath = join(h.home, 'data.json');
    await collectUsage({ dataJsonPath }, { force: true });
    assert.equal(h.read('data.json').magpie.pid, 1234);
    const agy = h.read('data.json').agy;
    assert.equal(agy.ok, true);
    assert.deepEqual(plain(h.calls[0].args), ['usage', '--json']);
    assert.equal(h.calls[0].options.timeout, 25000);
    fs.utimesSync(dataJsonPath, (now - 46000) / 1000, (now - 46000) / 1000);
    h.calls.length = 0;
    await collectUsage({ dataJsonPath });
    assert.equal(h.calls.some(x => x.file === '/virtual/agy'), false);
    failure = true; exactOutput = '';
    h.calls.length = 0;
    await collectUsage({ dataJsonPath }, { force: true });
    const failed = h.read('data.json');
    assert.equal(failed.agy.stale, true);
    assert.deepEqual(failed.agy.groups, agy.groups);
    assert.equal(failed.agy.error.length, 200);
    assert.equal(failed.magpie.alive, false);
    assert.deepEqual(plain(h.calls.filter(x => x.file === 'pgrep').map(x => x.args)), [['-x', 'magpie']]);
    h.put('data.json', {});
    await collectUsage({ dataJsonPath }, { force: true });
    assert.equal(h.read('data.json').agy.ok, false);
    assert.deepEqual(h.read('data.json').agy.groups, []);
  });

  test(`${mode}: skill scanning, frontmatter, listings, ranked paths and failure fallback`, async t => {
    const h = await harness(t, { core });
    const long = 'description '.repeat(30);
    h.put('agent/skills/alpha/SKILL.md', `---\nname: alpha\ndescription: >-\n  ${long}\n  second line\ndisable-model-invocation: true\n---\nbody`);
    h.put('.agents/skills/beta/SKILL.md', '---\nname: beta\ndescription: "short"\n---\nbody');
    h.put('.pi/skills/bad/SKILL.md', 'missing frontmatter');
    h.put('agent/npm/node_modules/pkg/plugins/plugin/SKILL.md', '---\nname: packaged\n---\n');
    h.put('agent/skills/broken', 'not a directory');
    const pi = await h.load('search');
    const search = params => pi.tools.get('skill_search').execute('call', params);
    const listed = await search({});
    assert.equal(listed.details.scanned, 3);
    assert.equal(listed.details.listed, true);
    assert.match(listed.content[0].text, /\* alpha/);
    assert.match(listed.content[0].text, /packaged/);
    const ranked = await search({ query: ' alpha ', limit: 999 });
    assert.equal(ranked.details.matched, 1);
    assert.match(ranked.content[0].text, /已隐藏/);
    assert.match(ranked.content[0].text, /…/);
    assert.ok(ranked.content[0].text.includes(join(h.home, 'agent/skills/alpha/SKILL.md')));
    const call = h.nativeCalls.find(x => x.name === 'skillSearchRank');
    assert.equal(call.args[1], 'alpha');
    assert.equal(call.args[2], 30);
    const noMatch = await search({ query: 'zzzz-unmatched', limit: -1 });
    assert.equal(noMatch.details.matched, 0);
    assert.ok(noMatch.content[0].text.includes(join(h.home, '.agents/skills/beta/SKILL.md')));
    // Each execution rescans; a removed skill is not retained in a stale index.
    fs.rmSync(join(h.home, 'agent/skills/alpha/SKILL.md'));
    assert.equal((await search({})).details.scanned, 2);
  });

  test(`${mode}: patch replay throttle, persisted state and one-time notification`, async t => {
    const h = await harness(t, { core, exec: () => ({ stdout: '2 处替换已处理\n1 处失效\n' }) });
    h.put('.pi/agent/.cn-patches/apply.py', '# fixture, never executed');
    const pi = await h.load('keeper');
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].file, 'python3');
    assert.equal(h.calls[0].options.timeout, 60000);
    assert.equal(h.read('.pi/agent/.cn-patches/keeper-state.json').at, now);
    const notes = [];
    const ctx = { ui: { notify: (...args) => notes.push(args) } };
    pi.event('agent_start', {}, ctx);
    pi.event('agent_start', {}, ctx);
    assert.equal(notes.length, 1);
    assert.match(notes[0][0], /2 处/);
    assert.equal(notes[0][1], 'warning');
    await h.load('keeper');
    assert.equal(h.calls.length, 1);
  });
}

test('search keeps empty-directory and native error/invalid-result fallbacks', async t => {
  for (const response of [() => { throw new Error('native failed'); }, () => 'not-json', () => '{}', () => '[]']) {
    const h = await harness(t, { core: { ...contract, skillSearchRank: response } });
    const pi = await h.load('search');
    const search = params => pi.tools.get('skill_search').execute('call', params);
    assert.equal((await search({ query: 'alpha' })).details.scanned, 0);
    h.put('agent/skills/alpha/SKILL.md', '---\nname: alpha\n---\n');
    const result = await search({ query: 'alpha' });
    assert.equal(result.details.matched, 0);
    assert.ok(result.content[0].text.includes(join(h.home, 'agent/skills/alpha/SKILL.md')));
  }
});

test('patch off/missing/corrupt state, no changes, execution and UI failures', async t => {
  for (const scenario of ['off', 'missing', 'corrupt', 'unchanged', 'exec-error', 'ui-error', 'state-write-error']) {
    const h = await harness(t, { core: native ?? contract,
      env: { PI_WEB_PATCH_OFF: scenario === 'off' ? '1' : '' },
      fsOverrides: { writeFileSync(...args) {
        if (scenario === 'state-write-error' && String(args[0]).endsWith('keeper-state.json')) throw new Error('read-only state');
        return fs.writeFileSync(...args);
      } },
      exec: () => scenario === 'exec-error' ? { error: new Error('apply failed'), stderr: 'broken script' }
        : { stdout: scenario === 'unchanged' ? '0 处替换已处理' : '1 处替换已处理' } });
    if (scenario !== 'missing') h.put('.pi/agent/.cn-patches/apply.py', '# fixture');
    if (scenario === 'corrupt') h.put('.pi/agent/.cn-patches/keeper-state.json', '{invalid');
    const pi = await h.load('keeper');
    const notes = [];
    const ctx = { ui: { notify(message) { notes.push(message); if (scenario === 'ui-error') throw new Error('no UI'); } } };
    assert.doesNotThrow(() => pi.event('agent_start', {}, ctx));
    pi.event('agent_start', {}, ctx);
    assert.equal(h.calls.length, ['off', 'missing'].includes(scenario) ? 0 : 1, scenario);
    assert.equal(notes.length, ['corrupt', 'ui-error', 'state-write-error'].includes(scenario) ? 1 : 0, scenario);
    if (scenario === 'exec-error') assert.match(fs.readFileSync(join(h.home, '.pi/agent/.cn-patches/keeper.log'), 'utf8'), /broken script/);
  }
});

test('native integration is optional and its status is explicit', { skip: native ? false : nativeUnavailable }, () => {
  const result = JSON.parse(native.dUsageAggregateMagpie(JSON.stringify({ today: '2026-12-15', dayKeys: ['2026-12-15'], rows: [
    { day: '2026-12-15', routing: true },
    { day: '2026-12-15', input: 2, output: 3, cacheRead: 5, cacheWrite: 0, ms: 12, status: 200 },
  ] })));
  assert.equal(result.today.routing_requests, 1);
  assert.equal(result.today.requests, 1);
  assert.equal(result.today.total_tokens, 10);
  assert.equal(result.recent_calls.length, 1);
});
