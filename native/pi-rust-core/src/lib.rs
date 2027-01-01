mod auto_name;
mod d_live;
mod d_restart;
mod d_split;
mod d_usage;
mod d_showme;
mod goal_guard;
mod js_number;
mod js_compat;
mod pi_cmd_guard;
mod pi_web_patch_keeper;
mod skill_search;
mod skill_trigger;
mod sol_pi_stats;
mod webshare;

use napi_derive::napi;
use napi::{Env, JsString};

#[napi]
pub fn goal_guard_parse_command(args: String) -> String {
    goal_guard::parse_command(&args)
}

#[napi]
pub fn goal_guard_build_prompt(system_prompt: String, goal: String) -> String {
    goal_guard::build_prompt(&system_prompt, &goal)
}

#[napi]
pub fn auto_name_quick_name(entries_json: String, max_chars: u32) -> String {
    auto_name::quick_name(&entries_json, max_chars as usize)
}

#[napi]
pub fn auto_name_count_users(entries_json: String) -> u32 {
    auto_name::count_users(&entries_json) as u32
}

#[napi]
pub fn auto_name_similarity(a: String, b: String) -> f64 {
    auto_name::similarity(&a, &b)
}

#[napi(js_name = "skillTriggerInputStrings")]
pub fn skill_trigger_input_strings(env: Env, input_json: String) -> napi::Result<JsString> {
    env.create_string_utf16(&skill_trigger::skill_trigger_input_utf16(&input_json))
}

#[napi(js_name = "skillTriggerShouldBlock")]
pub fn skill_trigger_should_block(tool_name: String, raw_input: String, gate_off: bool, skill_already_read: bool) -> bool {
    skill_trigger::skill_trigger_should_block(&tool_name, &raw_input, gate_off, skill_already_read)
}

#[napi]
pub fn sol_pi_stats_render(input_json: String, mode: String) -> String {
    sol_pi_stats::render(&input_json, &mode)
}

#[napi(js_name = "dShowmeRoute")]
pub fn d_showme_route(query: String) -> String {
    d_showme::route(&query)
}

#[napi(js_name = "dShowmeAuditHtml")]
pub fn d_showme_audit_html(html: String) -> String {
    d_showme::audit_html(&html)
}

#[napi(js_name = "dRestartSessionId")]
pub fn d_restart_session_id(session_file: String) -> String {
    d_restart::session_id_of(&session_file)
}

#[napi(js_name = "webshareExtractUrl")]
pub fn webshare_extract_url(output: String) -> String {
    webshare::extract_url(&output)
}

#[napi(js_name = "dLiveHumanFromSeg")]
pub fn d_live_human_from_seg(input_json: String) -> String {
    d_live::human_from_seg(&input_json)
}

#[napi(js_name = "dLiveSplitLong")]
pub fn d_live_split_long(text: String, limit: u32) -> Vec<String> {
    d_live::split_long(&text, limit)
}

#[napi(js_name = "dLiveIsNoise")]
pub fn d_live_is_noise(text: String) -> bool {
    d_live::is_noise(&text)
}

#[napi(js_name = "dLiveDescribeTool")]
pub fn d_live_describe_tool(name: String, args_json: String) -> String {
    d_live::describe_tool(&name, &args_json)
}
