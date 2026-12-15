use crate::js_compat::Json;
use napi_derive::napi;
use serde_json::Value;
use std::cmp::Ordering;

const W_NAME: f64 = 8.0;
const W_DESC: f64 = 1.5;
const TOP_DESC_HITS: usize = 4;

fn string_field<'a>(skill: &'a Value, field: &str) -> &'a str {
    skill.get(field).and_then(Value::as_str).unwrap_or("")
}

fn push_unique(terms: &mut Vec<String>, term: String) {
    if !terms.iter().any(|existing| existing == &term) {
        terms.push(term);
    }
}

fn ascii_term_char(character: char) -> bool {
    character.is_ascii_alphanumeric() || matches!(character, '_' | '-')
}

fn is_cjk_unified(character: char) -> bool {
    ('\u{4e00}'..='\u{9fff}').contains(&character)
}

/// Match the TypeScript queryTerms function: ASCII words of length >= 3,
/// followed by 2-grams from runs of CJK Unified Ideographs.
fn query_terms(query: &str) -> Vec<String> {
    let lowered = query.to_lowercase();
    let mut terms = Vec::new();
    let mut ascii_run = String::new();

    let flush_ascii = |run: &mut String, terms: &mut Vec<String>| {
        if run.chars().count() >= 3 {
            push_unique(terms, std::mem::take(run));
        } else {
            run.clear();
        }
    };

    for character in lowered.chars() {
        if ascii_term_char(character) {
            ascii_run.push(character);
        } else {
            flush_ascii(&mut ascii_run, &mut terms);
        }
    }
    flush_ascii(&mut ascii_run, &mut terms);

    let mut cjk_run = Vec::new();
    let flush_cjk = |run: &mut Vec<char>, terms: &mut Vec<String>| {
        for pair in run.windows(2) {
            push_unique(terms, pair.iter().collect());
        }
        run.clear();
    };

    for character in query.chars() {
        if is_cjk_unified(character) {
            cjk_run.push(character);
        } else {
            flush_cjk(&mut cjk_run, &mut terms);
        }
    }
    flush_cjk(&mut cjk_run, &mut terms);

    terms
}

struct PreparedSkill {
    name: String,
    description_length: usize,
    // (query term index, hit in name). A description hit is stored only when
    // the name did not match, preserving the original scoring precedence.
    hits: Vec<(usize, bool)>,
}

fn prepare_skills(json: &Json, skills: &[Value], terms: &[String]) -> (Vec<PreparedSkill>, Vec<usize>) {
    let mut frequencies = vec![0; terms.len()];
    let prepared = skills.iter().map(|skill| {
        let name = string_field(skill, "name").to_lowercase();
        let raw_description = string_field(skill, "description");
        let description = raw_description.to_lowercase();
        let mut hits = Vec::new();
        for (index, term) in terms.iter().enumerate() {
            let in_name = json.contains(&name, term);
            if in_name || json.contains(&description, term) {
                frequencies[index] += 1;
                hits.push((index, in_name));
            }
        }
        PreparedSkill {
            name,
            description_length: json.utf16_len(raw_description),
            hits,
        }
    }).collect();
    (prepared, frequencies)
}

fn inverse_document_frequency(df: usize, total: usize) -> f64 {
    (1.0 + total as f64 / (1.0 + df as f64)).ln()
}

fn length_penalty(description_length: usize, average_length: f64) -> f64 {
    let k1 = 1.2;
    let b = 0.75;
    let document_length = description_length.max(1) as f64;
    let average = average_length.max(1.0);
    (k1 + 1.0) / (k1 * (1.0 - b + b * document_length / average) + 1.0)
}

fn score_skill(
    json: &Json,
    skill: &PreparedSkill,
    raw_lowered: &str,
    idfs: &[f64],
    average_length: f64,
) -> f64 {
    let name = &skill.name;
    let mut score = 0.0;

    if !raw_lowered.is_empty() && json.equals(name, raw_lowered) {
        score += 40.0;
    } else if !raw_lowered.is_empty() && json.contains(name, raw_lowered) {
        score += 15.0;
    }

    let mut description_hits = Vec::new();
    for &(index, in_name) in &skill.hits {
        if in_name {
            score += W_NAME * idfs[index];
        } else {
            description_hits.push(idfs[index]);
        }
    }

    description_hits.sort_by(|a, b| b.partial_cmp(a).unwrap_or(Ordering::Equal));
    let description_score: f64 = description_hits.into_iter().take(TOP_DESC_HITS).sum();
    score += W_DESC
        * length_penalty(skill.description_length, average_length)
        * description_score;
    score
}

/// Rank the normalized skill records supplied by the TypeScript scanner.
/// The returned JSON is the selected skill object array, preserving every field
/// needed by the existing formatter (name, mode, description, path, source).
#[napi]
pub fn skill_search_rank(skills_json: String, query: String, limit: u32) -> String {
    let Ok(json) = Json::parse(&skills_json) else { return "[]".to_owned(); };
    let Some(skills) = json.value.as_array() else { return "[]".to_owned(); };
    if skills.is_empty() {
        return "[]".to_owned();
    }

    let terms = query_terms(&query);
    if terms.is_empty() {
        return "[]".to_owned();
    }

    let (prepared, frequencies) = prepare_skills(&json, skills, &terms);
    let idfs: Vec<f64> = frequencies
        .iter()
        .map(|df| inverse_document_frequency(*df, skills.len()))
        .collect();
    let average_length = prepared
        .iter()
        .map(|skill| skill.description_length as f64)
        .sum::<f64>()
        / skills.len() as f64;
    let raw_lowered = query.to_lowercase();

    let mut ranked: Vec<(usize, f64)> = prepared
        .iter()
        .enumerate()
        .map(|(index, skill)| (index, score_skill(&json, skill, &raw_lowered, &idfs, average_length)))
        .filter(|(_, score)| *score > 0.0)
        .collect();
    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
    ranked.truncate(limit as usize);

    let selected: Vec<&Value> = ranked.iter().map(|(index, _)| &skills[*index]).collect();
    json.restore_json(serde_json::to_string(&selected).unwrap_or_else(|_| "[]".to_owned()))
}
