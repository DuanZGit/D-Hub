const SHARE_PREFIX: &str = "https://share.duanz.xin:1218/";

pub fn extract_url(output: &str) -> String {
    let Some(start) = output.find(SHARE_PREFIX) else {
        return String::new();
    };
    let tail = &output[start..];
    let end = tail.find(char::is_whitespace).unwrap_or(tail.len());
    tail[..end].to_owned()
}
