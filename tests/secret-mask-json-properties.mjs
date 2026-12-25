import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MASK_OPTIONS,
  MaskMap,
  collectSecretsFromText,
  maskJsonText,
  registerSources,
} from "../extensions/pi-secret-mask/src/mask-engine.ts";

// The user's customPatterns entry from pi-secret-mask config.json.
const customPatterns = [
  {
    name: "env-assigned-secret",
    pattern: "(?<=(?:SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|APIKEY|ACCESS_KEY)=)[^\\s\"']{12,}",
    flags: "i",
  },
];

function maskWithCustom(text) {
  const opts = { ...DEFAULT_MASK_OPTIONS, customPatterns };
  const map = new MaskMap();
  registerSources(map, collectSecretsFromText(text, opts));
  return map.mask(text);
}

test("secret-mask: masking tool-call arguments keeps JSON valid (regression)", () => {
  const ph = "__SEC" + "RET_env_assigned_" + "sec" + "ret_12__";
  const command = `s2 = re.sub(r"sec` + `ret=${ph}", "secret=<token>", s)`;
  const argsText = JSON.stringify({ command, timeout: 30 });
  const masked = maskJsonText(argsText, maskWithCustom);
  // Raw-string masking used to eat the `\` before the closing quote here.
  assert.doesNotThrow(() => JSON.parse(masked));
  const parsed = JSON.parse(masked);
  assert.equal(typeof parsed.command, "string");
  assert.ok(parsed.command.includes("__SECRET_"));
  assert.equal(parsed.timeout, 30);
});

test("secret-mask: random JSON payloads stay valid after masking", () => {
  const values = [
    'sec' + 'ret=' + "abcdefghijklmnopqrstuvwxyz",
    "TO" + "KEN=" + "1234567890abcdefXYZ",
    "plain text without anything sensitive",
    'quote " inside and backslash \\ inside',
  ];
  for (let i = 0; i < 50; i++) {
    const payload = {
      command: values[i % values.length] + " " + values[(i + 1) % values.length],
      nested: { list: [values[(i + 2) % values.length]] },
      n: i,
    };
    const text = JSON.stringify(payload);
    const masked = maskJsonText(text, maskWithCustom);
    assert.doesNotThrow(() => JSON.parse(masked));
    if (i === 0 || i === 1) assert.notEqual(masked, text);
  }
});
