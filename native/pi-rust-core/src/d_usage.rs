use napi_derive::napi;
use serde_json::{json, Value};
use std::collections::HashMap;

fn text(v: Option<&Value>, fallback: &str) -> String {
    v.and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(fallback).to_string()
}
fn finite(v: Option<&Value>) -> f64 {
    v.and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|s| s.parse().ok())))
        .filter(|n: &f64| n.is_finite()).unwrap_or(0.0)
}
fn round1(n: f64) -> f64 { (n * 10.0).round() / 10.0 }

#[napi]
pub fn d_usage_parse_agy(input_json: String) -> String {
    let raw: Value = serde_json::from_str(&input_json).unwrap_or(Value::Null);
    let cmd = raw.pointer("/command/data").or_else(|| raw.get("commandData")).unwrap_or(&Value::Null);
    let groups_in = cmd.get("groups").and_then(Value::as_array)
        .or_else(|| cmd.get("quotaGroups").and_then(Value::as_array));
    let mut groups = Vec::new();
    let (mut g5, mut gw, mut c5, mut cw, mut min_pct): (Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>) = (None,None,None,None,None);
    for g in groups_in.into_iter().flatten() {
        let name = text(g.get("name"), "Unknown");
        let desc = text(g.get("description"), "");
        let mut buckets = Vec::new();
        for b in g.get("buckets").and_then(Value::as_array).into_iter().flatten() {
            let bn = text(b.get("name"), "");
            let frac = b.get("remaining_fraction").or_else(|| b.get("remainingFraction"))
                .and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(0.0).clamp(0.0, 1.0);
            let pct = round1(frac * 100.0);
            let w = text(b.get("window"), "").to_lowercase();
            let low = bn.to_lowercase();
            let kind = if w == "5h" || low.contains("five") || low.contains('5') { "5h" }
                else if w == "weekly" || low.contains("week") { "weekly" } else { "other" };
            let reset = b.get("reset_time").or_else(|| b.get("resetTime")).filter(|v| !v.is_null()).map(|v| if let Some(s)=v.as_str(){s.to_string()}else{v.to_string()}).unwrap_or_default();
            let default_id = format!("{}-{}", if name.to_lowercase().contains("gemini") {"gemini"} else {"claude"}, kind);
            let id = text(b.get("id"), &default_id);
            buckets.push(json!({"id":id,"name":bn,"window":kind,"remaining_fraction":(frac*1e6).round()/1e6,"remaining_pct":pct,"reset_time":reset,"is_epoch_reset":reset.starts_with("1970-01-01")}));
            min_pct = Some(min_pct.map_or(pct, |m| m.min(pct)));
            if name.to_lowercase().contains("gemini") { if kind == "5h" {g5=Some(pct)} else if kind == "weekly" {gw=Some(pct)} }
            else if name.to_lowercase().contains("claude") { if kind == "5h" {c5=Some(pct)} else if kind == "weekly" {cw=Some(pct)} }
        }
        buckets.sort_by_key(|b| match b["window"].as_str().unwrap_or("") {"5h"=>0,"weekly"=>1,_=>2});
        groups.push(json!({"name":name,"description":desc,"buckets":buckets}));
    }
    let now = finite(raw.get("nowSec"));
    serde_json::to_string(&json!({"available":true,"ok":true,"stale":false,"fetched_at":now.trunc(),"description":raw.get("description").and_then(Value::as_str).unwrap_or(""),"description_raw":text(cmd.get("description"),""),"groups":groups,"summary":{"gemini_5h":g5,"gemini_weekly":gw,"claude_5h":c5,"claude_weekly":cw,"min_pct":min_pct},"error":Value::Null})).unwrap_or_else(|_| "{}".into())
}

#[napi]
pub fn d_usage_aggregate_magpie(input_json: String) -> String {
    let input: Value = serde_json::from_str(&input_json).unwrap_or(Value::Null);
    let days = input.get("dayKeys").and_then(Value::as_array).cloned().unwrap_or_default();
    let day_strings: Vec<String> = days.iter().filter_map(Value::as_str).map(str::to_string).collect();
    let today = text(input.get("today"), "");
    let mut daily: HashMap<String,[f64;6]> = day_strings.iter().map(|d|(d.clone(),[0.0;6])).collect();
    let mut providers: HashMap<String,[f64;6]> = HashMap::new();
    let mut models: HashMap<(String,String),[f64;2]> = HashMap::new();
    let (mut tr,mut routing,mut ti,mut to,mut cr,mut cw,mut latency)=(0.0,0.0,0.0,0.0,0.0,0.0,0.0);
    let mut recent=Vec::new();
    for row in input.get("rows").and_then(Value::as_array).into_iter().flatten() {
        let day=text(row.get("day"),"");
        if row.get("routing").and_then(Value::as_bool)==Some(true) {if day==today {routing+=1.0} continue}
        let i=finite(row.get("input")); let o=finite(row.get("output")); let r=finite(row.get("cacheRead")); let w=finite(row.get("cacheWrite")); let total=i+o+r+w; let ms=finite(row.get("ms"));
        if let Some(slot)=daily.get_mut(&day) {slot[0]+=1.0;slot[1]+=i;slot[2]+=o;slot[3]+=r;slot[4]+=w;slot[5]+=total;}
        let p=text(row.get("provider"),"unknown"); let m=text(row.get("model"),"");
        if day==today {
            tr+=1.0;ti+=i;to+=o;cr+=r;cw+=w;latency+=ms;
            let s=providers.entry(p.clone()).or_insert([0.0;6]);s[0]+=1.0;s[1]+=i;s[2]+=o;s[3]+=r;s[4]+=w;s[5]+=total;
            let s=models.entry((m.clone(),p.clone())).or_insert([0.0;2]);s[0]+=1.0;s[1]+=total;
        }
        if recent.len()<8 {recent.push(json!({"time":row.get("time").and_then(Value::as_str).unwrap_or(""),"provider":p,"model":m,"agent":text(row.get("agent"),"api"),"in":i,"out":o,"cache_read":r,"ms":ms,"status":finite(row.get("status"))}));}
    }
    let rate=|read:f64, denom:f64| if denom>0.0 {(read/denom*1000.0).round()/10.0}else{0.0};
    let mut bp:Vec<Value>=providers.into_iter().map(|(provider,s)|json!({"provider":provider,"requests":s[0],"input":s[1],"output":s[2],"cache_read":s[3],"total":s[5],"cache_hit_rate":rate(s[3],s[1]+s[3]+s[4])})).collect();
    bp.sort_by(|a,b|finite(b.get("total")).total_cmp(&finite(a.get("total"))).then(finite(b.get("requests")).total_cmp(&finite(a.get("requests")))));bp.truncate(8);
    let mut bm:Vec<Value>=models.into_iter().map(|((model,provider),s)|json!({"model":model,"provider":provider,"requests":s[0],"total":s[1]})).collect();
    bm.sort_by(|a,b|finite(b.get("total")).total_cmp(&finite(a.get("total"))).then(finite(b.get("requests")).total_cmp(&finite(a.get("requests")))));bm.truncate(8);
    let daily7d:Vec<Value>=day_strings.iter().map(|d|{let s=daily.get(d).unwrap_or(&[0.0;6]);json!({"date":d,"label":d.get(5..).unwrap_or(""),"requests":s[0],"input":s[1],"output":s[2],"cache_read":s[3],"total":s[5]})}).collect();
    let denom=ti+cr+cw;
    serde_json::to_string(&json!({"today":{"requests":tr,"routing_requests":routing,"input_tokens":ti,"output_tokens":to,"cache_read_tokens":cr,"cache_write_tokens":cw,"total_tokens":ti+to+cr+cw,"cache_hit_rate":rate(cr,denom),"avg_latency_ms":if tr>0.0 {(latency/tr).round()}else{0.0}},"by_provider_today":bp,"by_model_today":bm,"daily_7d":daily7d,"recent_calls":recent})).unwrap_or_else(|_| "{}".into())
}
