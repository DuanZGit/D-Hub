pub fn session_id_of(session_file: &str) -> String {
    let basename = session_file.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    let basename = basename.strip_suffix(".jsonl").unwrap_or(basename);
    let tail = basename.rsplit('_').next().unwrap_or("");
    if tail.is_empty() { basename.to_owned() } else { tail.to_owned() }
}
