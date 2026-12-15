const SHARE_PREFIX: &str = "https://share.duanz.xin:1218/";

pub fn extract_url(output: &str) -> String {
    for (start, _) in output.match_indices(SHARE_PREFIX) {
        let tail = &output[start..];
        let end = tail.find(crate::js_number::whitespace).unwrap_or(tail.len());
        if end > SHARE_PREFIX.len() { return tail[..end].to_owned(); }
    }
    String::new()
}
