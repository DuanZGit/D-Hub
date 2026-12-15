use napi_derive::napi;
use serde_json::{json, Value};

const NOTE_PREFIX: &str = "pi-web 补丁被升级冲掉 ";
const NOTE_SUFFIX: &str = " 处，已自动重放。重启 pi-web 才生效：d_restart";

#[napi(js_name = "piWebPatchKeeperParseOutput")]
pub fn pi_web_patch_keeper_parse_output(output: String) -> String {
    let request: Value = match serde_json::from_str(&output) {
        Ok(value) => value,
        Err(_) => return json!({"valid": false}).to_string(),
    };

    if request.get("phase").and_then(Value::as_str) == Some("throttle") {
        return throttle_result(&request).to_string();
    }

    let script_output = request
        .get("output")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let applied = parse_count_before(script_output, " 处替换已处理");
    let broken = parse_count_before(script_output, " 处失效");
    let compact_output = script_output.trim().replace('\n', " | ");
    let changed = applied > 0;
    let pending_note = changed.then(|| format!("{NOTE_PREFIX}{applied}{NOTE_SUFFIX}"));

    json!({
        "valid": true,
        "changed": changed,
        "applied": applied,
        "broken": broken,
        "logOutput": compact_output,
        "pendingNote": pending_note,
    })
    .to_string()
}

fn throttle_result(request: &Value) -> Value {
    let old_state = request
        .get("state")
        .and_then(Value::as_str)
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
    let old_at = old_state
        .as_ref()
        .and_then(|state| state.get("at"))
        .map(crate::js_number::number)
        .unwrap_or(0.0);
    let now = request.get("now").map(crate::js_number::number).unwrap_or(f64::NAN);
    let interval_hours: f64 = request
        .get("intervalHours")
        .and_then(Value::as_str)
        .map(|value| crate::js_number::number(&Value::String(value.to_owned())))
        .unwrap_or(6.0);
    let interval_ms = if interval_hours.is_nan() { f64::NAN } else { interval_hours.max(0.0) * 3_600_000.0 };
    let throttle_elapsed = old_state
        .as_ref()
        .map_or(true, Value::is_null)
        || now - old_at >= interval_ms;

    json!({
        "valid": true,
        "oldState": old_state,
        "throttleElapsed": throttle_elapsed,
        "stateAt": now,
    })
}

fn parse_count_before(text: &str, suffix: &str) -> u64 {
    text.match_indices(suffix)
        .find_map(|(suffix_start, _)| {
            let prefix = &text[..suffix_start];
            let digits_start = prefix
                .char_indices()
                .rev()
                .take_while(|(_, character)| character.is_ascii_digit())
                .last()
                .map(|(index, _)| index)?;
            let digits = &prefix[digits_start..];
            digits.parse().ok()
        })
        .unwrap_or(0)
}
