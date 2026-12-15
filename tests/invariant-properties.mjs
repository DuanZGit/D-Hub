import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

// Normative properties: existing counterexamples deliberately FAIL. No TODO/skip,
// builds, package installation, real sessions, network requests, or service calls.
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const requested = process.env.DHUB_NATIVE_MODULE;
const NATIVE = requested
  ? (path.isAbsolute(requested) || requested.startsWith('.') || requested.endsWith('.node')
    ? path.resolve(ROOT, requested) : require.resolve(requested, { paths: [ROOT] }))
  : path.join(ROOT, 'native/pi-rust-core/pi_rust_core.linux-x64-gnu.node');
const native = require(NATIVE);
const SEED = 0x5eedc0de;
const json = JSON.stringify;
const parse = JSON.parse;
const source = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const prop = (id, name, fn) => test(`${id} ${name}`, { timeout: 10_000 }, fn);
function rng(salt = 0) {
  let state = (SEED ^ salt) >>> 0;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % n;
  };
}
function text(random, alphabet, count) {
  return Array.from({ length: count }, () => alphabet[random(alphabet.length)]).join('');
}
function user(content) { return { type: 'message', message: { role: 'user', content } }; }
function isolatedExtension(file, names, capabilities) {
  // These two extension modules only have single-line runtime imports.
  const javascript = stripTypeScriptTypes(source(file))
    .replace(/^import[^\n]*;\s*$/gm, '')
    .replace(/^export default function\s*\(/gm, 'function install(')
    .replace(/^export default /gm, '')
    .replace(/^export (?=function\b)/gm, '');
  const context = vm.createContext({ ...native, process: { env: {} }, homedir: () => '/virtual', join: path.join, ...capabilities });
  new vm.Script(`${javascript}\nglobalThis.api={${names.join(',')}};`, { filename: file }).runInContext(context, { timeout: 1000 });
  return context.api;
}
function approx(actual, expected) {
  assert.ok(Number.isFinite(actual), `not finite: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}
function nativeChild(calls) {
  // A panic or nonterminating native loop cannot kill/hang the test runner.
  const code = `const n=require(process.argv[1]);const calls=JSON.parse(process.argv[2]);process.stdout.write(JSON.stringify(calls.map(([name,args])=>n[name](...args))));`;
  const result = spawnSync(process.execPath, ['-e', code, NATIVE, json(calls)], {
    cwd: ROOT, timeout: 4_000, maxBuffer: 2_000_000,
    env: { ...process.env, RUST_BACKTRACE: '0' },
  });
  assert.equal(result.error, undefined, `native child: ${result.error?.message}`);
  assert.equal(result.signal, null, `native child ${result.signal}: ${result.stderr.toString().slice(0, 700)}`);
  assert.equal(result.status, 0, result.stderr.toString().slice(0, 700));
  return parse(result.stdout.toString());
}

prop('META', 'artifact identity and all 23 expected exports', (t) => {
  const exports = ['autoNameCountUsers', 'autoNameQuickName', 'autoNameSimilarity',
    'dLiveDescribeTool', 'dLiveHumanFromSeg', 'dLiveIsNoise', 'dLiveSplitLong',
    'dRestartSessionId', 'dSplitChainIndices', 'dSplitOneLine', 'dSplitResolveCut',
    'dSplitTimeline', 'dUsageAggregateMagpie', 'dUsageParseAgy', 'goalGuardBuildPrompt',
    'goalGuardParseCommand', 'piCmdGuardCheck', 'piWebPatchKeeperParseOutput',
    'skillSearchRank', 'skillTriggerInputStrings', 'skillTriggerShouldBlock',
    'solPiStatsRender', 'webshareExtractUrl'];
  for (const name of exports) assert.equal(typeof native[name], 'function', name);
  const files = readdirSync(path.join(ROOT, 'native/pi-rust-core/src')).filter((f) => f.endsWith('.rs')).sort();
  const digest = createHash('sha256');
  for (const file of files) digest.update(file).update('\0').update(source(`native/pi-rust-core/src/${file}`));
  t.diagnostic(json({ node: process.version, seed: SEED, native: NATIVE,
    nativeSha256: createHash('sha256').update(readFileSync(NATIVE)).digest('hex'),
    rustSourceSha256: digest.digest('hex') }));
});

prop('G01', 'goal JSON escaping and dispatch on generated scalar strings', () => {
  const random = rng(1);
  const alphabet = ['a', '中', '😀', '"', '\\', '\0', '\n', '\t', '\x01', '\x1f', ' '];
  for (let i = 0; i < 250; i++) {
    const input = text(random, alphabet, random(45));
    const goal = input.trim();
    const action = !goal ? 'show' : ['clear', '清除'].includes(goal) ? 'clear' : 'set';
    assert.deepEqual(parse(native.goalGuardParseCommand(input)), { action, goal: action === 'set' ? goal : '' });
  }
});
prop('G02', 'ECMAScript BOM whitespace dispatches clear', () => {
  assert.deepEqual(parse(native.goalGuardParseCommand('\ufeffclear\ufeff')), { action: 'clear', goal: '' });
});
prop('G03', 'building a prompt preserves its exact prefix and goal', () => {
  const system = 'prefix\0\n## 本会话目标\n';
  const goal = '目标\n包含引号 " 和反斜线 \\';
  const result = native.goalGuardBuildPrompt(system, goal);
  assert.ok(result.startsWith(`${system}\n\n## 本会话目标\n${goal}\n\n`));
  assert.equal(result, native.goalGuardBuildPrompt(system, goal));
});

prop('A01', 'counting is additive and ignores non-user/image-only entries', () => {
  const random = rng(2);
  for (let i = 0; i < 150; i++) {
    const a = Array.from({ length: random(20) }, () => user(text(random, ['a', '中', '😀'], 1 + random(8))));
    const b = [user(' '), user([{ type: 'image', data: 'local-fixture' }]),
      { type: 'message', message: { role: 'assistant', content: 'x' } }, user([{ type: 'text', text: 'yes' }])];
    assert.equal(native.autoNameCountUsers(json([...a, ...b])), a.length + 1);
    assert.equal(native.autoNameCountUsers(json(a)), a.length);
  }
});
prop('A02', 'JSON lone surrogates do not erase unrelated user messages', () => {
  assert.equal(native.autoNameCountUsers(json([user('valid'), user('\ud800')])), 2);
});
prop('A03', 'ECMAScript whitespace-only messages remain uncounted', () => {
  assert.equal(native.autoNameCountUsers(json([user('\ufeff')])), 0);
});
prop('A04', 'quick titles preserve complete scalar text when limit fits', () => {
  for (const title of ['甲乙😀丙', 'normal title', '中文标题']) {
    assert.equal(native.autoNameQuickName(json([user('/x'), user(title)]), title.length), title);
  }
});
prop('A05', 'cutting a valid surrogate pair never invents a replacement character', () => {
  for (const [content, max] of [['😀x', 1], ['a'.repeat(23) + '😀x', 24]]) {
    const result = native.autoNameQuickName(json([user(content)]), max);
    assert.ok(!result.includes('\ufffd'), `invented replacement: ${json(result)}`);
    assert.ok(result.isWellFormed());
  }
});
prop('A06', 'Dice similarity is finite, symmetric, bounded, and reflexive after nonempty normalization', () => {
  const random = rng(3);
  for (let i = 0; i < 250; i++) {
    const a = text(random, ['a', 'b', '中', '文', '!', ' '], random(35));
    const b = text(random, ['a', 'b', '中', '文', '!', ' '], random(35));
    const ab = native.autoNameSimilarity(a, b);
    assert.ok(Number.isFinite(ab) && ab >= 0 && ab <= 1);
    approx(ab, native.autoNameSimilarity(b, a));
    if (/[ab中文]/.test(a)) assert.equal(native.autoNameSimilarity(a, a), 1);
  }
});
prop('A07', 'normalization preserves JS format characters outside whitespace/punctuation/symbol classes', () => {
  // JS normalization keeps ZWJ; bigrams of a+ZWJ+b and ab have no overlap.
  assert.equal(native.autoNameSimilarity('a\u200db', 'ab'), 0);
});

prop('A08', 'independent session naming completions do not overwrite each other in shared state', async () => {
  let state = '{}';
  const handlers = new Map();
  const api = isolatedExtension('extensions/auto-name/index.ts', ['autoName'], {
    readFileSync: () => state, writeFileSync: (_file, data) => { state = data; }, appendFileSync() {},
    fetch: async (url) => ({ ok: true, json: async () => ({ title: /sessions\/([^/]+)/.exec(url)[1] }) }),
    AbortSignal: { timeout: () => undefined },
  });
  api.autoName({ on: (name, fn) => handlers.set(name, fn), setSessionName() {} });
  const ctx = (id) => ({ sessionManager: { getSessionId: () => id, getSessionName: () => 'existing', getEntries: () => [user('a'), user('b'), user('c')] } });
  await Promise.all(['a', 'b'].map((id) => handlers.get('agent_settled')({}, ctx(id))));
  assert.deepEqual(Object.keys(parse(state)).sort(), ['a', 'b']);
});
prop('A09', 'Dice distance has an explicit triangle-inequality counterexample', () => {
  const distance = (a, b) => 1 - native.autoNameSimilarity(a, b);
  assert.ok(distance('ab', 'bc') > distance('ab', 'abc') + distance('abc', 'bc'));
});

prop('D01', 'cyclic/duplicate/missing-parent graph walks terminate with unique valid indices', () => {
  const random = rng(4);
  const cases = Array.from({ length: 180 }, () => {
    const n = 1 + random(35);
    const nodes = Array.from({ length: n }, () => ({ id: `n${random(n)}`, parentId: random(5) ? `n${random(n + 2)}` : null }));
    return { nodes, leaf: `n${random(n)}` };
  });
  cases.push({ nodes: [{ id: 'a', parentId: 'a' }], leaf: 'a' });
  cases.push({ nodes: [{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }], leaf: 'a' });
  const results = nativeChild(cases.map(({ nodes, leaf }) => ['dSplitChainIndices', [json(nodes), leaf]]));
  for (let c = 0; c < cases.length; c++) {
    const { nodes, leaf } = cases[c];
    const chain = parse(results[c]);
    const last = new Map(nodes.map((node, index) => [node.id, index]));
    assert.ok(chain.length <= last.size);
    assert.equal(new Set(chain).size, chain.length);
    for (const index of chain) {
      assert.ok(Number.isInteger(index) && index >= 0 && index < nodes.length);
      assert.equal(last.get(nodes[index].id), index, 'last duplicate wins');
    }
    if (chain.length) assert.equal(nodes[chain.at(-1)].id, leaf);
    for (let i = 1; i < chain.length; i++) assert.equal(nodes[chain[i]].parentId, nodes[chain[i - 1]].id);
  }
});
prop('D02', 'duplicate IDs select the last entry and unresolved leaves yield no indices', () => {
  assert.deepEqual(parse(native.dSplitChainIndices(json([{ id: 'x' }, { id: 'x' }]), 'x')), [1]);
  assert.deepEqual(parse(native.dSplitChainIndices('[{"id":"x","parentId":"missing"}]', 'unknown')), []);
});
prop('D03', 'decimal user ordinals cannot overflow into valid cut indices', () => {
  const nodes = [{ id: '1', user: false }, { id: 'x', user: true }, { id: 'y', user: true }];
  assert.deepEqual(parse(native.dSplitResolveCut(json(nodes), '0002')), { index: 2, userCount: 2 });
  for (const cut of ['0', '3', '9'.repeat(500)]) assert.equal(parse(native.dSplitResolveCut(json(nodes), cut)).index, null);
  assert.equal(parse(native.dSplitResolveCut(json(nodes), 'x')).index, 1);
  assert.equal(parse(native.dSplitResolveCut(json(nodes), '1')).index, 1, 'numeric IDs are interpreted as ordinals');
});
prop('D04', 'one-line previews match JS on BMP and keep astral scalars intact', () => {
  const random = rng(5);
  for (let i = 0; i < 120; i++) {
    const input = text(random, ['甲', 'a', '\n', '\t', '[Image:x]', '```x```', ' '], random(30));
    const clean = input.replace(/```[\s\S]*?```/g, ' ').replace(/\[Image:[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    const max = random(20);
    const expected = clean.length > max ? `${clean.slice(0, max)}…` : clean;
    assert.equal(native.dSplitOneLine(input, max), expected);
  }
  assert.equal(native.dSplitOneLine('😀x', 1), '…');
  assert.ok(native.dSplitOneLine('😀x', 2).isWellFormed());
});
prop('D05', 'timeline retains the last k rows and their original numbering', () => {
  const items = Array.from({ length: 15 }, (_, i) => ({ id: `e${i}`, role: 'user', text: `text ${i}` }));
  for (let k = 0; k <= 18; k++) {
    const expected = items.map((e, i) => `#${i + 1} ${e.id} user | ${e.text}`).slice(Math.max(0, items.length - k)).join('\n');
    assert.equal(native.dSplitTimeline(json(items), k), expected);
  }
});

prop('K01', 'ranking ties retain input order and preserve full skill objects', () => {
  const skills = Array.from({ length: 35 }, (_, i) => ({ name: 'same', description: 'alpha 😀', path: `/fixture/${i}`, source: 'test', mode: i % 2 ? 'explicit' : 'auto', extra: { i } }));
  for (const limit of [0, 1, 8, 35, 50]) assert.deepEqual(parse(native.skillSearchRank(json(skills), 'same', limit)), skills.slice(0, limit));
});
prop('K02', 'ranking is deterministic, returns a bounded subset, and shorter matching descriptions win', () => {
  const random = rng(6);
  for (let i = 0; i < 100; i++) {
    const skills = Array.from({ length: 1 + random(35) }, (_, j) => ({ name: `skill-${j}`, description: text(random, ['alpha ', 'beta ', '中文', '😀', ' '], random(50)), path: `/fixture/${j}` }));
    const query = ['alpha', 'beta', '中文', 'skill', 'zzzz'][random(5)];
    const limit = random(15);
    const input = json(skills);
    const a = native.skillSearchRank(input, query, limit);
    assert.equal(native.skillSearchRank(input, query, limit), a);
    const result = parse(a);
    assert.ok(result.length <= limit && result.length <= skills.length);
    for (const row of result) assert.deepEqual(row, skills.find((s) => s.path === row.path));
  }
  const pair = [{ name: 'first', description: 'alpha ' + '😀'.repeat(80) }, { name: 'second', description: 'alpha' }];
  assert.equal(parse(native.skillSearchRank(json(pair), 'alpha', 2))[0].name, 'second');
  assert.deepEqual(parse(native.skillSearchRank(json(pair), 'a', 2)), []);
});
prop('K03', 'a lone surrogate in one skill does not erase a valid matching record', () => {
  const skills = [{ name: 'alpha', description: 'valid', path: '/fixture/a' }, { name: 'other', description: '\ud800' }];
  assert.equal(parse(native.skillSearchRank(json(skills), 'alpha', 8))[0]?.name, 'alpha');
});

prop('L01', 'splitting positive-limit BMP subtitles terminates, retains text, and bounds rows', () => {
  const random = rng(7);
  for (let i = 0; i < 120; i++) {
    const input = text(random, ['甲', '乙', '丙', 'a', 'b'], 1 + random(100));
    const max = 1 + random(25);
    const pieces = native.dLiveSplitLong(input, max);
    assert.equal(pieces.map((s) => s.replace(/。$/, '')).join(''), input);
    for (const piece of pieces) assert.ok(piece.length <= max + 1, json({ piece, max }));
  }
});
prop('L02', 'a limit narrower than the first scalar cannot abort the host process', () => {
  const [result] = nativeChild([['dLiveSplitLong', ['😀', 1]]]);
  assert.ok(Array.isArray(result) && result.length > 0);
  assert.ok(result.every((s) => s.isWellFormed()));
});
prop('L03', 'long Chinese humanization retains a nonempty content suffix', () => {
  const input = '甲'.repeat(27);
  assert.equal(native.dLiveHumanFromSeg(json(input)), `…${'甲'.repeat(25)}。`);
});
prop('L04', 'trailing text after a sentence wins over the earlier sentence', () => {
  assert.equal(native.dLiveHumanFromSeg(json('前面的句子。现在检查恢复链路')), '现在检查恢复链路。');
});
prop('L05', 'noise detection respects the JS word boundary after the acp tag name', () => {
  assert.equal(native.dLiveIsNoise('<acpfoo ordinary text'), false);
  assert.equal(native.dLiveIsNoise('CONTEXT BREAKDOWN'), true);
});
prop('L06', 'tool descriptions preserve a short Chinese filename and are deterministic', () => {
  const args = json({ path: '/fixture/中文.ts' });
  assert.equal(native.dLiveDescribeTool('read', args), '看一眼 中文');
  assert.equal(native.dLiveDescribeTool('read', args), native.dLiveDescribeTool('read', args));
});

prop('U01', 'quota buckets clamp percentages and sort windows without losing ties', () => {
  const fractions = [-1, 0, 0.125, 0.5, 1, 2];
  const groups = [{ name: 'Gemini', buckets: fractions.map((f, i) => ({ id: `b${i}`, name: `bucket${i}`, window: '5h', remaining_fraction: f })) }];
  const out = parse(native.dUsageParseAgy(json({ commandData: { groups }, nowSec: 1234.9 })));
  assert.equal(out.fetched_at, 1234);
  assert.deepEqual(out.groups[0].buckets.map((b) => b.remaining_pct), fractions.map((f) => Math.round(Math.max(0, Math.min(1, f)) * 1000) / 10));
  assert.deepEqual(out.groups[0].buckets.map((b) => b.id), fractions.map((_, i) => `b${i}`));
  assert.equal(out.summary.min_pct, 0);
});
prop('U02', 'usage totals partition requests, exclude routing, and obey the cache denominator', () => {
  const random = rng(8);
  for (let i = 0; i < 100; i++) {
    const rows = Array.from({ length: random(50) }, (_, j) => ({ day: random(3) ? '2026-12-15' : '2026-12-14', routing: random(7) === 0, provider: `p${random(4)}`, model: `m${random(4)}`, input: random(500), output: random(500), cacheRead: random(500), cacheWrite: random(500), ms: random(1000), time: `t${j}` }));
    const out = parse(native.dUsageAggregateMagpie(json({ today: '2026-12-15', dayKeys: ['2026-12-14', '2026-12-15'], rows })));
    const today = rows.filter((r) => r.day === '2026-12-15' && !r.routing);
    const sum = (key) => today.reduce((a, r) => a + r[key], 0);
    assert.equal(out.today.requests, today.length);
    assert.equal(out.today.routing_requests, rows.filter((r) => r.day === '2026-12-15' && r.routing).length);
    assert.equal(out.today.total_tokens, sum('input') + sum('output') + sum('cacheRead') + sum('cacheWrite'));
    assert.equal(out.by_provider_today.reduce((a, r) => a + r.total, 0), out.today.total_tokens);
    const denom = sum('input') + sum('cacheRead') + sum('cacheWrite');
    approx(out.today.cache_hit_rate, denom > 0 ? Math.round(sum('cacheRead') / denom * 1000) / 10 : 0);
    assert.equal(out.recent_calls.length, Math.min(8, rows.filter((r) => !r.routing).length));
  }
});
prop('U03', 'finite usage totals remain numeric and unrepresentable sums fail explicitly', () => {
  const input = (n) => json({ today: 'd', dayKeys: ['d'], rows: [{ day: 'd', input: n, output: n }] });
  for (const n of [0, 1, 1e100, Number.MAX_VALUE / 4]) {
    const out = parse(native.dUsageAggregateMagpie(input(n)));
    assert.ok(Number.isFinite(out.today.total_tokens), `total=${out.today.total_tokens}`);
    assert.equal(out.today.total_tokens, n + n);
  }
  // Two finite doubles need not have a representable sum. Reject overflow;
  // silently encoding null or clamping a token count would falsify the ledger.
  assert.throws(() => native.dUsageAggregateMagpie(input(Number.MAX_VALUE)), /numeric overflow/);
});
prop('U04', 'provider ties retain first encounter order across independent hash maps', () => {
  const input = json({ today: 'd', dayKeys: ['d'], rows: [{ day: 'd', provider: 'z', input: 1 }, { day: 'd', provider: 'a', input: 1 }] });
  for (const result of nativeChild(Array.from({ length: 24 }, () => ['dUsageAggregateMagpie', [input]]))) {
    assert.deepEqual(parse(result).by_provider_today.map((r) => r.provider), ['z', 'a']);
  }
});

prop('S01', 'ledger counts placeholder sends, skips malformed rows, and groups repeated IDs', () => {
  const ledger = [json({ event: 'placeholder', id: 'x', removedTokens: 10 }), '{bad', json({ event: 'other', id: 'x', removedTokens: 999 }), json({ event: 'placeholder', id: 'x', removedTokens: 15 }), json({ event: 'placeholder', id: 'x', removedTokens: -10 })].join('\n');
  assert.equal(native.solPiStatsRender(json({ ledger }), 'status'), '· ⚡SoL 省 25 tok（1 包）');
  assert.match(native.solPiStatsRender(json({ ledger }), 'detail'), /x  25 tok \/ 3 次/);
});
prop('S02', 'ledger numeric strings retain JavaScript Number conversion', () => {
  for (const value of ['0x10', '0b10000', '0o20', '\ufeff16\ufeff', [16], [[16]], true, [], [null], [true], 'inf', '-0x10']) {
    const ledger = json({ event: 'placeholder', id: 'x', removedTokens: value });
    const n = Math.max(0, Math.round(Number(value) || 0));
    assert.equal(native.solPiStatsRender(json({ ledger }), 'status'), n > 0 ? `· ⚡SoL 省 ${n} tok（1 包）` : '', json(value));
  }
});
prop('S03', 'money rounding matches JS toFixed at exact half-cent ties', () => {
  const ledger = json({ event: 'placeholder', id: 'x', removedTokens: 1_000_000 });
  for (const inputPrice of [1.125, 1.005, 2.675, 0.125, 0.375, 0.615, 999.995, 1e-12, 1e20, 1e21]) {
    assert.ok(native.solPiStatsRender(json({ ledger, inputPrice }), 'detail').includes(`≈$${inputPrice.toFixed(2)}`), String(inputPrice));
  }
});

prop('S04', 'cached ledger reads still reflect a model price change', () => {
  const api = isolatedExtension('extensions/sol-pi-stats/index.ts', ['collect'], {
    readFileSync: () => json({ event: 'placeholder', id: 'x', removedTokens: 10 }),
    statSync: () => ({ size: 100, mtimeMs: 1 }),
  });
  const ctx = { sessionManager: { getSessionDir: () => '/virtual', getSessionId: () => 's' }, model: { cost: { input: 1 } } };
  api.collect(ctx);
  ctx.model.cost.input = 2;
  assert.equal(parse(api.collect(ctx).inputJson).inputPrice, 2);
});
prop('S05', 'empty ledger updates clear a previously displayed status', () => {
  let tokens = 10;
  const displayed = new Map(), handlers = new Map();
  const api = isolatedExtension('extensions/sol-pi-stats/index.ts', ['install'], {
    readFileSync: () => json({ event: 'placeholder', id: 'x', removedTokens: tokens }),
    statSync: () => ({ size: 100, mtimeMs: tokens }),
  });
  api.install({ on: (event, fn) => handlers.set(event, fn), registerCommand() {} });
  const ctx = { sessionManager: { getSessionDir: () => '/virtual', getSessionId: () => 's' },
    ui: { setStatus: (key, value) => displayed.set(key, value) } };
  handlers.get('session_start')({}, ctx);
  assert.ok(displayed.get('sol-pi-stats'));
  tokens = 0;
  handlers.get('session_start')({}, ctx);
  assert.equal(displayed.get('sol-pi-stats') ?? '', '');
});

prop('T01', 'skill gate truth table honors off/read flags and local fetches', () => {
  for (const tool of ['read', 'web_search', 'fetch_content', 'unrelated']) {
    for (const off of [false, true]) for (const read of [false, true]) {
      const gated = ['web_search', 'fetch_content'].includes(tool);
      assert.equal(native.skillTriggerShouldBlock(tool, 'https://example.invalid/fixture', off, read), gated && !off && !read);
      if (tool === 'fetch_content') assert.equal(native.skillTriggerShouldBlock(tool, '/fixture/local.md', off, read), false);
    }
  }
});
prop('T02', 'input normalization round-trips valid structured scalar JSON', () => {
  for (const value of [null, '中文😀', 10, false, ['a', 2], { z: 1, a: '😀' }]) {
    const out = native.skillTriggerInputStrings(json(value));
    if (value === null) assert.equal(out, '');
    else if (typeof value === 'string') assert.equal(out, value);
    else assert.deepEqual(parse(out), value);
  }
});
prop('T03', 'input normalization does not erase a JSON-encoded lone surrogate', () => {
  assert.equal(native.skillTriggerInputStrings(json('\ud800')), '\ud800');
});
prop('C01', 'command classifier is deterministic with structured reasons for a covered rule', () => {
  for (const command of ['node --version', 'git status', 'echo "ordinary fixture text"']) assert.equal(native.piCmdGuardCheck(command), '');
  const command = 'systemctl cat fixture.service'; // Classified only; never executed.
  const reason = parse(native.piCmdGuardCheck(command));
  assert.equal(reason.name, 'systemctl cat');
  assert.equal(typeof reason.why, 'string');
  assert.equal(typeof reason.alt, 'string');
  assert.equal(native.piCmdGuardCheck(command), native.piCmdGuardCheck(command));
});

function jsThrottle({ state, now, intervalHours = '6' }) {
  try { const s = parse(state); return Number(now) - Number(s.at ?? 0) >= Math.max(0, Number(intervalHours)) * 3_600_000; }
  catch { return true; }
}
const throttle = (request) => parse(native.piWebPatchKeeperParseOutput(json({ phase: 'throttle', ...request })));
prop('P01', 'throttle elapsed is monotone on finite, valid timestamps', () => {
  const random = rng(9);
  for (let i = 0; i < 150; i++) {
    const at = random(100000), hours = random(20);
    for (const delta of [-1, 0, 1]) {
      const request = { state: json({ at }), now: at + hours * 3_600_000 + delta, intervalHours: String(hours) };
      assert.equal(throttle(request).throttleElapsed, jsThrottle(request));
    }
  }
});
prop('P02', 'invalid interval text preserves JavaScript NaN comparison behavior', () => {
  const request = { state: '{"at":0}', now: 1, intervalHours: 'invalid' };
  assert.equal(throttle(request).throttleElapsed, jsThrottle(request));
});
prop('P03', 'old state timestamps retain JS Number conversion for hexadecimal and arrays', () => {
  for (const at of ['0x10', [], [1], '\ufeff0\ufeff']) {
    const request = { state: json({ at }), now: 100, intervalHours: '0' };
    assert.equal(throttle(request).throttleElapsed, jsThrottle(request), json(at));
  }
});
prop('P04', 'patch output parsing finds the first valid numeric match, not the first suffix', () => {
  const output = ' 处替换已处理\n1 处替换已处理';
  const result = parse(native.piWebPatchKeeperParseOutput(json({ phase: 'output', output })));
  assert.equal(result.applied, Number(/(\d+) 处替换已处理/.exec(output)[1]));
  assert.equal(result.changed, true);
});
prop('W01', 'share URL extraction selects the first link and stops at ASCII whitespace', () => {
  const a = 'https://share.duanz.xin:1218/fixture';
  assert.equal(native.webshareExtractUrl(`prefix ${a}\tother https://share.duanz.xin:1218/second`), a);
  assert.equal(native.webshareExtractUrl('no link'), '');
});
prop('W02', 'share URL boundaries use ECMAScript whitespace including BOM', () => {
  const link = 'https://share.duanz.xin:1218/fixture';
  assert.equal(native.webshareExtractUrl(`${link}\ufefftail`), link);
});

// Evaluate the ACTUAL daemon functions, with an in-memory filesystem and virtual
// clock. main() is excluded. All I/O capabilities are explicit stubs.
function restartHarness(options = {}) {
  const file = 'plugins/d-restart/scripts/d-restart.mjs';
  const original = source(file);
  const begin = original.indexOf('const HOME =');
  const end = original.indexOf('\nmain().catch(');
  assert.ok(begin >= 0 && end > begin, 'daemon extraction markers changed');
  let clock = 1_000_000, nextId = 0, restartCount = 0, attempts = 0, scanCount = 0;
  const posts = [], accepted = [];
  const files = new Map([['/virtual/session.jsonl', `${json({ type: 'session', id: 'header' })}\n${json(user('fixture'))}\n`]]);
  const fs = {
    existsSync: (f) => files.has(f), readFileSync: (f) => { if (!files.has(f)) throw Error('ENOENT'); return files.get(f); },
    appendFileSync: (f, value) => files.set(f, (files.get(f) ?? '') + value),
    writeFileSync: (f, value) => files.set(f, String(value)),
    unlinkSync: (f) => files.delete(f), mkdirSync() {}, readdirSync: () => [],
  };
  class VirtualDate extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
  const fetch = async (url, init = {}) => {
    if (url.endsWith('/running')) {
      scanCount++;
      if (options.scanFailure && scanCount === 1) throw Error('simulated scan failure');
      return response(options.neverReady && scanCount > 1 ? 503 : 200, { runningSessionIds: ['s'], subagentsActiveSessionIds: [] });
    }
    if (init.method === 'POST') {
      attempts++;
      posts.push({ url, body: parse(init.body) });
      if (options.lostAck && attempts === 1) { accepted.push(url); throw Error('simulated lost ACK after enqueue'); }
      const status = options.postStatuses?.[attempts - 1] ?? 200;
      if (status >= 200 && status < 300) accepted.push(url);
      return response(status, { ok: status === 200 });
    }
    return response(200, { state: { isPromptRunning: true, sessionFile: '/virtual/session.jsonl' } });
  };
  function response(status, body) { return { status, ok: status >= 200 && status < 300, json: async () => body }; }
  const context = vm.createContext({ fs, path, crypto: { randomBytes: () => ({ toString: () => `id${++nextId}` }) },
    execSync: () => {
      restartCount++;
      if (options.restartFailure) throw Error('simulated restart failure');
      if (options.replaceSnapshot) files.set('/virtual/snapshot.json', json({ sessions: [{ id: 'foreign' }] }));
    },
    spawn: () => { throw Error('spawn must never be called'); },
    process: { env: { HOME: '/virtual', PI_SAFE_RESTART_STATE: '/virtual/snapshot.json', PI_SAFE_RESTART_LOG: '/virtual/log' }, stdout: { write() {} } },
    fetch, Date: VirtualDate, AbortSignal: { timeout: () => undefined },
    setTimeout: (fn, ms) => { clock += ms; queueMicrotask(fn); }, console: { log() {}, warn() {}, error() {} } });
  new vm.Script(`${original.slice(begin, end)}\nglobalThis.api={fixDanglingToolCall,deliverWithRetry,runDaemon};`, { filename: file }).runInContext(context, { timeout: 1000 });
  return { files, posts, accepted, api: context.api, restarts: () => restartCount };
}
function callsEntry(count) {
  return { type: 'message', id: 'assistant', parentId: null, message: { role: 'assistant', content: Array.from({ length: count }, (_, i) => ({ type: 'toolCall', id: `tc${i}`, name: 'fixture' })) } };
}
function fixtureRepair(count, newline = true) {
  const h = restartHarness();
  h.files.set('/virtual/session.jsonl', json(callsEntry(count)) + (newline ? '\n' : ''));
  h.api.fixDanglingToolCall('/virtual/session.jsonl');
  return h;
}
function leafChain(entries) {
  const byId = new Map(entries.map((e) => [e.id, e])), seen = new Set(), result = [];
  let entry = entries.at(-1);
  while (entry && !seen.has(entry.id)) { seen.add(entry.id); result.push(entry); entry = byId.get(entry.parentId); }
  return result.reverse();
}
prop('R01', 'session filename identity extraction agrees on ordinary POSIX paths', () => {
  for (const id of ['abc', '12345678-1234-1234-1234-123456789abc']) {
    assert.equal(native.dRestartSessionId(`/fixture/stamp_${id}.jsonl`), id);
    assert.equal(native.dRestartSessionId(`/fixture/stamp_${id}.jsonl/`), id);
  }
});
prop('R02', 'one dangling tool call gets one linked error result and repair is idempotent', () => {
  const h = fixtureRepair(1);
  const first = h.files.get('/virtual/session.jsonl');
  const entries = first.trim().split('\n').map(parse);
  assert.equal(entries.length, 2);
  assert.equal(entries[1].parentId, 'assistant');
  assert.equal(entries[1].message.toolCallId, 'tc0');
  assert.equal(entries[1].message.isError, true);
  h.api.fixDanglingToolCall('/virtual/session.jsonl');
  assert.equal(h.files.get('/virtual/session.jsonl'), first);
});
prop('R03', 'all synthetic tool results belong to the final JSONL parent chain', () => {
  const h = fixtureRepair(2);
  const entries = h.files.get('/virtual/session.jsonl').trim().split('\n').map(parse);
  assert.deepEqual(leafChain(entries).filter((e) => e.message?.role === 'toolResult').map((e) => e.message.toolCallId), ['tc0', 'tc1']);
});
prop('R04', 'repair preserves JSONL when the original last line has no newline', () => {
  const h = fixtureRepair(1, false);
  const entries = h.files.get('/virtual/session.jsonl').trim().split('\n').map(parse);
  assert.equal(entries.length, 2);
});
prop('R05', 'a partially completed tool-call batch still gets its missing result', () => {
  const h = restartHarness();
  const partial = { type: 'message', id: 'done0', parentId: 'assistant', message: { role: 'toolResult', toolCallId: 'tc0' } };
  h.files.set('/virtual/session.jsonl', [callsEntry(2), partial].map(json).join('\n') + '\n');
  h.api.fixDanglingToolCall('/virtual/session.jsonl');
  const entries = h.files.get('/virtual/session.jsonl').trim().split('\n').map(parse);
  assert.ok(entries.some((e) => e.message?.toolCallId === 'tc1'));
});
prop('R06', 'successful restore uses followUp and removes the snapshot after acknowledgment', async () => {
  const h = restartHarness({ postStatuses: [503, 503, 200] });
  await h.api.runDaemon(1234, '', 0);
  assert.equal(h.restarts(), 1);
  assert.equal(h.posts.length, 3);
  assert.equal(h.posts.at(-1).body.streamingBehavior, 'followUp');
  assert.equal(h.files.has('/virtual/snapshot.json'), false);
});
prop('R07', 'failed delivery and readiness timeout preserve the recovery snapshot', async () => {
  for (const options of [{ postStatuses: [503, 503, 503] }, { neverReady: true }]) {
    const h = restartHarness(options);
    await h.api.runDaemon(1234, '', 0);
    assert.equal(h.files.has('/virtual/snapshot.json'), true);
    if (options.neverReady) assert.equal(h.posts.length, 0);
  }
});
prop('R08', 'a failed restart cannot announce success and erase the snapshot', async () => {
  const h = restartHarness({ restartFailure: true });
  await h.api.runDaemon(1234, '', 0);
  assert.equal(h.posts.length, 0);
  assert.equal(h.files.has('/virtual/snapshot.json'), true);
});
prop('R09', 'a concurrent snapshot replacement cannot redirect the recovery owner', async () => {
  const h = restartHarness({ replaceSnapshot: true });
  await h.api.runDaemon(1234, '', 0);
  assert.ok(h.posts.every((p) => p.url.endsWith('/s')), json(h.posts));
});
prop('R10', 'protocol counterexample: lost acknowledgments permit duplicate recovery delivery', async () => {
  const h = restartHarness({ lostAck: true });
  assert.equal(await h.api.deliverWithRetry('http://virtual.invalid', 's', 'fixture'), true);
  // Executable refutation, not an exactly-once guarantee. With the current
  // server API the client cannot distinguish lost ACK from unaccepted request.
  // Removing retries instead would lose recoveries after transient failures.
  assert.equal(h.accepted.length, 2, 'counterexample requires server-side idempotency to eliminate');
  assert.equal(new Set(h.accepted.map((post) => json(post))).size, 1);
});
prop('R11', 'a failed running-session census cannot proceed to a destructive restart', async () => {
  const h = restartHarness({ scanFailure: true });
  await h.api.runDaemon(1234, '', 0);
  assert.equal(h.restarts(), 0);
});

prop('X01', 'duplicated port resolvers have identical observable traces with controlled fetches', async () => {
  const files = ['extensions/auto-name/index.ts', 'extensions/d-split/index.ts'];
  for (const outcomes of [[200, 503], [503, 200], ['throw', 200], [503, 503]]) {
    const observations = [];
    for (const file of files) {
      const input = source(file), start = input.indexOf('async function resolvePort('), end = input.indexOf('\n}', start) + 2;
      assert.ok(start >= 0 && end > start);
      const traces = [];
      const context = vm.createContext({ CANDIDATE_PORTS: ['1', '2'], AbortSignal: { timeout: (ms) => ms }, fetch: async (url, opts) => {
        traces.push([url, opts.signal]);
        const outcome = outcomes[traces.length - 1];
        if (outcome === 'throw') throw Error('fixture');
        return { ok: outcome === 200 };
      } });
      new vm.Script(`${stripTypeScriptTypes(input.slice(start, end))}\nglobalThis.call=resolvePort;`).runInContext(context);
      observations.push({ result: await context.call('fixture'), traces });
    }
    assert.deepEqual(observations[0], observations[1]);
  }
});
