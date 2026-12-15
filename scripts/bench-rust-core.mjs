#!/usr/bin/env node
// Run after the coordinated build; this script never builds or modifies binaries.
// node scripts/bench-rust-core.mjs --baseline /tmp/dhub-optimization-baseline
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const defaultCandidate = join(repoRoot, 'native/pi-rust-core');
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function loadCore(path = defaultCandidate) {
  const absolute = resolve(path);
  const entry = statSync(absolute).isDirectory() ? join(absolute, 'index.js') : absolute;
  const core = require(entry);
  const module = require.cache[require.resolve(entry)];
  const binaries = entry.endsWith('.node') ? [entry]
    : (module?.children ?? []).map((child) => child.filename).filter((file) => file.endsWith('.node'));
  assert.ok(binaries.length, `Cannot identify the loaded native binary: ${entry}`);
  return {
    core,
    artifact: {
      entry: realpathSync(entry),
      entrySha256: sha256(readFileSync(entry)),
      binaries: binaries.map((path) => ({ path: realpathSync(path), sha256: sha256(readFileSync(path)) })),
    },
  };
}

// HashMaps in the pre-optimization usage module already randomize equal-score
// provider/model ordering. Normalize only those ties, preserving all other order.
export function comparable(method, result) {
  if (method === 'piCmdGuardCheck') return result ? JSON.parse(result) : '';
  if (method === 'skillSearchRank' || method === 'dUsageParseAgy') return JSON.parse(result);
  if (method !== 'dUsageAggregateMagpie') return result;
  const value = JSON.parse(result);
  for (const field of ['by_provider_today', 'by_model_today']) {
    const rows = value[field];
    for (let start = 0; start < rows.length;) {
      let end = start + 1;
      while (end < rows.length && rows[end].total === rows[start].total
        && rows[end].requests === rows[start].requests) end++;
      const tied = rows.slice(start, end).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
      rows.splice(start, end - start, ...tied);
      start = end;
    }
  }
  return value;
}

export function makeSkills(count) {
  const themes = ['code review rust', '设计页面 landing design', 'video image render', 'deploy server logs'];
  return Array.from({ length: count }, (_, i) => ({
    name: `skill-${i}-${themes[i % themes.length].split(' ')[0]}`,
    description: `${themes[i % themes.length]} ${'工具 documentation workflow '.repeat(4 + i % 9)}`,
    mode: i % 3 ? 'auto' : 'explicit', path: `/fixture/skills/${i}/SKILL.md`, source: 'fixture',
  }));
}

export function makeEntries(count) {
  return Array.from({ length: count }, (_, i) => ({
    type: 'message', id: `entry-${i}`,
    message: { role: i % 5 === 0 ? 'user' : 'assistant', content: i % 5 === 0
      ? [{ type: 'image', data: 'fixture' }, { type: 'text', text: '优化 Rust 搜索性能 [Image: local] ```js\nconst x = 1;\n``` 并验证输出' }]
      : `Assistant output ${'fixture '.repeat(40)}` },
  }));
}

export function makeUsage(count) {
  const today = '2026-12-15';
  return { today, dayKeys: ['2026-12-13', '2026-12-14', today], rows: Array.from({ length: count }, (_, i) => ({
    day: i % 7 === 0 ? '2026-12-14' : today, time: '12:34:56', routing: i % 13 === 0,
    input: 1000 + i, output: 70 + i % 17, cacheRead: i % 3 ? 4096 : 0, cacheWrite: i % 5 ? 0 : 512,
    ms: 100 + i % 900, provider: `provider-${i % 3}`, model: `model-${i % 3}`,
    agent: 'fixture', status: 200,
  })) };
}

export function makeAgy() {
  return { nowSec: 1797307200, description: 'fixture', command: { data: { description: 'raw', groups: [
    { name: 'Gemini', buckets: [{ name: 'five hour', remaining_fraction: 0.7289 }, { name: 'weekly', remaining_fraction: 0.25 }] },
    { name: 'Claude', buckets: [{ name: 'five hour', remaining_fraction: 0.5 }, { name: 'weekly', remaining_fraction: 0.9 }] },
  ] } } };
}

export function makeCases() {
  const cases = [];
  function add(id, method, args, pipeline) {
    cases.push({ id: `native/${id}`, scope: 'native', method, args, run: (core) => core[method](...args) });
    if (pipeline) cases.push({ id: `caller-boundary/${id}`, scope: 'caller-boundary', method,
      args, run: (core) => pipeline(core) });
  }
  for (const [id, command] of [
    ['guard-safe', 'git status --short'],
    ['guard-quoted', 'printf "%s" "systemctl restart pi-web"'],
    ['guard-env-pipe', 'printenv | cut -d= -f1'],
    ['guard-env-block', 'printenv'],
    ['guard-systemctl-block', 'sudo systemctl --user restart pi-web.service'],
  ]) {
    add(id, 'piCmdGuardCheck', [command], (core) => {
      const result = core.piCmdGuardCheck(command);
      if (!result) return undefined;
      const rule = JSON.parse(result);
      return { block: true, reason: `[cmd-guard] 已拦下「${rule.name}」：${rule.why}。\n改用：${rule.alt}` };
    });
  }
  for (const count of [80, 800]) {
    const skills = makeSkills(count);
    for (const [label, query] of [
      ['short', 'rust code review 设计页面'],
      ['long', 'rust code review 设计页面 landing design video image render deploy server logs 工具文档 workflow documentation 优化搜索性能 自动部署审查代码生成视频'],
    ]) add(`search-${count}-${label}`, 'skillSearchRank', [JSON.stringify(skills), query, 8],
      (core) => JSON.parse(core.skillSearchRank(JSON.stringify(skills), query, 8)));
  }
  for (const count of [20, 1000]) {
    const entries = makeEntries(count);
    add(`name-count-${count}`, 'autoNameCountUsers', [JSON.stringify(entries)],
      (core) => core.autoNameCountUsers(JSON.stringify(entries)));
    add(`name-quick-${count}`, 'autoNameQuickName', [JSON.stringify(entries), 24],
      (core) => core.autoNameQuickName(JSON.stringify(entries), 24));
  }
  add('name-similarity', 'autoNameSimilarity', ['优化 Rust 搜索性能与调用', 'Rust 搜索优化性能与调用验证']);
  const agy = makeAgy();
  add('usage-agy', 'dUsageParseAgy', [JSON.stringify(agy)],
    (core) => JSON.parse(core.dUsageParseAgy(JSON.stringify(agy))));
  for (const count of [100, 5000]) {
    const usage = makeUsage(count);
    add(`usage-magpie-${count}`, 'dUsageAggregateMagpie', [JSON.stringify(usage)],
      (core) => JSON.parse(core.dUsageAggregateMagpie(JSON.stringify(usage))));
  }
  // A deterministic mix of the complete measured caller boundaries. This is a
  // synthetic CPU workload, not a measurement of the Pi app, disk, network or LLM.
  const boundaries = cases.filter((item) => item.scope === 'caller-boundary');
  cases.push({ id: 'mixed-boundary/all', scope: 'mixed-boundary',
    run: (core) => boundaries.map((item) => item.run(core)) });
  return cases;
}

let sink = 0;
function timed(run, iterations) {
  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    const result = run();
    sink = (sink + (typeof result === 'string' ? result.length : typeof result === 'number' ? result : 1)) | 0;
  }
  return performance.now() - start;
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function options(argv) {
  const opts = { candidate: defaultCandidate, rounds: 9, warmup: 3, targetMs: 15, filter: '', json: false };
  const flags = { '--baseline': 'baseline', '--candidate': 'candidate', '--rounds': 'rounds', '--warmup': 'warmup', '--target-ms': 'targetMs', '--filter': 'filter' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') { opts.json = true; continue; }
    if (arg === '--help') {
      console.log('node scripts/bench-rust-core.mjs [--baseline DIR] [--candidate DIR|FILE.node] [--rounds 9] [--warmup 3] [--target-ms 15] [--filter TEXT] [--json]');
      process.exit(0);
    }
    assert.ok(flags[arg] && i + 1 < argv.length, `Invalid option: ${arg}`);
    opts[flags[arg]] = argv[++i];
  }
  for (const key of ['rounds', 'warmup', 'targetMs']) opts[key] = Number(opts[key]);
  assert.ok(Number.isInteger(opts.rounds) && opts.rounds >= 3 && opts.rounds % 2 === 1, '--rounds must be an odd integer >= 3');
  assert.ok(Number.isInteger(opts.warmup) && opts.warmup >= 1, '--warmup must be >= 1');
  assert.ok(Number.isFinite(opts.targetMs) && opts.targetMs > 0, '--target-ms must be > 0');
  return opts;
}

export function main(argv = process.argv.slice(2)) {
  const opts = options(argv);
  const candidate = loadCore(opts.candidate);
  const baseline = opts.baseline ? loadCore(opts.baseline) : null;
  const identicalBinary = baseline ? JSON.stringify(candidate.artifact.binaries.map((b) => b.sha256))
    === JSON.stringify(baseline.artifact.binaries.map((b) => b.sha256)) : null;
  const cases = makeCases().filter((item) => item.id.includes(opts.filter));
  assert.ok(cases.length, `No benchmark matches: ${opts.filter}`);
  const results = [];
  for (const item of cases) {
    const runCandidate = () => item.run(candidate.core);
    const runBaseline = baseline ? () => item.run(baseline.core) : null;
    // Check native JSON structures before timing even for caller-boundary cases.
    if (baseline) {
      const checks = item.method ? [item] : makeCases().filter((test) => test.scope === 'native');
      for (const test of checks) assert.deepStrictEqual(
        comparable(test.method, candidate.core[test.method](...test.args)),
        comparable(test.method, baseline.core[test.method](...test.args)), `${item.id}: output changed`);
    }
    runCandidate();
    if (runBaseline) runBaseline();
    const calibrate = (run) => {
      let iterations = 1;
      while (timed(run, iterations) < opts.targetMs && iterations < 65536) iterations *= 2;
      return iterations;
    };
    // Calibrate each side independently: a 100x faster candidate still needs a
    // long enough timed batch, rather than inheriting the slow baseline's count.
    const candidateIterations = calibrate(runCandidate);
    const baselineIterations = runBaseline ? calibrate(runBaseline) : null;
    for (let i = 0; i < opts.warmup; i++) {
      timed(runCandidate, candidateIterations);
      if (runBaseline) timed(runBaseline, baselineIterations);
    }
    const current = [], previous = [];
    for (let round = 0; round < opts.rounds; round++) {
      // Alternate order to distribute CPU frequency, GC and thermal effects.
      const measure = () => current.push(timed(runCandidate, candidateIterations) * 1000 / candidateIterations);
      const measureBaseline = () => previous.push(timed(runBaseline, baselineIterations) * 1000 / baselineIterations);
      if (runBaseline && round % 2 === 0) measureBaseline();
      measure();
      if (runBaseline && round % 2 === 1) measureBaseline();
    }
    const candidateUs = median(current), baselineUs = baseline ? median(previous) : null;
    results.push({ id: item.id, scope: item.scope, candidateIterations, baselineIterations,
      candidateUs, baselineUs, speedup: baseline ? baselineUs / candidateUs : null,
      candidateSamplesUs: current, baselineSamplesUs: previous });
  }
  const report = { node: process.version, platform: `${process.platform}-${process.arch}`,
    cpu: cpus()[0]?.model, settings: opts, candidate: candidate.artifact, baseline: baseline?.artifact ?? null,
    identicalBinary, outputEquality: baseline ? 'passed (usage tie ordering normalized)' : 'not compared',
    scope: 'Native CPU calls and caller serialization boundaries only; mixed-boundary is synthetic, not application latency.',
    results, sink };
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(report.scope);
    console.log(`Node ${report.node}; ${report.cpu}; ${opts.rounds} rounds, ${opts.warmup} warmups; median us/call`);
    if (identicalBinary) console.log('IDENTICAL BINARY: baseline self-comparison; no optimization speedup has been measured.');
    console.log('case\tbaseline us\tcandidate us\tspeedup');
    for (const row of results) console.log(`${row.id}\t${row.baselineUs?.toFixed(3) ?? '-'}\t${row.candidateUs.toFixed(3)}\t${row.speedup?.toFixed(2) ?? '-'}x`);
    console.log(`Output equality: ${report.outputEquality}`);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
