#!/usr/bin/env node
/**
 * Historical contracts, not source-text assertions. Run:
 *   DHUB_NATIVE_MODULE=/tmp/dhub-optimization-baseline/index.js node --test tests/history-properties.mjs
 * DHUB_PI_ROOT can point at an existing pi-web installation providing its jiti transpiler.
 * All host I/O is in memory. No real HTTP, shell execution, systemd, or user files.
 * Seeds are local to each property; a failing generated case is printed in its assertion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const PI_ROOT = process.env.DHUB_PI_ROOT ?? path.join(homedir(), '.npm-global/lib/node_modules/@agegr/pi-web');
const piRequire = createRequire(path.join(PI_ROOT, 'package.json'));
const nativeCandidates = process.env.DHUB_NATIVE_MODULE
  ? [path.resolve(process.env.DHUB_NATIVE_MODULE)]
  : [path.join(ROOT, 'native/pi-rust-core/index.js'), '@duanz/pi-rust-core'];
let native, nativePath, nativeError;
for (const candidate of nativeCandidates) {
  try {
    nativePath = path.isAbsolute(candidate) ? candidate : piRequire.resolve(candidate);
    native = require(nativePath);
    break;
  } catch (error) { nativeError = error; }
}
assert.ok(native, `Native module unavailable; set DHUB_NATIVE_MODULE to an existing index.js or .node. ${nativeError?.message}`);
const { createJiti } = piRequire('jiti');
const jiti = createJiti(import.meta.url, { fsCache: false, moduleCache: false });
const transformed = new Map();
const historical = new Map();
const HOME = '/history-properties-home';
const STATE = `${HOME}/.pi/agent/auto-name-state.json`;
const plain = value => JSON.parse(JSON.stringify(value));
const json = (fn, ...args) => JSON.parse(native[fn](...args));
const user = content => ({ type: 'message', message: { role: 'user', content } });
const text = value => ({ type: 'text', text: value });
const reply = (body = {}, status = 200) => ({ ok: status >= 200 && status < 300, status,
  json: async () => body, text: async () => typeof body === 'string' ? body : JSON.stringify(body) });
const modelReply = value => ({ content: [text(value)] });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
async function settle() { for (let n = 0; n < 40; n++) await Promise.resolve(); }
function rng(seed) { let x = seed >>> 0; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; }; }
function generated(seed, count, body) {
  const random = rng(seed);
  const integer = max => Math.floor(random() * max);
  const pick = items => items[integer(items.length)];
  for (let i = 0; i < count; i++) {
    try { body({ random, integer, pick }, i); }
    catch (error) { error.message = `seed=0x${seed.toString(16)} case=${i}: ${error.message}`; error.generatedMessage = false; throw error; }
  }
}
function oldSource(file) {
  if (!historical.has(file)) historical.set(file, execFileSync('git', ['show', `c5f4fae^:${file}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 2 ** 20 }));
  return historical.get(file);
}

/** Strict in-memory filesystem: reads outside fixtures fail, every write stays in this map. */
function memoryFs(clock) {
  const files = new Map(), directories = new Set(['/']), descriptors = new Map(), watchers = [];
  let fd = 10, serial = 1;
  const normalize = p => path.resolve(String(p));
  function mkdir(p) { let dir = normalize(p); while (!directories.has(dir)) { directories.add(dir); dir = path.dirname(dir); } }
  function put(p, data) { p = normalize(p); mkdir(path.dirname(p)); files.set(p, { data: Buffer.from(data), mtimeMs: clock.now, ino: serial++ }); }
  function missing(p) { const e = new Error(`ENOENT fixture: ${p}`); e.code = 'ENOENT'; throw e; }
  const api = {
    existsSync: p => files.has(normalize(p)) || directories.has(normalize(p)),
    mkdirSync: mkdir,
    readFileSync(p, encoding) { const f = files.get(normalize(p)) ?? missing(p); return encoding ? f.data.toString(typeof encoding === 'string' ? encoding : encoding.encoding) : Buffer.from(f.data); },
    writeFileSync(p, data) { if (typeof p === 'number') p = descriptors.get(p).path; put(p, data); },
    appendFileSync(p, data) { p = normalize(p); put(p, Buffer.concat([files.get(p)?.data ?? Buffer.alloc(0), Buffer.from(data)])); },
    statSync(p) { p = normalize(p); const f = files.get(p); if (!f && !directories.has(p)) missing(p); return { size: f?.data.length ?? 0, mtimeMs: f?.mtimeMs ?? clock.now, ino: f?.ino ?? 1, isDirectory: () => directories.has(p), isFile: () => !!f }; },
    readdirSync(p, options) {
      p = normalize(p); if (!directories.has(p)) missing(p);
      const names = new Set([...files.keys(), ...directories].filter(q => q !== p && path.dirname(q) === p).map(q => path.basename(q)));
      return [...names].map(name => options?.withFileTypes ? { name, isDirectory: () => directories.has(path.join(p, name)), isFile: () => files.has(path.join(p, name)) } : name);
    },
    openSync(p, flag) {
      p = normalize(p);
      if (flag === 'wx' && files.has(p)) { const e = new Error('EEXIST fixture'); e.code = 'EEXIST'; throw e; }
      if (flag === 'wx' || flag === 'w') put(p, ''); else if (!files.has(p)) missing(p);
      const key = fd++; descriptors.set(key, { path: p }); return key;
    },
    readSync(key, buffer, offset, length, position) { return files.get(descriptors.get(key).path).data.copy(buffer, offset, position, position + length); },
    closeSync(key) { descriptors.delete(key); },
    unlinkSync(p) { if (!files.delete(normalize(p))) missing(p); },
    renameSync(a, b) { const f = files.get(normalize(a)) ?? missing(a); mkdir(path.dirname(b)); files.set(normalize(b), f); files.delete(normalize(a)); },
    chmodSync() {}, realpathSync: normalize,
    watch(p, handler) { const w = { path: normalize(p), handler, closed: false, on() { return this; }, close() { this.closed = true; } }; watchers.push(w); return w; },
  };
  return { ...api, files, directories, descriptors, watchers, put };
}

/** Pi's existing CJS transpiler executes the actual extension with injected host modules. */
function host(options = {}) {
  const clock = { now: 1_800_000_000_000 };
  const fs = memoryFs(clock), hooks = new Map(), commands = new Map(), tools = new Map();
  const timers = [], executions = [], notices = [], messages = [], statuses = [], servers = [];
  const env = { HOME, AUTO_NAME_DEBOUNCE: '0', ...options.env };
  const proc = { env, argv: ['node', '/virtual/entry'], execPath: '/virtual/node', pid: 12345, platform: 'linux', cwd: () => '/virtual/project', stdout: { write() {} }, exit() { throw new Error('Unexpected real entrypoint'); }, kill() { throw new Error('No real processes'); } };
  const fakeTimer = (fn, ms, repeat = false) => {
    const t = { fn, ms, repeat, cleared: false, unref() { return this; } }; timers.push(t);
    if (options.autoTimers && !repeat) queueMicrotask(() => { if (!t.cleared) { clock.now += ms; t.cleared = true; fn(); } });
    return t;
  };
  let randomId = 0;
  const fakeCrypto = { randomUUID: () => `${String(++randomId).padStart(8, '0')}-0000-4000-8000-000000000000`, randomBytes: n => Buffer.from(Array.from({ length: n }, () => (++randomId) % 256)) };
  const child = {
    execSync(command, opts) { executions.push({ command, opts }); if (options.execSync) return options.execSync(command, opts); throw new Error(`Unmocked shell: ${command}`); },
    execFileSync(command, args, opts) { executions.push({ command, args, opts }); if (options.execFileSync) return options.execFileSync(command, args, opts); throw new Error(`Unmocked executable: ${command}`); },
    execFile(command, args, opts, done) { executions.push({ command, args, opts }); if (options.execFile) return options.execFile(command, args, opts, done); done(new Error('Unmocked executable')); },
    spawn() { throw new Error('No child processes in host'); },
  };
  const Type = { Object: properties => ({ type: 'object', properties }), Optional: x => x, String: x => ({ type: 'string', ...x }), Number: x => ({ type: 'number', ...x }) };
  const modules = {
    '@duanz/pi-rust-core': native, 'node:fs': fs, 'node:path': path, 'node:os': { homedir: () => HOME },
    'node:process': proc, 'node:crypto': fakeCrypto, 'node:child_process': child,
    'node:fs/promises': { readFile: async (...args) => fs.readFileSync(...args), open: async () => { throw new Error('No asynchronous fixture descriptor'); } },
    'node:util': require('node:util'), typebox: { Type }, '@sinclair/typebox': { Type },
    'node:http': { createServer(handler) { const server = { handler, on() { return this; }, listen(...args) { this.bound = args; }, close() {} }; servers.push(server); return server; } },
    ...options.modules,
  };
  const globals = { Buffer, AbortSignal, URL, URLSearchParams, console: { log() {}, warn() {}, error() {} }, process: proc,
    setTimeout: (fn, ms) => fakeTimer(fn, ms), clearTimeout: t => { if (t) t.cleared = true; },
    setInterval: (fn, ms) => fakeTimer(fn, ms, true), clearInterval: t => { if (t) t.cleared = true; },
    fetch: (...args) => options.fetch ? options.fetch(...args) : Promise.reject(new Error(`Unmocked HTTP: ${args[0]}`)),
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [clock.now])); } static now() { return clock.now; } },
  };
  const context = vm.createContext(globals);
  function evaluate(source, filename, expose = []) {
    const extended = source + (expose.length ? `\nexport const __history = { ${expose.join(', ')} };\n` : '');
    const key = filename + '\0' + extended;
    if (!transformed.has(key)) transformed.set(key, jiti.transform({ source: extended, filename, ts: filename.endsWith('.ts') }));
    const output = { exports: {} };
    const localRequire = name => {
      if (Object.hasOwn(modules, name)) return modules[name];
      if (name.startsWith('.')) { const base = path.resolve(path.dirname(filename), name); return load(path.relative(ROOT, existsSync(base) ? base : `${base}.ts`)); }
      throw new Error(`Unmocked import: ${name}`);
    };
    const fn = vm.runInContext(`(function(require,module,exports,__dirname,__filename){${transformed.get(key)}\n})`, context, { filename });
    fn(localRequire, output, output.exports, path.dirname(filename), filename);
    return output.exports;
  }
  function load(file, expose = []) { return evaluate(readFileSync(path.join(ROOT, file), 'utf8'), path.join(ROOT, file), expose); }
  const pi = {
    on(name, handler) { const list = hooks.get(name) ?? []; list.push(handler); hooks.set(name, list); },
    registerCommand(name, definition) { commands.set(name, definition); }, registerTool(definition) { tools.set(definition.name, definition); },
    setSessionName(name) { if (h.active) h.active.name = name; }, sendMessage(message) { messages.push(plain(message)); },
  };
  const ui = { notify: (...args) => notices.push(args), setStatus: (...args) => statuses.push(args) };
  const h = { fs, hooks, commands, tools, timers, executions, notices, messages, statuses, servers, clock, env, globals, pi, ui, load, evaluate,
    install(file) { const extension = load(file); extension.default(pi); return extension; },
    async fire(name, event = {}, ctx = {}) { h.active = ctx; const out = []; for (const handler of hooks.get(name) ?? []) out.push(await handler(event, ctx)); return out; },
    session(id = 'session-a', entries = [], name = '') {
      const ctx = { id, entries, name, ui, cwd: '/virtual/project', sessionFile: `/virtual/${id}.jsonl` };
      ctx.sessionManager = { getSessionId: () => id, getEntries: () => ctx.entries, getSessionName: () => ctx.name, getSessionFile: () => ctx.sessionFile, getLeafId: () => ctx.entries.at(-1)?.id };
      return ctx;
    },
    tick(ms) { clock.now += ms; for (const t of [...timers]) if (!t.cleared && t.ms <= ms) { if (!t.repeat) t.cleared = true; t.fn(); } },
  };
  return h;
}
function oracle(file, names, env) { const h = host({ env }); return h.evaluate(oldSource(file), path.join(ROOT, file), names).__history; }
const legacyAuto = oracle('extensions/auto-name/index.ts', ['countUserMessages', 'similarity']);
const legacyLive = oracle('extensions/d-live/index.ts', ['humanFromSeg', 'splitLong', 'isNoise', 'bashIntent']);
function state(h) { try { return JSON.parse(h.fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function saveState(h, s) { h.fs.put(STATE, JSON.stringify(s)); }

// auto-name: 9c69ce9, 37b2b0b; the JS oracle is the committed pre-Rust implementation.
test('auto-name/count-user-text-only', () => generated(0x9c69ce9, 180, ({ integer, pick }) => {
  const noise = [null, {}, { type: 'custom_message', content: '用户说明' }, { type: 'session_info', name: '会话名' }, { type: 'message', message: { role: 'assistant', content: '回复' } }, { type: 'message', message: { role: 'toolResult', content: '工具返回' } }, user(''), user(' \t\n'), user([{ type: 'image', data: 'x' }]), user([null, text(null)])];
  const entries = Array.from({ length: integer(70) }, () => pick([...noise, user('请修复标题'), user([text(''), text(' 修复 '), { type: 'image' }]), user([text(42)]), user([text(false)])]));
  assert.equal(native.autoNameCountUsers(JSON.stringify(entries)), legacyAuto.countUserMessages(entries), JSON.stringify(entries));
}));
test('auto-name/count-JS-whitespace-boundaries', () => {
  for (const content of ['\uFEFF', '\u0085', '\uFEFF \n', '\u2028\u2029']) {
    assert.equal(native.autoNameCountUsers(JSON.stringify([user(content)])), legacyAuto.countUserMessages([user(content)]), JSON.stringify(content));
  }
});
test('auto-name/similarity-dice-multiset', () => generated(0x51a11a, 240, ({ integer, pick }) => {
  const alphabet = ['a', 'b', 'A', '中', '文', 'a', ' ', '，', '🧩', '_', '-'];
  const word = () => Array.from({ length: integer(30) }, () => pick(alphabet)).join('');
  const a = word(), b = word();
  const score = native.autoNameSimilarity(a, b);
  assert.ok(score >= 0 && score <= 1, JSON.stringify({ a, b, score }));
  assert.equal(score, native.autoNameSimilarity(b, a));
  assert.ok(Math.abs(score - legacyAuto.similarity(a, b)) < 1e-12, JSON.stringify({ a, b, score }));
}));
test('auto-name/similarity-preserves-non-punctuation-Unicode', () => {
  for (const mark of ['\u200C', '\u200D', '\u00AD', '\u0E31', '\u05C7', '\u093F', '\u0000']) {
    const a = `a${mark}b`, b = 'ab';
    assert.equal(native.autoNameSimilarity(a, b), legacyAuto.similarity(a, b), JSON.stringify({ a, b }));
  }
});
test('auto-name/quick-title-first-eligible', () => generated(0x37b2b0b, 60, ({ integer }) => {
  const max = 6 + integer(35);
  const legacy = oracle('extensions/auto-name/index.ts', ['quickName'], { AUTO_NAME_QUICK_MAX: String(max) });
  const entries = [user('/goal'), user('```js\nconst ignored = 1\n```'), user('[Image: irrelevant.png]'), user([{ type: 'image' }, text('  修复  标题命名流程  ' + '继续核对'.repeat(integer(12)))])];
  assert.equal(native.autoNameQuickName(JSON.stringify(entries), max), legacy.quickName(entries));
}));
test('auto-name/settled-recovers-first-title', async () => {
  const h = host(); h.install('extensions/auto-name/index.ts'); const ctx = h.session();
  await h.fire('agent_start', {}, ctx); assert.equal(ctx.name, '');
  ctx.entries = [user('只聊一轮也要有标题')]; await h.fire('agent_settled', {}, ctx);
  assert.equal(ctx.name, '只聊一轮也要有标题'); assert.equal(state(h)[ctx.id].count, 0); assert.equal(h.executions.length, 0);
});
test('auto-name/manual-rename-pins-persistently', async () => {
  let calls = 0; const h = host({ fetch: async () => { calls++; return reply(); } });
  h.install('extensions/auto-name/index.ts'); const ctx = h.session('pin', [user('最初主题')]);
  await h.fire('agent_start', {}, ctx); ctx.name = '手动起的名字';
  for (let i = 0; i < 12; i++) { ctx.entries.push(user(`补充${i}`)); await h.fire('agent_settled', {}, ctx); }
  assert.equal(calls, 0); assert.equal(ctx.name, '手动起的名字'); assert.equal(state(h).pin.pinned, true);
});
test('auto-name/default-step-three-and-failed-request-keeps-baseline', async () => {
  const calls = []; let status = 503;
  const h = host({ fetch: async (url, opts = {}) => { calls.push([url, opts.method]); return opts.method === 'POST' ? reply(status === 200 ? { title: '新主题' } : {}, status) : reply(); } });
  h.install('extensions/auto-name/index.ts'); const ctx = h.session('step', [user('一')], '已有标题');
  await h.fire('agent_settled', {}, ctx); ctx.entries.push(user('二')); await h.fire('agent_settled', {}, ctx); assert.equal(calls.length, 0);
  ctx.entries.push(user('三')); await h.fire('agent_settled', {}, ctx); assert.equal(state(h).step.count, 0);
  status = 200; await h.fire('agent_settled', {}, ctx); assert.equal(state(h).step.count, 3);
  assert.equal(calls.filter(([, method]) => method === 'POST').length, 2);
});
test('auto-name/similar-title-anchors-and-advances-count', async () => {
  const h = host({ fetch: async (_url, opts = {}) => opts.method === 'POST' ? reply({ title: '修复，标题！' }) : reply() });
  saveState(h, { anchor: { count: 0, at: 0, name: '修复标题' } }); h.install('extensions/auto-name/index.ts');
  const ctx = h.session('anchor', [user('一'), user('二'), user('三')], '修复标题');
  await h.fire('agent_settled', {}, ctx); assert.equal(state(h).anchor.name, '修复标题'); assert.equal(state(h).anchor.count, 3);
});
test('auto-name/single-flight-per-session-allows-other-session', async () => {
  const pending = new Map(), posts = [];
  const h = host({ fetch: async (url, opts = {}) => { if (opts.method !== 'POST') return reply(); const id = url.split('/').at(-2); posts.push(id); const d = deferred(); pending.set(id, d); return d.promise; } });
  h.install('extensions/auto-name/index.ts');
  const a = h.session('a', [user('1'), user('2'), user('3')], '甲'), b = h.session('b', [user('1'), user('2'), user('3')], '乙');
  const first = h.fire('agent_settled', {}, a); await settle();
  await h.fire('agent_settled', {}, a); const second = h.fire('agent_settled', {}, b); await settle();
  assert.deepEqual(posts, ['a', 'b']);
  pending.get('a').resolve(reply({ title: '甲主题' })); pending.get('b').resolve(reply({ title: '乙主题' }));
  await Promise.all([first, second]);
});
test('auto-name/concurrent-session-state-survives-both-completions', async () => {
  const pending = new Map();
  const h = host({ fetch: async (url, opts = {}) => { if (opts.method !== 'POST') return reply(); const d = deferred(); pending.set(url.split('/').at(-2), d); return d.promise; } });
  h.install('extensions/auto-name/index.ts');
  const entries = [user('1'), user('2'), user('3')];
  const a = h.fire('agent_settled', {}, h.session('a', entries, '甲')); const b = h.fire('agent_settled', {}, h.session('b', entries, '乙'));
  await settle(); pending.get('b').resolve(reply({ title: '乙主题' })); await b;
  pending.get('a').resolve(reply({ title: '甲主题' })); await a;
  assert.deepEqual(Object.keys(state(h)).sort(), ['a', 'b']);
});

// d-live pure text properties and real registered Pi hooks.
const meaningful = s => s.replace(/[\s，,、；;：:。！？!?]/gu, '');
test('d-live/split-conserves-content-and-order', () => generated(0x19f93af, 220, ({ integer, pick }) => {
  const input = Array.from({ length: 1 + integer(150) }, () => pick(['甲', '乙', '🧩', '✅', '，', '；', ' ', '。'])).join('');
  const max = 8 + integer(32); const pieces = native.dLiveSplitLong(input, max);
  assert.equal(meaningful(pieces.join('')), meaningful(input), JSON.stringify({ input, max, pieces }));
  assert.ok(pieces.every(piece => /[。！？!?]$/.test(piece)));
  assert.ok(pieces.every(piece => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(piece)));
}));
test('d-live/split-BMP-historical-boundaries', () => generated(0x51017, 100, ({ integer }) => {
  const input = '核对页面配色，'.repeat(2 + integer(12)); const max = 10 + integer(20);
  assert.deepEqual(native.dLiveSplitLong(input, max), plain(legacyLive.splitLong(input, max)), JSON.stringify({ input, max }));
}));
test('d-live/split-one-unit-astral-makes-progress', () => {
  // A native synchronous infinite loop cannot be interrupted by node:test's timeout.
  // This isolated child only loads the selected binary and calls the text function.
  const probe = spawnSync('/bin/sh', ['-c', 'ulimit -c 0\nexec "$@"', 'history-properties', process.execPath, '-e', 'const n=require(process.argv[1]); process.stdout.write(JSON.stringify(n.dLiveSplitLong("🧩甲",1)));', nativePath], { timeout: 1500, maxBuffer: 4096, encoding: 'utf8' });
  assert.equal(probe.error?.code, undefined, `splitLong must terminate: ${probe.error?.code}`);
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(meaningful(JSON.parse(probe.stdout).join('')), '🧩甲');
});
test('d-live/human-fallback-retains-tail', () => generated(0xd6dca66, 60, ({ integer }) => {
  const input = '页面配色需要逐个核对，' + '确认所有区块与示例一致'.repeat(3 + integer(5));
  assert.equal(native.dLiveHumanFromSeg(JSON.stringify(input)), legacyLive.humanFromSeg(input), input);
}));
test('d-live/human-fallback-last-sentence-and-pronouns', () => {
  for (const input of ['第一句。正在核对页面配色', '第一句。正在核对页面配色；还有最后一项', '我准备核对页面配色', '只有abc', '', 'API ctx 123']) {
    assert.equal(native.dLiveHumanFromSeg(JSON.stringify(input)), legacyLive.humanFromSeg(input), input);
  }
  for (const prefix of ['我们', '我', '您', '你', '他', '她']) assert.equal(native.dLiveHumanFromSeg(JSON.stringify(`${prefix}正在核对页面配色`)), '正在核对页面配色。');
});
test('d-live/noise-never-becomes-fallback', () => {
  for (const marker of ['CONTEXT BREAKDOWN', 'COMPRESSED BLOCKS', 'openviking-context', 'OpenViking context', '[ACP]', 'Compressed m123', '<acp tokens', 'viking://memory', 'User said (m012']) {
    const input = `${marker} 需要核对页面配色`; assert.equal(native.dLiveIsNoise(input), true); assert.equal(native.dLiveHumanFromSeg(JSON.stringify(input)), '');
  }
  for (const input of ['正常的页面配色检查', 'compression helps', '用户说需要修复']) assert.equal(native.dLiveIsNoise(input), false);
});
test('d-live/tool-description-does-not-leak-script-or-redirection', () => generated(0xc05a82b, 70, ({ integer }) => {
  const script = `private_script_${integer(9999)}.mjs`;
  assert.equal(native.dLiveDescribeTool('bash', JSON.stringify({ command: `node /private/${script}` })), '跑脚本核对一下……');
  const out = native.dLiveDescribeTool('bash', JSON.stringify({ command: `head /private/记录.md >/dev/null` }));
  assert.ok(!out.includes('null')); assert.ok(!out.includes('/private/'));
  assert.equal(native.dLiveDescribeTool('read', JSON.stringify({ path: `/private/${script}` })), '看一眼');
}));
function liveHost(options = {}) {
  const h = host(options); h.install('extensions/d-live/index.ts');
  h.connect = sid => {
    const events = [], req = { method: 'GET', url: `/live?sid=${sid}`, on() {} };
    const res = { events, setHeader() {}, writeHead() {}, end() {}, write(line) { if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6))); } };
    h.servers[0].handler(req, res); return res;
  };
  h.think = (ctx, delta) => h.fire('message_update', { assistantMessageEvent: { type: 'thinking_delta', delta } }, ctx);
  h.endThinking = ctx => h.fire('message_update', { assistantMessageEvent: { type: 'thinking_end' } }, ctx);
  h.awaitRewrite = async () => { await settle(); for (const s of h.globals.__dliveShared.sessions.values()) await s.chain; await settle(); };
  return h;
}
test('d-live/extension-parses-and-registers-hooks', () => {
  const h = liveHost(); for (const hook of ['message_update', 'tool_execution_start', 'tool_execution_end', 'agent_start', 'agent_end']) assert.ok(h.hooks.has(hook));
  assert.ok(h.commands.has('d-live')); assert.ok(h.commands.has('live'));
});
test('d-live/single-page-stale-id-and-multi-page-isolation', async () => {
  const h = liveHost(), a = h.connect('old-url'); const ctx = h.session('actual');
  await h.fire('agent_start', {}, ctx); assert.ok(a.events.some(e => e.kind === 'start' && e.sid === 'actual'));
  const b = h.connect('second'); a.events.length = 0; b.events.length = 0;
  await h.fire('agent_start', {}, h.session('second'));
  assert.equal(a.events.length, 0); assert.ok(b.events.some(e => e.kind === 'start' && e.sid === 'second'));
});
test('d-live/file-session-id-wins-over-stale-api-id', async () => {
  const h = liveHost(); const id = '12345678-1234-4234-8234-123456789abc'; const target = h.connect(id); h.connect('other');
  const ctx = h.session('wrong-api'); ctx.sessionFile = `/virtual/date_${id}.jsonl`;
  await h.fire('agent_start', {}, ctx); assert.equal(target.events.at(-1).sid, id);
});
test('d-live/rewrite-filters-English-prefix-and-merges-emoji-fragment', async () => {
  const h = liveHost(), connection = h.connect('s'), ctx = h.session('s');
  ctx.model = { provider: 'mock', id: 'physical' }; ctx.modelRegistry = { complete: async () => modelReply('thinking ' + '中'.repeat(22) + '✅') };
  await h.think(ctx, '需要核对页面配色与示例保持一致'); await h.endThinking(ctx); await h.awaitRewrite();
  const lines = connection.events.find(e => e.kind === 'lines')?.lines;
  assert.ok(lines?.length); assert.ok(lines.every(line => !/[A-Za-z]/.test(line))); assert.ok(lines.every(line => line.length >= 6));
  assert.equal(meaningful(lines.join('')), '中'.repeat(22) + '✅');
});
test('d-live/latest-user-task-and-round-history-isolation', async () => {
  const requests = [], h = liveHost(), ctx = h.session('s', [user('过期主题'), user('核对页面配色'), user('【系统恢复】继续')]);
  ctx.cwd = '/private/unrelated-repository'; ctx.model = { provider: 'mock', id: 'physical' };
  ctx.modelRegistry = { complete: async (_m, request) => { requests.push(plain(request)); return modelReply('页面配色已经逐项核对完成。'); } };
  await h.think(ctx, '需要逐项核对页面配色与示例'); await h.endThinking(ctx); await h.awaitRewrite();
  assert.ok(requests[0].messages[0].content[0].text.includes('核对页面配色')); assert.ok(!requests[0].messages[0].content[0].text.includes('unrelated-repository'));
  await h.fire('agent_start', {}, ctx); await h.think(ctx, '继续核对页面的另一处配色'); await h.endThinking(ctx); await h.awaitRewrite();
  assert.ok(!requests.at(-1).messages[0].content[0].text.includes('前面已经说过'));
});
test('d-live/stale-context-chain-recovers-and-drains-pending', async () => {
  const h = liveHost(), ctx = h.session('s');
  Object.defineProperty(ctx, 'model', { configurable: true, get() { throw new Error('ctx stale'); } });
  await h.think(ctx, '需要逐项核对页面配色与示例'); await h.endThinking(ctx); await h.awaitRewrite();
  assert.equal(h.globals.__dliveShared.sessions.get('s').pending, 0);
  Object.defineProperty(ctx, 'model', { value: { provider: 'mock', id: 'physical' } }); ctx.modelRegistry = { complete: async () => modelReply('页面配色已经逐项核对完成。') };
  const c = h.connect('s'); await h.think(ctx, '现在继续核对页面配色'); await h.endThinking(ctx); await h.awaitRewrite();
  assert.ok(c.events.some(e => e.kind === 'lines'));
});
test('d-live/empty-fallback-and-bad-model-intent-stay-invisible', async () => {
  for (const intent of ['我准备查看页面配色。', '请问您需要核对什么？', '想让我用一句话说明这条命令的目的', '']) {
    const h = liveHost(), c = h.connect('s'), ctx = h.session('s'); ctx.model = { id: 'mock' }; ctx.modelRegistry = { complete: async () => modelReply(intent) };
    await h.fire('tool_execution_start', { toolName: 'read', toolCallId: 't', args: { path: '/virtual/file' } }, ctx); await settle();
    assert.ok(!c.events.some(e => e.kind === 'tool' || e.kind === 'tool-intent'), intent);
  }
});
test('d-live/late-intent-keeps-tool-id-after-completion', async () => {
  const delayed = deferred(), h = liveHost(), c = h.connect('s'), ctx = h.session('s'); ctx.model = { id: 'mock' }; ctx.modelRegistry = { complete: () => delayed.promise };
  await h.fire('tool_execution_start', { toolName: 'read', toolCallId: 'late', args: { path: '/virtual/file' } }, ctx);
  await h.fire('tool_execution_end', { toolCallId: 'late', isError: false, durationMs: 12 }, ctx);
  delayed.resolve(modelReply('正在核对页面配色。')); await settle();
  const end = c.events.findIndex(e => e.kind === 'tool-end'), intent = c.events.findIndex(e => e.kind === 'tool-intent');
  assert.ok(end >= 0 && intent > end); assert.equal(c.events[intent].tid, c.events[end].tid); assert.equal(c.events[end].ok, true);
});
test('d-live/shared-listener-heartbeat-and-owner-takeover', async () => {
  const h = liveHost(); h.install('extensions/d-live/index.ts');
  assert.equal(h.servers.filter(s => s.bound).length, 1); assert.equal(h.timers.filter(t => t.repeat).length, 1);
  const ctx = h.session('s'), c = h.connect('s');
  h.globals.__dliveShared.owner = new Map([['s', { inst: 'dead', at: h.clock.now }]]);
  await h.fire('tool_execution_end', { toolCallId: 'first' }, ctx); assert.ok(!c.events.some(e => e.tid === 'first'));
  h.clock.now += 8001; await h.fire('tool_execution_end', { toolCallId: 'second' }, ctx);
  assert.equal(c.events.filter(e => e.tid === 'second').length, 1);
});
test('d-live/watch-event-debounces-and-rotates-day', async () => {
  const h = liveHost(), c = h.connect('s'), routeDir = '/home/duanz/.config/magpie/routing';
  const file = () => { const d = new Date(h.clock.now); return `${routeDir}/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.jsonl`; };
  h.fs.put(file(), JSON.stringify({ session: 's', rule: { pick: 'high' }, effort: 'high' }) + '\n'); h.tick(120);
  assert.equal(c.events.filter(e => e.kind === 'effort').length, 1);
  const watcher = h.fs.watchers[0]; watcher.handler('change'); watcher.handler('change'); h.tick(120);
  assert.equal(c.events.filter(e => e.kind === 'effort').length, 1);
  h.clock.now += 86_400_000; h.fs.put(file(), JSON.stringify({ session: 's', rule: { pick: 'low' } }) + '\n'); watcher.handler('change'); h.tick(120);
  assert.equal(c.events.filter(e => e.kind === 'effort').at(-1).pick, 'low');
});

// skill-trigger / command guard: execute native decisions and actual tool_call hooks.
test('skill-trigger/gate-truth-table-and-exemptions', () => generated(0x6a7e, 180, ({ pick }) => {
  const tool = pick(['web_search', 'fetch_content', 'bash', 'read']), off = pick([false, true]), read = pick([false, true]);
  const raw = pick(['https://example.test', 'HTTP://example.test', 'file:///image.png', '/local/video.mp4', 'search words', '# D-ReAcH : Allow https://example.test']);
  const expected = !off && !read && ['web_search', 'fetch_content'].includes(tool) && (tool !== 'fetch_content' || /https?:\/\//i.test(raw)) && !/#\s*d-reach\s*:\s*allow/i.test(raw);
  assert.equal(native.skillTriggerShouldBlock(tool, raw, off, read), expected, JSON.stringify({ tool, raw, off, read }));
}));
test('skill-trigger/input-json-semantic-roundtrips', () => {
  for (const input of [null, '中英文🧩', { query: '搜索', extra: '#d-reach:allow' }, ['https://example.test', '路径']]) {
    const output = native.skillTriggerInputStrings(JSON.stringify(input));
    if (input == null || typeof input === 'string') assert.equal(output, input ?? '');
    else {
      // Field ordering is immaterial to the host's includes/regex checks; retain values and gate decisions.
      assert.deepEqual(JSON.parse(output), input);
      for (const tool of ['web_search', 'fetch_content']) assert.equal(native.skillTriggerShouldBlock(tool, output, false, false), native.skillTriggerShouldBlock(tool, JSON.stringify(input), false, false));
    }
  }
});
test('skill-trigger/session-reset-and-five-reminder-budget', async () => {
  const h = host(); h.install('extensions/skill-trigger/index.ts'); const e = { toolName: 'web_search', input: { query: '搜索' } };
  assert.equal((await h.fire('tool_call', e))[0].block, true);
  await h.fire('tool_execution_start', { input: { path: '/home/duanz/.agents/skills/d-reach/SKILL.md' } }); assert.equal((await h.fire('tool_call', e))[0], undefined);
  await h.fire('session_start'); assert.equal((await h.fire('tool_call', e))[0].block, true);
  for (let i = 0; i < 7; i++) { const out = (await h.fire('before_agent_start', { prompt: '请全网搜索' }))[0]; assert.equal(!!out, i < 5); if (out) assert.equal(out.message.display, false); }
  await h.fire('session_start'); assert.ok((await h.fire('before_agent_start', { prompt: '请搜索' }))[0]);
});
test('pi-cmd-guard/blocks-documented-dangerous-command-families', () => generated(0xc0a4d, 100, ({ integer, pick }) => {
  const unit = `service-${integer(1000)}`;
  const command = pick([`sudo systemctl cat ${unit}`, `systemctl show ${unit} -p Environment`, `systemctl show ${unit} --property=Environment`, 'systemctl --user restart pi-web.service', 'systemctl stop pi-web', 'printenv API_TOKEN', 'cat /virtual/.env.production', `cat /virtual/${unit}.pem`, 'cat /proc/123/environ', 'grep -z /proc', 'env', 'printenv']);
  const result = json('piCmdGuardCheck', command); assert.ok(result.name && result.why && result.alt, command);
}));
test('pi-cmd-guard/quoted-documentation-and-safe-commands-allowed', () => {
  for (const command of ['echo "systemctl cat pi-web"', "printf '%s' 'cat /virtual/.env'", 'systemctl show pi-web -p EnvironmentFiles,ExecStart', 'systemctl status pi-web', 'printenv | cut -d= -f1', 'env | wc -l', 'head README.md', 'd-restart']) {
    assert.equal(native.piCmdGuardCheck(command), '', command);
  }
});
test('pi-cmd-guard/hook-only-bash-and-off-switch', async () => {
  const h = host(); h.install('extensions/pi-cmd-guard/index.ts');
  assert.equal((await h.fire('tool_call', { toolName: 'bash', input: { command: 'systemctl cat unit' } }))[0].block, true);
  assert.equal((await h.fire('tool_call', { toolName: 'read', input: { command: 'systemctl cat unit' } }))[0], undefined);
  h.env.PI_CMD_GUARD = 'off'; assert.equal((await h.fire('tool_call', { toolName: 'bash', input: { command: 'env' } }))[0], undefined);
});

// d-split: pure chain/cut contracts and actual file-writing tool against memory FS.
test('d-split/chain-follows-leaf-not-file-order', () => generated(0xc4a17, 150, ({ integer }) => {
  const length = 2 + integer(50), nodes = Array.from({ length }, (_, i) => ({ id: `n${i}`, parentId: i ? `n${i - 1}` : null }));
  nodes.splice(integer(length), 0, { id: 'other-branch', parentId: 'n0' }); nodes.reverse();
  const indexes = json('dSplitChainIndices', JSON.stringify(nodes), `n${length - 1}`);
  assert.deepEqual(indexes.map(i => nodes[i].id), Array.from({ length }, (_, i) => `n${i}`));
}));
test('d-split/chain-cycle-missing-parent-and-duplicate-id', () => {
  const cases = [
    [[{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }], 'a', [1, 0]],
    [[{ id: 'a', parentId: 'missing' }], 'a', [0]],
    [[{ id: 'a' }, { id: 'a', parentId: 'b' }, { id: 'b' }], 'a', [2, 1]],
    [[{ id: 'a' }], 'missing', []],
  ];
  for (const [nodes, leaf, expected] of cases) assert.deepEqual(json('dSplitChainIndices', JSON.stringify(nodes), leaf), expected);
});
test('d-split/cut-ordinal-counts-users-and-id-cuts-exactly', () => generated(0xc07, 120, ({ integer }) => {
  const count = 1 + integer(40), nodes = Array.from({ length: count }, (_, i) => ({ id: `id-${i}`, user: i % 3 === 0 }));
  const users = nodes.flatMap((n, i) => n.user ? [i] : []);
  for (let ordinal = 1; ordinal <= users.length; ordinal++) assert.deepEqual(json('dSplitResolveCut', JSON.stringify(nodes), ` 00${ordinal} `), { index: users[ordinal - 1], userCount: users.length });
  assert.equal(json('dSplitResolveCut', JSON.stringify(nodes), '0').index, null);
  assert.equal(json('dSplitResolveCut', JSON.stringify(nodes), '9'.repeat(100)).index, null);
  const index = integer(count); assert.equal(json('dSplitResolveCut', JSON.stringify(nodes), nodes[index].id).index, index);
}));
function splitFixture() {
  const wakes = [], h = host({ fetch: async (url, opts = {}) => { if (opts.method === 'POST') wakes.push([url, JSON.parse(opts.body)]); return reply(); } });
  h.install('extensions/d-split/index.ts');
  const entries = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, parentId: i ? `n${i - 1}` : null, ...user(`正文${i}`) }));
  entries[9] = { id: 'n9', parentId: 'n8', type: 'compaction', summary: '保留摘要', firstKeptEntryId: 'n0' };
  const ctx = h.session('source', entries); ctx.sessionFile = `${HOME}/.pi/agent/sessions/--virtual-project--/source.jsonl`;
  const original = [JSON.stringify({ type: 'session', cwd: ctx.cwd, id: ctx.id }), ...entries.map(e => JSON.stringify(e))].join('\n') + '\n'; h.fs.put(ctx.sessionFile, original);
  const run = params => h.tools.get('d_split').execute('test', params, undefined, undefined, ctx);
  return { h, entries, ctx, original, wakes, run };
}
test('d-split/partition-preserves-original-and-repairs-B-compaction', async () => {
  for (const cut of [1, 4, 7, 9]) {
    const { h, entries, ctx, original, run } = splitFixture(); const out = await run({ cutAt: `n${cut}`, wake: 'none', nameA: '前段', nameB: '后段' });
    assert.equal(h.fs.readFileSync(ctx.sessionFile, 'utf8'), original);
    const read = file => h.fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const a = read(out.details.a.file), b = read(out.details.b.file);
    assert.deepEqual([...a, ...b].filter(e => /^n\d+$/.test(e.id ?? '')).map(e => e.id), entries.map(e => e.id));
    for (const rows of [a, b]) {
      assert.equal(rows[1].type, 'custom_message'); assert.equal(rows[1].display, true); assert.ok(rows[1].content.includes('新的会话在这里'));
      const ids = new Set(rows.slice(1).map(e => e.id)); for (const row of rows.slice(2)) { assert.ok(ids.has(row.parentId), row.id); if (row.type === 'compaction') assert.ok(ids.has(row.firstKeptEntryId)); }
    }
  }
});
test('d-split/default-both-wake-move-cwd-and-original-title', async () => {
  const { h, ctx, original, wakes, run } = splitFixture();
  const out = await run({ cutAt: 'n4', moveTo: '/virtual/新主题', nameOriginal: '原主题' });
  assert.equal(wakes.length, 2); assert.equal(new Set(wakes.map(([url]) => url)).size, 2);
  const bHeader = JSON.parse(h.fs.readFileSync(out.details.b.file, 'utf8').split('\n')[0]); assert.equal(bHeader.cwd, '/virtual/新主题');
  assert.ok(out.details.b.file.includes('--virtual-新主题--'));
  const appended = h.fs.readFileSync(ctx.sessionFile, 'utf8'); assert.ok(appended.startsWith(original)); assert.equal(JSON.parse(appended.trim().split('\n').at(-1)).name, '原主题');
});
test('d-split/timeline-lists-workspaces-without-writing-session', async () => {
  const { h, ctx, original, run } = splitFixture(); h.fs.put(`${HOME}/.pi/agent/sessions/--virtual-新主题--/a.jsonl`, '{}\n');
  const out = await run({}); assert.equal(out.details.mode, 'timeline'); assert.equal(h.fs.readFileSync(ctx.sessionFile, 'utf8'), original);
  await h.commands.get('d-split').handler('', ctx); assert.ok(h.notices.at(-1)[0].includes('/virtual/新主题'));
});
test('d-split/invalid-cut-or-relative-move-rejects-before-session-write', async () => {
  for (const params of [{ cutAt: 'n11' }, { cutAt: 'missing' }, { cutAt: '0' }, { cutAt: 'n4', moveTo: 'relative' }]) {
    const { h, ctx, original, run } = splitFixture(); await assert.rejects(run(params)); assert.equal(h.fs.readFileSync(ctx.sessionFile, 'utf8'), original);
    assert.equal([...h.fs.files.keys()].filter(p => p.endsWith('.jsonl')).length, 1);
  }
});

// d-usage: independent additive invariants over schema-normalized rows.
test('d-usage/additive-totals-exclude-routing-and-preserve-daily-groups', () => generated(0xd52c7e4, 140, ({ integer, pick }) => {
  const today = '2026-12-15', days = ['2026-12-13', '2026-12-14', today];
  const rows = Array.from({ length: integer(90) }, () => ({ day: pick(days), provider: pick(['p1', 'p2', 'p3']), model: pick(['m1', 'm2']), input: integer(10000), output: integer(1000), cacheRead: integer(10000), cacheWrite: integer(1000), ms: integer(500), routing: integer(5) === 0 }));
  const result = json('dUsageAggregateMagpie', JSON.stringify({ today, dayKeys: days, rows }));
  const actual = rows.filter(r => !r.routing && r.day === today), sum = (list, key) => list.reduce((n, row) => n + row[key], 0);
  const total = list => ['input', 'output', 'cacheRead', 'cacheWrite'].reduce((n, key) => n + sum(list, key), 0);
  assert.equal(result.today.requests, actual.length); assert.equal(result.today.routing_requests, rows.filter(r => r.routing && r.day === today).length);
  assert.equal(result.today.total_tokens, total(actual)); assert.equal(result.today.cache_write_tokens, sum(actual, 'cacheWrite'));
  assert.equal(result.by_provider_today.reduce((n, p) => n + p.total, 0), total(actual)); assert.equal(result.by_model_today.reduce((n, p) => n + p.total, 0), total(actual));
  const denominator = sum(actual, 'input') + sum(actual, 'cacheRead') + sum(actual, 'cacheWrite');
  assert.equal(result.today.cache_hit_rate, denominator ? Math.round(sum(actual, 'cacheRead') / denominator * 1000) / 10 : 0);
  for (const day of result.daily_7d) { const selected = rows.filter(r => !r.routing && r.day === day.date); assert.equal(day.total, total(selected)); assert.equal(day.requests, selected.length); }
  assert.equal(result.recent_calls.length, Math.min(8, rows.filter(r => !r.routing).length));
}));
test('d-usage/partition-and-permutation-invariant-today', () => generated(0xadd171, 80, ({ integer }) => {
  const today = '2026-12-15', rows = Array.from({ length: 2 + integer(30) }, (_, i) => ({ day: today, provider: 'p', model: 'm', input: i * 3, output: i, cacheRead: i * 2, cacheWrite: i, ms: 10 }));
  const aggregate = list => json('dUsageAggregateMagpie', JSON.stringify({ today, dayKeys: [today], rows: list })).today;
  assert.deepEqual(aggregate(rows), aggregate([...rows].reverse())); const middle = integer(rows.length), a = aggregate(rows.slice(0, middle)), b = aggregate(rows.slice(middle));
  for (const key of ['requests', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'total_tokens']) assert.equal(aggregate(rows)[key], a[key] + b[key]);
}));
test('d-usage/AGY-clamps-fractions-and-stable-window-order', () => generated(0xa6a, 100, ({ integer }) => {
  const fractions = [-2, 0, 0.12345, 0.5, 1, 4];
  const groups = [{ name: 'Gemini', buckets: fractions.map((remaining_fraction, i) => ({ name: `bucket${i}`, window: i % 2 ? '5h' : 'weekly', remaining_fraction })) }];
  const result = json('dUsageParseAgy', JSON.stringify({ command: { data: { groups } }, nowSec: integer(10000) }));
  const buckets = result.groups[0].buckets; assert.equal(buckets.length, fractions.length);
  assert.ok(buckets.every(b => b.remaining_fraction >= 0 && b.remaining_fraction <= 1 && b.remaining_pct >= 0 && b.remaining_pct <= 100));
  assert.deepEqual(buckets.map(b => b.window), ['5h', '5h', '5h', 'weekly', 'weekly', 'weekly']); assert.equal(result.summary.min_pct, 0);
}));
test('d-usage/AGY-nullish-aliases-match-historical-semantics', () => {
  const old = oracle('extensions/d-usage/src/collector.ts', ['parseAgyPayload']);
  const raw = { command: { data: { groups: [{ name: 'Gemini', buckets: [{ name: 'weekly', remaining_fraction: null, remainingFraction: 0.5, reset_time: null, resetTime: '1970-01-01T00:00:00Z' }] }] } } };
  const expected = plain(old.parseAgyPayload(raw, 123));
  assert.deepEqual(json('dUsageParseAgy', JSON.stringify({ ...raw, nowSec: 123, description: expected.description })), expected);
});
test('d-usage/watchers-shared-and-closed-after-last-session', async () => {
  const paths = { rootDir: '/virtual/pi-web', publicDir: '/virtual/pi-web/public', dataJsonPath: '/virtual/data.json' }; let collections = 0;
  const h = host({ modules: {
    './src/collector': { collectUsage: async () => { collections++; return { newlyCreated: false }; } },
    './src/injector': { injectUsage: () => ({ swUpdated: false, htmlUpdated: 0 }), inspectInjectStatus: () => ({ swInjected: true, appHtmlInjected: true, routeCacheInjectedCount: 0, routeCacheHtmlCount: 0 }) },
    './src/pi-web-locator': { locatePiWebRoot: () => paths, clearPiWebRootCache() {} },
  } });
  h.fs.mkdirSync(`${HOME}/.config/magpie/routing`); h.fs.put(path.join(ROOT, 'extensions/d-usage/assets/pi-web-usage.js'), '// fixture asset');
  h.install('extensions/d-usage/index.ts'); h.install('extensions/d-usage/index.ts'); await settle();
  assert.equal(collections, 1); assert.equal(h.fs.watchers.length, 2);
  h.fs.watchers[0].handler('change'); h.fs.watchers[0].handler('change'); h.tick(800); await settle(); assert.equal(collections, 2);
  await h.hooks.get('session_shutdown')[0](); assert.ok(h.fs.watchers.every(w => !w.closed));
  await h.hooks.get('session_shutdown')[1](); assert.ok(h.fs.watchers.every(w => w.closed));
});

// Contracts imported with the initial 12 packages: these are not invented fix commits.
test('goal-guard/command-JSON-and-prompt-retain-user-text', () => generated(0x60a1, 100, ({ integer }) => {
  const goal = `目标${integer(999)} "引号" \\路径\n下一行\t\u0001🧩`;
  assert.deepEqual(json('goalGuardParseCommand', `  ${goal}  `), { action: 'set', goal });
  const prompt = native.goalGuardBuildPrompt('原系统提示', goal); assert.ok(prompt.startsWith('原系统提示\n\n')); assert.ok(prompt.includes(goal));
}));
test('goal-guard/hook-set-show-clear', async () => {
  const h = host(); h.install('extensions/goal-guard/index.ts'); const ctx = h.session();
  assert.equal((await h.fire('before_agent_start', { systemPrompt: 'base' }))[0], undefined);
  await h.commands.get('goal').handler('修复标题', ctx); assert.ok((await h.fire('before_agent_start', { systemPrompt: 'base' }))[0].systemPrompt.includes('修复标题'));
  await h.commands.get('goal').handler('', ctx); assert.ok(h.notices.at(-1)[0].includes('修复标题'));
  await h.commands.get('goal').handler('清除', ctx); assert.equal((await h.fire('before_agent_start', { systemPrompt: 'base' }))[0], undefined);
});
test('skill-search/exact-name-outranks-long-description-and-retains-path', () => generated(0x5eac4, 100, ({ integer }) => {
  const query = `needle-${integer(1000)}`, skills = [
    { name: query, description: '', path: `/virtual/${query}/SKILL.md`, source: 'user', mode: 'explicit' },
    { name: 'irrelevant', description: '没有匹配内容', path: '/virtual/other/SKILL.md', source: 'project', mode: 'auto' },
    { name: 'long-description', description: `${query} `.repeat(100), path: '/virtual/long/SKILL.md', source: 'user', mode: 'auto' },
  ];
  const result = json('skillSearchRank', JSON.stringify(skills), query, 2); assert.equal(result[0].name, query); assert.deepEqual(result[0], skills[0]); assert.ok(result.every(s => s.name !== 'irrelevant')); assert.ok(result.length <= 2);
}));
test('skill-search/fallback-lists-hidden-skill-path-without-body', async () => {
  const h = host(); h.fs.put(`${HOME}/.agents/skills/hidden/SKILL.md`, '---\nname: hidden-specialist\ndescription: 专门检查页面\ndisable-model-invocation: true\n---\nPRIVATE BODY SHOULD NOT APPEAR');
  h.install('extensions/skill-search/index.ts'); const result = await h.tools.get('skill_search').execute('t', { query: 'not-matching-anything' });
  assert.equal(result.details.scanned, 1); assert.equal(result.details.matched, 0); const out = result.content[0].text;
  assert.ok(out.includes('hidden-specialist')); assert.ok(out.includes(`${HOME}/.agents/skills/hidden/SKILL.md`)); assert.ok(!out.includes('PRIVATE BODY'));
});
test('pi-web-patch-keeper/output-counts-and-throttle-boundary', () => generated(0x9a7c4, 100, ({ integer }) => {
  const applied = integer(100), broken = integer(30), result = json('piWebPatchKeeperParseOutput', JSON.stringify({ phase: 'output', output: `日志\n${applied} 处替换已处理，${broken} 处失效\n` }));
  assert.equal(result.applied, applied); assert.equal(result.broken, broken); assert.equal(result.changed, applied > 0); assert.equal(!!result.pendingNote, applied > 0);
  const at = 100000, gap = 6 * 3600000;
  for (const delta of [-1, 0, 1]) assert.equal(json('piWebPatchKeeperParseOutput', JSON.stringify({ phase: 'throttle', state: JSON.stringify({ at }), now: at + gap + delta, intervalHours: '6' })).throttleElapsed, delta >= 0);
}));
test('pi-web-patch-keeper/replay-notice-delivered-once', async () => {
  const h = host({ execFile: (_cmd, _args, _opts, done) => done(null, '3 处替换已处理，0 处失效', '') }); h.fs.put(`${HOME}/.pi/agent/.cn-patches/apply.py`, '# fixture');
  h.install('extensions/pi-web-patch-keeper/index.ts'); await settle(); const ctx = h.session(); await h.fire('agent_start', {}, ctx); await h.fire('agent_start', {}, ctx);
  assert.equal(h.executions.length, 1); assert.equal(h.notices.length, 1); assert.ok(h.notices[0][0].includes('3'));
});
test('sol-pi-stats/sums-every-placeholder-not-unique-package', () => generated(0x501, 120, ({ integer }) => {
  const entries = Array.from({ length: 1 + integer(60) }, (_, i) => ({ event: 'placeholder', id: `pack${i % 4}`, removedTokens: 1 + integer(1000) }));
  const ledger = ['broken{', JSON.stringify({ event: 'other', removedTokens: 99999 }), ...entries.map(e => JSON.stringify(e))].join('\n');
  const rendered = native.solPiStatsRender(JSON.stringify({ ledger, inputPrice: 3, cacheReadPrice: 0.3 }), 'detail');
  const total = entries.reduce((n, e) => n + e.removedTokens, 0), packages = new Set(entries.map(e => e.id)).size;
  assert.ok(rendered.includes(`观察包 ${packages} 个`)); assert.ok(rendered.includes(total.toLocaleString('en-US') + ' tokens'), rendered);
  for (const id of new Set(entries.map(e => e.id))) assert.ok(rendered.includes(`${entries.filter(e => e.id === id).length} 次`));
}));
test('sol-pi-stats/stale-context-is-synchronous-and-silent', async () => {
  const h = host(); h.install('extensions/sol-pi-stats/index.ts'); const ctx = { get sessionManager() { throw new Error('ctx stale'); } };
  for (const hook of ['session_start', 'turn_start', 'turn_end']) await h.fire(hook, {}, ctx); assert.equal(h.statuses.length, 0); assert.equal(h.timers.length, 0);
});
test('webshare/url-extraction-is-first-complete-share-link', () => {
  for (const suffix of ['abc', '路径🧩', 'abc?x=1', 'token/file.html']) {
    const url = `https://share.duanz.xin:1218/${suffix}`; assert.equal(native.webshareExtractUrl(`log\n${url}\nhttps://share.duanz.xin:1218/other`), url);
  }
  for (const output of ['https://other.test/abc', 'share.duanz.xin:1218/abc', 'https://share.duanz.xin:1218/\n']) assert.equal(native.webshareExtractUrl(output), '', output);
});
test('webshare/host-argv-and-visible-result-without-real-publish', async () => {
  const h = host({ execFileSync: () => 'https://share.duanz.xin:1218/test-token\n' }); h.install('extensions/webshare/index.ts'); const ctx = h.session();
  await h.commands.get('webshare').handler('', ctx); assert.deepEqual(plain(h.executions[0].args), [ctx.sessionFile]); assert.equal(h.messages[0].display, true); assert.ok(h.messages[0].content.includes('test-token'));
  assert.equal(h.commands.get('webshare').handler, h.commands.get('pshare').handler);
});

// d-restart script: only its CLI auto-invocation is removed to expose callable daemon helpers.
// Every tested helper body is the repository body, with virtual fs/fetch/clock/systemd.
function restartHost(options = {}) {
  const requests = [], h = host({ autoTimers: true, execSync: () => '', ...options, fetch: async (url, opts = {}) => { requests.push([url, opts]); return options.fetch ? options.fetch(url, opts, h) : reply(); } });
  const file = 'plugins/d-restart/scripts/d-restart.mjs', source = readFileSync(path.join(ROOT, file), 'utf8');
  const entry = source.lastIndexOf('\nmain().catch('); assert.ok(entry > 0, 'Restart CLI entrypoint changed; update harness explicitly');
  const helpers = h.evaluate(source.slice(0, entry), path.join(ROOT, file), ['fixDanglingToolCall', 'findChildSessionFiles', 'probeSession', 'deliverWithRetry', 'describeFetchError', 'runDaemon']).__history;
  return { h, requests, helpers, statePath: `${HOME}/.pi/agent/state/piweb-restarting-sessions.json` };
}
test('d-restart/session-id-filename-tail', () => generated(0x1d, 100, ({ integer }) => {
  const id = `id-${integer(99999)}`; assert.equal(native.dRestartSessionId(`/virtual/with_underscore/date_${id}.jsonl`), id); assert.equal(native.dRestartSessionId(`/virtual/${id}.jsonl`), id);
}));
test('d-restart/followUp-and-bounded-retry-on-HTTP-and-network-errors', async () => {
  for (const succeedsAt of [1, 2, 3, 4]) {
    let posts = 0; const { h, requests, helpers } = restartHost({ fetch: async () => { posts++; if (posts < succeedsAt && posts % 2) throw new Error('fetch failed', { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }); return reply({}, posts >= succeedsAt ? 200 : 503); } });
    assert.equal(await helpers.deliverWithRetry('http://virtual', 's', '继续任务'), succeedsAt <= 3); assert.equal(posts, Math.min(3, succeedsAt));
    for (const [, opts] of requests) assert.deepEqual(JSON.parse(opts.body), { type: 'prompt', message: '继续任务', streamingBehavior: 'followUp' });
    assert.deepEqual(h.timers.map(t => t.ms), [1500, 4000].slice(0, Math.min(2, succeedsAt - 1)));
  }
});
test('d-restart/error-description-keeps-bounded-cause-chain', () => {
  const { helpers } = restartHost(); let error = Object.assign(new Error('root'), { code: 'ECONNREFUSED' });
  for (let i = 0; i < 5; i++) error = new Error(`layer${i}`, { cause: error });
  const out = helpers.describeFetchError(error); assert.ok(out.includes('cause0')); assert.ok(out.includes('cause2')); assert.ok(!out.includes('cause3'));
  assert.ok(helpers.describeFetchError(new Error('fetch failed', { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) })).includes('ECONNREFUSED'));
});
test('d-restart/dangling-tool-results-idempotent-and-complete', () => generated(0x970d920, 40, ({ integer }) => {
  const { h, helpers } = restartHost(); const count = 1 + integer(8), file = '/virtual/session.jsonl';
  const calls = Array.from({ length: count }, (_, i) => ({ type: 'toolCall', id: `call${i}`, name: 'read' }));
  h.fs.put(file, JSON.stringify({ type: 'message', id: 'assistant', message: { role: 'assistant', content: calls } }) + '\n');
  helpers.fixDanglingToolCall(file); const once = h.fs.readFileSync(file, 'utf8'); helpers.fixDanglingToolCall(file); assert.equal(h.fs.readFileSync(file, 'utf8'), once);
  const rows = once.trim().split('\n').map(line => JSON.parse(line)); assert.equal(rows.length, count + 1); assert.deepEqual(rows.slice(1).map(e => e.message.toolCallId), calls.map(c => c.id)); assert.ok(rows.slice(1).every(e => e.message.isError));
}));
test('d-restart/all-synthetic-results-reachable-on-active-parent-chain', () => {
  const { h, helpers } = restartHost(), file = '/virtual/session.jsonl';
  h.fs.put(file, JSON.stringify({ id: 'assistant', type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'one' }, { type: 'toolCall', id: 'two' }] } }) + '\n'); helpers.fixDanglingToolCall(file);
  const rows = h.fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const indexes = json('dSplitChainIndices', JSON.stringify(rows.map(({ id, parentId }) => ({ id, parentId }))), rows.at(-1).id);
  assert.deepEqual(indexes.map(i => rows[i]).filter(e => e.message.role === 'toolResult').map(e => e.message.toolCallId).sort(), ['one', 'two']);
});
test('d-restart/child-selection-only-recent-matching-parent', () => {
  const { h, helpers } = restartHost(); const root = `${HOME}/.pi/agent/sessions/--project--`;
  for (const [name, parent, age] of [['match', '/parent', 0], ['other', '/other-parent', 0], ['old', '/parent', 31 * 60000]]) {
    const file = `${root}/${name}.jsonl`; h.fs.put(file, JSON.stringify({ type: 'session', parentSession: parent }) + '\n'); h.fs.files.get(file).mtimeMs -= age;
  }
  assert.deepEqual(plain(helpers.findChildSessionFiles('/parent')), [`${root}/match.jsonl`]);
});
test('d-restart/subagent-parent-fallback-and-child-repair-without-child-prompt', async () => {
  for (const count of [1, 3, 6]) {
    const parents = Array.from({ length: count }, (_, i) => `parent-${i}`);
    const { h, helpers, requests, statePath } = restartHost({ fetch: async (url, opts) => {
      if (url.endsWith('/running')) return reply({ runningSessionIds: [parents[0]], subagentsActiveSessionIds: [...parents, parents[0]] });
      if (opts.method === 'POST') return reply(); const id = url.split('/').at(-1).split('?')[0]; return reply({ state: { isPromptRunning: false, sessionFile: `/virtual/${id}.jsonl` } });
    } });
    const child = `${HOME}/.pi/agent/sessions/--project--/child.jsonl`;
    h.fs.put(child, JSON.stringify({ type: 'session', parentSession: '/virtual/parent-0.jsonl' }) + '\n' + JSON.stringify({ id: 'pending', type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'tool', name: 'read' }] } }) + '\n');
    await helpers.runDaemon(30142, parents[0], 0);
    assert.equal(requests.filter(([, opts]) => opts.method === 'POST').length, count); assert.ok(requests.filter(([, opts]) => opts.method === 'POST').every(([url]) => !url.includes('child')));
    assert.ok(h.fs.readFileSync(child, 'utf8').includes('Operation interrupted')); assert.equal(h.fs.existsSync(statePath), false); assert.equal(h.executions.length, 1);
  }
});
test('d-restart/failed-delivery-keeps-snapshot-and-probes-before-post', async () => {
  const { h, helpers, requests, statePath } = restartHost({ fetch: async (url, opts) => {
    if (url.endsWith('/running')) return reply({ runningSessionIds: ['s'] }); if (opts.method === 'POST') return reply({}, 503);
    return reply({ state: { isPromptRunning: true, sessionFile: '/virtual/s.jsonl' } });
  } });
  await helpers.runDaemon(30142, 's', 0); assert.equal(h.fs.existsSync(statePath), true); assert.equal(JSON.parse(h.fs.readFileSync(statePath, 'utf8')).sessions[0].id, 's');
  const post = requests.findIndex(([, opts]) => opts.method === 'POST'); assert.ok(post > 0); assert.ok(requests.slice(0, post).some(([url]) => url.endsWith('/s?systemPrompt=0')));
});
test('d-restart/unready-agent-never-receives-recovery-prompt', async () => {
  const { helpers, requests, h, statePath } = restartHost({ fetch: async (url, _opts, runtime) => {
    if (url.endsWith('/running')) return reply({ runningSessionIds: [], subagentsActiveSessionIds: ['s'] });
    return runtime.executions.length ? reply({}, 503) : reply({ state: { isPromptRunning: false } });
  } });
  await helpers.runDaemon(30142, 's', 0); assert.equal(requests.filter(([, opts]) => opts.method === 'POST').length, 0); assert.equal(h.fs.existsSync(statePath), true);
});
test('d-restart/CJS-script-resolution-aliases-and-countdown', async () => {
  const h = host({ execSync: () => '' }); h.fs.put(path.join(ROOT, 'plugins/d-restart/scripts/d-restart.mjs'), '// fixture exists');
  h.install('plugins/d-restart/extensions/d-restart.ts'); const ctx = h.session();
  for (const name of ['d-restart', 'restart', 'safe-restart']) assert.ok(h.commands.has(name));
  await h.commands.get('d-restart').handler('', ctx); assert.ok(h.executions[0].command.includes(path.join(ROOT, 'plugins/d-restart/scripts/d-restart.mjs'))); assert.ok(h.notices[0][0].includes('3 秒'));
  h.tick(1000); h.tick(1000); h.tick(1000); assert.equal(h.statuses.at(-1)[1], undefined);
});

test('auto-name/debounce-and-exception-release-session-lock', async () => {
  let calls = 0; const h = host({ env: { AUTO_NAME_DEBOUNCE: '300' }, fetch: async (_url, opts = {}) => { calls++; if (calls === 1) throw new Error('network unavailable'); return opts.method === 'POST' ? reply({ title: '新主题' }) : reply(); } });
  h.install('extensions/auto-name/index.ts'); const ctx = h.session('cooldown', [user('1'), user('2'), user('3')], '原主题');
  saveState(h, { cooldown: { count: 0, at: h.clock.now, name: '原主题' } });
  await h.fire('agent_settled', {}, ctx); assert.equal(calls, 0);
  h.clock.now += 300000; await h.fire('agent_settled', {}, ctx); assert.equal(state(h).cooldown.count, 3);
});
test('pi-cmd-guard/property-boundaries-match-original-command-behavior', () => {
  const old = oracle('extensions/pi-cmd-guard/index.ts', ['checkCommand']);
  for (const property of ['Environment', 'EnvironmentFiles', 'EnvironmentName', 'EnvironmentFilesExtra', 'Environment,EnvironmentFiles', 'EnvironmentFiles,Environment', 'ExecStart']) {
    const command = `systemctl show pi-web -p ${property}`, expected = old.checkCommand(command);
    const result = native.piCmdGuardCheck(command);
    assert.equal(result ? JSON.parse(result).name : null, expected?.name ?? null, command);
  }
});
test('d-split/wake-description-agrees-with-runtime-default', () => {
  const { h } = splitFixture();
  assert.ok(h.tools.get('d_split').parameters.properties.wake.description.includes("'both'（默认"));
});
test('d-usage/equal-total-top-eight-retains-first-seen-order', () => {
  const today = '2026-12-15', rows = Array.from({ length: 12 }, (_, i) => ({ day: today, provider: `p${i}`, model: `m${i}`, input: 1, output: 1, cacheRead: 1, cacheWrite: 1, ms: 1 }));
  const result = json('dUsageAggregateMagpie', JSON.stringify({ today, dayKeys: [today], rows }));
  assert.deepEqual(result.by_provider_today.map(p => p.provider), rows.slice(0, 8).map(r => r.provider));
  assert.deepEqual(result.by_model_today.map(m => m.model), rows.slice(0, 8).map(r => r.model));
});
test('d-restart/D-Hub-install-fallback-resolves-script', async () => {
  const h = host({ execSync: () => '' }), script = `${HOME}/.pi/agent/git/github.com/DuanZGit/D-Hub/plugins/d-restart/scripts/d-restart.mjs`;
  h.fs.put(script, '// fixture exists'); h.install('plugins/d-restart/extensions/d-restart.ts');
  await h.commands.get('d-restart').handler('', h.session()); assert.ok(h.executions[0].command.includes(script));
});

test('d-live/round-summary-counts-failures-once', async () => {
  const h = liveHost(), c = h.connect('s'), ctx = h.session('s');
  await h.fire('agent_start', {}, ctx);
  await h.fire('tool_execution_start', { toolName: 'read', toolCallId: 't', args: { path: '/virtual/file' } }, ctx);
  await h.fire('tool_execution_end', { toolCallId: 't', isError: true, durationMs: 10 }, ctx);
  await h.fire('agent_end', {}, ctx); await settle(); await h.fire('agent_end', {}, ctx); await settle();
  const summaries = c.events.filter(e => e.kind === 'summary'); assert.equal(summaries.length, 1); assert.equal(summaries[0].steps, 1); assert.equal(summaries[0].fails, 1);
});
test('d-split/small-A-share-warning-matches-counts', async () => {
  const { entries, run } = splitFixture(); const out = await run({ cutAt: 'n1', wake: 'none' });
  const share = Math.round(out.details.a.entries / entries.length * 100);
  assert.ok(out.content[0].text.includes(`占原会话 ${share}%`)); assert.ok(out.content[0].text.includes(`原会话只剩 ${share}%`));
});

// Explicit gaps: these cannot honestly be validated with a native call or host double.
test.skip('integration/Pi-real-reload-and-session-persistence', () => {});
test.skip('integration/HTTP-streaming-followUp-actually-accepted', () => {});
test.skip('integration/systemd-cgroup-daemon-survives-restart', () => {});
test.skip('integration/d-live-browser-session-reconnect-and-late-completion-DOM', () => {});
test.skip('integration/d-live-model-output-target-name-and-CSS-theme', () => {});
test.skip('integration/d-usage-real-fs-watch-atomic-replace-and-midnight', () => {});
test.skip('integration/d-usage-browser-inject-eject-and-front-end-theme', () => {});
