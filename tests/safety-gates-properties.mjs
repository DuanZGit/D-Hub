import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const patchGate = join(root, "scripts", "patch-gate.mjs");

async function loadCmdGuard() {
  const context = vm.createContext({ console });
  const nativeCalls = [];
  const nativeModule = new vm.SyntheticModule(["piCmdGuardCheck"], function () {
    this.setExport("piCmdGuardCheck", (command) => {
      nativeCalls.push(command);
      return command.includes("systemctl cat")
        ? JSON.stringify({ name: "rust-secret-rule", why: "secret", alt: "none" })
        : "";
    });
  }, { context, identifier: "@duanz/pi-rust-core" });
  const source = fs.readFileSync(join(root, "extensions", "pi-cmd-guard", "index.ts"), "utf8");
  const module = new vm.SourceTextModule(stripTypeScriptTypes(source), {
    context,
    identifier: "pi-cmd-guard-index",
  });
  await module.link(async (specifier) => {
    if (specifier === "@duanz/pi-rust-core") return nativeModule;
    throw new Error(`unexpected dependency ${specifier}`);
  });
  await module.evaluate();
  return { check: module.namespace.piCmdGuardCheck, nativeCalls };
}

test("safety-gate: pi-cmd-guard redirects bare publish/patch commands", async () => {
  const { check, nativeCalls } = await loadCmdGuard();
  for (const command of [
    "npm publish --access public",
    "cd ~/projects/D-Hub && npm publish",
    "sudo npm publish",
    "python3 ~/.pi/agent/.cn-patches/apply.py",
    "python3 -u /tmp/.cn-patches/apply.py --check",
    "cd /x && ~/.pi/agent/.cn-patches/apply.py --check",
  ]) {
    const reason = check(command);
    assert.notEqual(reason, "", `should block: ${command}`);
    const parsed = JSON.parse(reason);
    assert.equal(typeof parsed.name, "string");
    assert.equal(typeof parsed.why, "string");
    assert.match(parsed.alt, /publish-all|patch-gate/);
  }
  for (const command of [
    "echo \"npm publish\"",
    "cat ~/.pi/agent/.cn-patches/apply.py",
    "node ~/projects/D-Hub/scripts/publish-all.mjs --check",
    "node ~/projects/D-Hub/scripts/patch-gate.mjs --check",
    "d-restart",
    "git status",
  ]) {
    assert.equal(check(command), "", `should allow: ${command}`);
  }
  assert.equal(check('bash -c "npm publish"'), "");
  const rustReason = check("systemctl cat /etc/secret");
  assert.match(rustReason, /rust-secret-rule/);
  assert.ok(nativeCalls.includes("systemctl cat /etc/secret"));
});

function makeFixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "dhub-patch-gate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const patchDir = join(dir, "patches");
  const stateDir = join(dir, "state");
  fs.mkdirSync(patchDir, { recursive: true });
  const a = join(patchDir, "a.txt");
  const b = join(patchDir, "b.txt");
  fs.writeFileSync(a, "old-a");
  fs.writeFileSync(b, "old-b");
  fs.writeFileSync(join(patchDir, "patches.json"), JSON.stringify({
    patches: [{ file: a, old: "old-a", new: "new-a" }],
    inline: [{ file: b, source: "x" }],
    copies: [],
  }));
  fs.writeFileSync(join(patchDir, "apply.py"), `#!/usr/bin/env python3
import pathlib, sys
root = pathlib.Path.cwd()
if "--check" in sys.argv:
    print("检查完成：1 处替换待处理，0 处已是中文，0 处失效")
    sys.exit(0)
if (root / "fail_mode").exists():
    (root / "a.txt").write_text("broken-a")
    print("0 处替换已处理\\n1 处失效")
    sys.exit(1)
(root / "a.txt").write_text("new-a")
print("1 处替换已处理\\n0 处失效")
`);
  return { dir, patchDir, stateDir, a, b };
}

function runGate(fixture, ...args) {
  return spawnSync(process.execPath, [
    patchGate,
    ...args,
    "--patch-dir", fixture.patchDir,
    "--state-dir", fixture.stateDir,
  ], { encoding: "utf8", timeout: 20_000 });
}

test("safety-gate: patch-gate --check and --apply-only", (t) => {
  const fixture = makeFixture(t);
  const checked = runGate(fixture, "--check");
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(fs.readFileSync(fixture.a, "utf8"), "old-a");

  const applied = runGate(fixture, "--apply-only");
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /1 处替换已处理/);
  assert.equal(fs.readFileSync(fixture.a, "utf8"), "new-a");
  assert.equal(fs.readFileSync(fixture.b, "utf8"), "old-b");
});

test("safety-gate: patch-gate restores snapshot when apply fails", (t) => {
  const fixture = makeFixture(t);
  fs.writeFileSync(join(fixture.patchDir, "fail_mode"), "1");
  const applied = runGate(fixture, "--apply-only");
  assert.equal(applied.status, 1);
  assert.match(applied.stdout + applied.stderr, /apply\.py|失效/);
  assert.equal(fs.readFileSync(fixture.a, "utf8"), "old-a");
  assert.equal(fs.readFileSync(fixture.b, "utf8"), "old-b");
});

test("safety-gate: patch-gate rejects unknown flags", () => {
  const result = spawnSync(process.execPath, [patchGate, "--definitely-unknown"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.equal(result.status, 2);
});
