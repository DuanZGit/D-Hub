#!/usr/bin/env node
// Deterministic semantic/property checks. No time thresholds or machine-speed assertions.
// node tests/performance-properties.mjs --baseline /tmp/dhub-optimization-baseline
import assert from 'node:assert/strict';
import { comparable, defaultCandidate, loadCore, makeAgy, makeCases, makeSkills, makeUsage } from '../scripts/bench-rust-core.mjs';

const opts = { candidate: defaultCandidate, baseline: undefined };
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  assert.ok(['--candidate', '--baseline'].includes(key) && process.argv[i + 1], `Invalid option: ${key}`);
  opts[key.slice(2)] = process.argv[++i];
}
const candidate = loadCore(opts.candidate);
const baseline = opts.baseline ? loadCore(opts.baseline) : null;
const core = candidate.core;
let checks = 0;
function call(method, ...args) {
  const result = core[method](...args);
  if (baseline) assert.deepStrictEqual(comparable(method, result), comparable(method, baseline.core[method](...args)),
    `${method}: baseline output changed for ${JSON.stringify(args).slice(0, 200)}`);
  checks++;
  return result;
}
let seed = 0x5f4fae;
function random(n) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; }
const pick = (values) => values[random(values.length)];

// Equality may normalize pre-existing HashMap tie order, but must reject a
// reordered non-tie. Keep this check independent of the Rust implementation.
const usageComparison = (rows) => comparable('dUsageAggregateMagpie', JSON.stringify({
  by_provider_today: rows, by_model_today: [],
}));
const tieA = { provider: 'a', total: 2, requests: 1 };
const tieB = { provider: 'b', total: 2, requests: 1 };
const lower = { provider: 'c', total: 1, requests: 1 };
assert.deepStrictEqual(usageComparison([tieA, tieB, lower]), usageComparison([tieB, tieA, lower]));
assert.notDeepStrictEqual(usageComparison([tieA, lower]), usageComparison([lower, tieA]));

// Check each rule, priorities, the exact pipe exemption, quotes and Unicode
// whitespace. Comparing the complete JSON also protects the why/alt messages.
const guardCases = [
  ['systemctl --user restart pi-web.service', '直接重启 pi-web'],
  ['systemctl stop other pi-web', '直接重启 pi-web'],
  ['sudo systemctl cat other', 'systemctl cat'],
  ['systemctl show app -p Environment', 'systemctl show Environment'],
  ['systemctl show app --property=EnvironmentFiles', null],
  ['systemctl show app --property=EnvironmentFiles; systemctl show app -p Environment', 'systemctl show Environment'],
  ['env', '裸 env / printenv'], ['sudo printenv', '裸 env / printenv'],
  ['printenv | cut -d= -f1', null], ['env | head -1', null],
  ['env | sort', null], ['env | uniq', null], ['env | awk 1', null],
  ['env | wc -l', null], ['env | cat', '裸 env / printenv'],
  ['printenv API_TOKEN', 'printenv 指定敏感变量'],
  ['printenv api_token', 'printenv 指定敏感变量'],
  ['printenv TOKEN | head -1', 'printenv 指定敏感变量'],
  ['cat .env', 'cat 密钥文件'], ['cat ~/.ssh/id_ed25519', 'cat 密钥文件'],
  ['cat secrets.json', 'cat 密钥文件'], ['cat /tmp/cert.pem', 'cat 密钥文件'],
  ['head /proc/123/environ', '读 /proc/*/environ'],
  ['grep -z /proc', 'grep 全环境'],
  ['cat /proc/self/environ; systemctl cat app', 'systemctl cat'],
  ['printf "systemctl cat app"', null], ["echo 'printenv TOKEN'", null],
  ['bash -c "systemctl restart pi-web"', null],
  ['echo "😀 \\" quote"; env', '裸 env / printenv'],
  ['systemctl show app -p EnvironmentFiles; env | cut -d= -f1', null],
];
for (const [command, expected] of guardCases) {
  const value = call('piCmdGuardCheck', command);
  assert.equal(value ? JSON.parse(value).name : null, expected, command);
}
const whitespace = [' ', '\t', '\n', '\r', '\u00a0', '\u1680', '\u2003', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'];
for (const ws of whitespace) {
  assert.equal(call('piCmdGuardCheck', `env${ws}|${ws}cut -d= -f1`), '');
  assert.equal(JSON.parse(call('piCmdGuardCheck', `systemctl${ws}cat app`)).name, 'systemctl cat');
}
for (let i = 0; i < 1000; i++) {
  const [command] = pick(guardCases);
  call('piCmdGuardCheck', `${pick(['', 'echo harmless; ', '(', 'sudo '])}${command}${pick(['', '\n', '; git status', ' | head -1'])}`);
}
assert.equal(call('piCmdGuardCheck', 'echo ' + 'ordinary text '.repeat(10000)), '');

function rankReference(skills, query, limit) {
  const terms = [...new Set([
    ...(query.toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? []),
    ...(query.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap((run) => Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))),
  ])];
  if (!skills.length || !terms.length) return [];
  const str = (skill, field) => typeof skill?.[field] === 'string' ? skill[field] : '';
  const lowered = skills.map((skill) => ({ name: str(skill, 'name').toLowerCase(), desc: str(skill, 'description').toLowerCase() }));
  const weights = terms.map((term) => Math.log(1 + skills.length / (1 + lowered.filter((s) => s.name.includes(term) || s.desc.includes(term)).length)));
  const average = skills.reduce((sum, s) => sum + str(s, 'description').length, 0) / skills.length;
  return skills.map((skill, index) => {
    const { name, desc } = lowered[index];
    const raw = query.toLowerCase();
    let score = raw && name === raw ? 40 : raw && name.includes(raw) ? 15 : 0;
    const hits = [];
    terms.forEach((term, i) => {
      if (name.includes(term)) score += 8 * weights[i];
      else if (desc.includes(term)) hits.push(weights[i]);
    });
    const penalty = 2.2 / (1.2 * (1 - 0.75 + 0.75 * Math.max(1, str(skill, 'description').length) / Math.max(1, average)) + 1);
    score += 1.5 * penalty * hits.sort((a, b) => b - a).slice(0, 4).reduce((a, b) => a + b, 0);
    return { skill, score };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.skill);
}
for (let i = 0; i < 180; i++) {
  const skills = makeSkills(1 + random(100));
  // Preserve stable ties, unknown/mistyped fields and the full returned records.
  skills.push({ name: 'code-rust', description: 'code review', extra: { retained: true } }, { name: 'code-rust', description: 'code review', extra: 2 });
  if (i % 3 === 0) skills.push(null, 17, { name: 42, description: false });
  const query = pick(['code', 'rust review', '设计页面', 'code CODE code', '自动部署审查代码生成视频', '', 'ab', '😀设计', 'İSTANBUL', 'unmatched']);
  const limit = random(35);
  const result = JSON.parse(call('skillSearchRank', JSON.stringify(skills), query, limit));
  assert.deepStrictEqual(result, rankReference(skills, query, limit), `ranking reference case ${i}`);
}
for (const malformed of ['', '{', '{}', 'null', '42']) assert.equal(call('skillSearchRank', malformed, 'code', 8), '[]');

function jsString(value) {
  if (Array.isArray(value)) return value.map((item) => item == null ? '' : jsString(item)).join(',');
  if (value && typeof value === 'object') return '[object Object]';
  return String(value);
}
function plainText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((p) => p?.type === 'text').map((p) => p.text == null ? '' : jsString(p.text)).filter(Boolean).join(' ');
}
function userText(entry) { return entry?.type === 'message' && entry.message?.role === 'user' ? plainText(entry.message.content) : ''; }
function quickReference(entries, limit) {
  for (const entry of entries) {
    const text = userText(entry);
    if (!text.trim()) continue;
    const raw = text.replace(/\[Image:[^\]]*\]/g, ' ').replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw || raw.startsWith('/') && raw.length < 12) continue;
    if (raw.length <= limit) return raw;
    // Preserve the baseline's from_utf16_lossy behavior at a split surrogate.
    const prefix = raw.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '\uFFFD');
    return prefix.trimEnd() + '…';
  }
  return '';
}
const contentCases = ['', ' \t\n ', '/help', '/long-command-with-args', '[Image: a]', '```code```', '😀中英文 hello',
  '[Image: incomplete', '```incomplete', [{ type: 'image' }],
  [{ type: 'text', text: 0 }, { type: 'text', text: false }, { type: 'text', text: ['a', null, ['b', 'c']] }],
  [{ type: 'text', text: ' hello ' }, { type: 'text', text: {} }]];
for (let i = 0; i < 200; i++) {
  const entries = Array.from({ length: random(30) }, () => ({ type: pick(['message', 'custom']),
    message: { role: pick(['user', 'assistant', 'toolResult']), content: pick(contentCases) } }));
  const limit = random(30);
  const json = JSON.stringify(entries);
  assert.equal(call('autoNameCountUsers', json), entries.filter((entry) => userText(entry).trim()).length);
  assert.equal(call('autoNameQuickName', json, limit), quickReference(entries, limit));
}
for (const json of ['', '{', '{}', 'null']) {
  assert.equal(call('autoNameCountUsers', json), 0);
  assert.equal(call('autoNameQuickName', json, 24), '');
}
for (let i = 0; i < 200; i++) {
  const title = () => Array.from({ length: random(45) }, () => pick(['a', 'B', '中', '文', '😀', ' ', '-', '\u0301'])).join('');
  const a = title(), b = title();
  const value = call('autoNameSimilarity', a, b);
  assert.ok(value >= 0 && value <= 1);
  assert.equal(value, call('autoNameSimilarity', b, a), 'similarity symmetry');
}
// Repeated bigrams must retain their multiplicity.
assert.equal(call('autoNameSimilarity', 'aaaa', 'aaab'), 2 / 3);
assert.equal(call('autoNameSimilarity', '', ''), 0);

for (let i = 0; i < 90; i++) {
  const usage = makeUsage(random(250));
  for (const row of usage.rows) {
    if (random(7) === 0) row.input = String(random(10000));
    if (random(7) === 0) row.cacheRead = null;
    if (random(7) === 0) row.provider = '';
  }
  const value = JSON.parse(call('dUsageAggregateMagpie', JSON.stringify(usage)));
  const todayRows = usage.rows.filter((r) => r.day === usage.today && !r.routing);
  assert.equal(value.today.requests, todayRows.length);
  assert.equal(value.today.routing_requests, usage.rows.filter((r) => r.day === usage.today && r.routing).length);
  assert.equal(value.today.input_tokens, todayRows.reduce((sum, r) => sum + Number(r.input), 0));
  assert.equal(value.today.total_tokens, value.today.input_tokens + value.today.output_tokens + value.today.cache_read_tokens + value.today.cache_write_tokens);
  assert.equal(value.recent_calls.length, Math.min(8, usage.rows.filter((r) => !r.routing).length));
}
const agy = makeAgy();
const parsedAgy = JSON.parse(call('dUsageParseAgy', JSON.stringify(agy)));
assert.equal(parsedAgy.summary.gemini_weekly, 25);
assert.equal(parsedAgy.summary.min_pct, 25);
for (const payload of [null, {}, { commandData: { groups: [{ name: 'Gemini Claude', buckets: [{ remainingFraction: 2, name: '5', resetTime: '1970-01-01' }, { remaining_fraction: -1 }] }] } }]) {
  call('dUsageParseAgy', JSON.stringify(payload));
  call('dUsageAggregateMagpie', JSON.stringify(payload));
}
for (const item of makeCases().filter((item) => item.scope === 'native')) call(item.method, ...item.args);
console.log(`Passed ${checks} deterministic calls: guard rules, ranking reference/stability, naming/UTF-16, similarity and usage totals.`);
console.log(baseline ? 'Baseline equivalence passed (usage tie ordering normalized).' : 'No baseline supplied: differential comparison was not run.');
if (baseline && candidate.artifact.binaries[0].sha256 === baseline.artifact.binaries[0].sha256) {
  console.log('IDENTICAL BINARY: these checks validate the harness/baseline, not the optimized Rust source.');
}
