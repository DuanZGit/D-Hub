use napi_derive::napi;
use serde_json::{json, Value};
use std::collections::HashMap;

fn text_ref<'a>(v: Option<&'a Value>, fallback: &'a str) -> &'a str {
    v.and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(fallback)
}
fn text(v: Option<&Value>, fallback: &str) -> String {
    text_ref(v, fallback).to_string()
}
fn finite(v: Option<&Value>) -> f64 {
    v.and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|s| s.parse().ok())))
        .filter(|n: &f64| n.is_finite()).unwrap_or(0.0)
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
fn nullish_alias<'a>(v: &'a Value, primary: &str, alias: &str) -> Option<&'a Value> {
    v.get(primary).filter(|v| !v.is_null()).or_else(|| v.get(alias))
}
fn check_finite(values: &[f64]) -> napi::Result<()> {
    if values.iter().all(|n| n.is_finite()) {
        Ok(())
    } else {
        Err(napi::Error::new(napi::Status::InvalidArg,
            "dUsageAggregateMagpie: numeric overflow in usage totals, cache rate or latency"))
    }
}

#[napi]
pub fn d_usage_parse_agy(input_json: String) -> String {
    let raw: Value = serde_json::from_str(&input_json).unwrap_or(Value::Null);
    let cmd = raw.pointer("/command/data").filter(|v| truthy(v))
        .or_else(|| raw.get("commandData")).unwrap_or(&Value::Null);
    let groups_in = cmd.get("groups").and_then(Value::as_array)
        .or_else(|| cmd.get("quotaGroups").and_then(Value::as_array));
    let mut groups = Vec::new();
    let (mut g5, mut gw, mut c5, mut cw, mut min_pct): (Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>) = (None,None,None,None,None);
    for g in groups_in.into_iter().flatten() {
        let name = text(g.get("name"), "Unknown");
        let desc = text(g.get("description"), "");
        let lowered_name = name.to_lowercase();
        let is_gemini = lowered_name.contains("gemini");
        let is_claude = lowered_name.contains("claude");
        let mut buckets = Vec::new();
        for b in g.get("buckets").and_then(Value::as_array).into_iter().flatten() {
            let bn = text(b.get("name"), "");
            let frac = nullish_alias(b, "remaining_fraction", "remainingFraction")
                .and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(0.0).clamp(0.0, 1.0);
            let pct = (frac * 1000.0).round() / 10.0;
            let w = text(b.get("window"), "").to_lowercase();
            let low = bn.to_lowercase();
            let kind = if w == "5h" || low.contains("five") || low.contains('5') { "5h" }
                else if w == "weekly" || low.contains("week") { "weekly" } else { "other" };
            let reset = nullish_alias(b, "reset_time", "resetTime").filter(|v| truthy(v)).map(|v| if let Some(s)=v.as_str(){s.to_string()}else{v.to_string()}).unwrap_or_default();
            let default_id = format!("{}-{}", if is_gemini {"gemini"} else {"claude"}, kind);
            let id = text(b.get("id"), &default_id);
            buckets.push(json!({"id":id,"name":bn,"window":kind,"remaining_fraction":(frac*1e6).round()/1e6,"remaining_pct":pct,"reset_time":reset,"is_epoch_reset":reset.starts_with("1970-01-01")}));
            min_pct = Some(min_pct.map_or(pct, |m| m.min(pct)));
            if is_gemini { if kind == "5h" {g5=Some(pct)} else if kind == "weekly" {gw=Some(pct)} }
            else if is_claude { if kind == "5h" {c5=Some(pct)} else if kind == "weekly" {cw=Some(pct)} }
        }
        buckets.sort_by_key(|b| match b["window"].as_str().unwrap_or("") {"5h"=>0,"weekly"=>1,_=>2});
        groups.push(json!({"name":name,"description":desc,"buckets":buckets}));
    }
    let now = finite(raw.get("nowSec"));
    serde_json::to_string(&json!({"available":true,"ok":true,"stale":false,"fetched_at":now.trunc(),"description":raw.get("description").and_then(Value::as_str).unwrap_or(""),"description_raw":text(cmd.get("description"),""),"groups":groups,"summary":{"gemini_5h":g5,"gemini_weekly":gw,"claude_5h":c5,"claude_weekly":cw,"min_pct":min_pct},"error":Value::Null})).unwrap_or_else(|_| "{}".into())
}

#[napi]
pub fn d_usage_aggregate_magpie(input_json: String) -> napi::Result<String> {
    let input: Value = serde_json::from_str(&input_json).unwrap_or(Value::Null);
    let day_strings: Vec<&str> = input.get("dayKeys").and_then(Value::as_array)
        .into_iter().flatten().filter_map(Value::as_str).collect();
    let today = text_ref(input.get("today"), "");
    let mut daily: HashMap<&str,[f64;6]> = day_strings.iter().map(|&d|(d,[0.0;6])).collect();
    // Borrow keys from the input; vector positions preserve JS Map insertion order.
    let mut providers: HashMap<&str,usize> = HashMap::new();
    let mut provider_stats: Vec<(&str,[f64;6])> = Vec::new();
    let mut models: HashMap<(&str,&str),usize> = HashMap::new();
    let mut model_stats: Vec<((&str,&str),[f64;2])> = Vec::new();
    let (mut tr,mut routing,mut ti,mut to,mut cr,mut cw,mut latency)=(0.0,0.0,0.0,0.0,0.0,0.0,0.0);
    let mut recent=Vec::new();
    for row in input.get("rows").and_then(Value::as_array).into_iter().flatten() {
        let day=text_ref(row.get("day"),"");
        if row.get("routing").and_then(Value::as_bool)==Some(true) {if day==today {routing+=1.0} continue}
        let i=finite(row.get("input")); let o=finite(row.get("output")); let r=finite(row.get("cacheRead")); let w=finite(row.get("cacheWrite")); let total=i+o+r+w; let ms=finite(row.get("ms"));
        if let Some(slot)=daily.get_mut(day) {slot[0]+=1.0;slot[1]+=i;slot[2]+=o;slot[3]+=r;slot[4]+=w;slot[5]+=total;}
        let p=text_ref(row.get("provider"),"unknown"); let m=text_ref(row.get("model"),"");
        if day==today {
            tr+=1.0;ti+=i;to+=o;cr+=r;cw+=w;latency+=ms;
            let index=*providers.entry(p).or_insert_with(|| {
                let index=provider_stats.len();provider_stats.push((p,[0.0;6]));index
            });
            let s=&mut provider_stats[index].1;s[0]+=1.0;s[1]+=i;s[2]+=o;s[3]+=r;s[4]+=w;s[5]+=total;
            let index=*models.entry((m,p)).or_insert_with(|| {
                let index=model_stats.len();model_stats.push(((m,p),[0.0;2]));index
            });
            let s=&mut model_stats[index].1;s[0]+=1.0;s[1]+=total;
        }
        if recent.len()<8 {recent.push(json!({"time":row.get("time").and_then(Value::as_str).unwrap_or(""),"provider":p,"model":m,"agent":text(row.get("agent"),"api"),"in":i,"out":o,"cache_read":r,"ms":ms,"status":finite(row.get("status"))}));}
    }
    let rate=|read:f64, denom:f64| if denom>0.0 {(read/denom*1000.0).round()/10.0}else{0.0};
    let total=ti+to+cr+cw;
    let denom=ti+cr+cw;
    let hit=rate(cr,denom);
    let avg_ms=if tr>0.0 {(latency/tr).round()}else{0.0};
    // Finite rows need not have representable sums. Reject overflow before JSON
    // turns Infinity/NaN into null; never invent a saturated token count.
    check_finite(&[tr,routing,ti,to,cr,cw,latency,total,denom,hit,avg_ms])?;
    for s in daily.values() {check_finite(s)?;}
    for (_,s) in &provider_stats {
        check_finite(s)?;
        let denom=s[1]+s[3]+s[4];check_finite(&[denom,rate(s[3],denom)])?;
    }
    for (_,s) in &model_stats {check_finite(s)?;}
    // Stable numeric sorts retain first encounter order on complete ties, before
    // the top-eight cut, without JSON field lookups inside the comparator.
    provider_stats.sort_by(|a,b|b.1[5].total_cmp(&a.1[5]).then(b.1[0].total_cmp(&a.1[0])));
    let bp:Vec<Value>=provider_stats.into_iter().take(8).map(|(provider,s)|json!({"provider":provider,"requests":s[0],"input":s[1],"output":s[2],"cache_read":s[3],"total":s[5],"cache_hit_rate":rate(s[3],s[1]+s[3]+s[4])})).collect();
    model_stats.sort_by(|a,b|b.1[1].total_cmp(&a.1[1]).then(b.1[0].total_cmp(&a.1[0])));
    let bm:Vec<Value>=model_stats.into_iter().take(8).map(|((model,provider),s)|json!({"model":model,"provider":provider,"requests":s[0],"total":s[1]})).collect();
    let daily7d:Vec<Value>=day_strings.iter().map(|d|{let s=daily.get(d).unwrap_or(&[0.0;6]);json!({"date":d,"label":d.get(5..).unwrap_or(""),"requests":s[0],"input":s[1],"output":s[2],"cache_read":s[3],"total":s[5]})}).collect();
    serde_json::to_string(&json!({"today":{"requests":tr,"routing_requests":routing,"input_tokens":ti,"output_tokens":to,"cache_read_tokens":cr,"cache_write_tokens":cw,"total_tokens":total,"cache_hit_rate":hit,"avg_latency_ms":avg_ms},"by_provider_today":bp,"by_model_today":bm,"daily_7d":daily7d,"recent_calls":recent}))
        .map_err(|err| napi::Error::new(napi::Status::GenericFailure,err.to_string()))
}
