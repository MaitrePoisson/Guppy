// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
pub(crate) fn short_error(message: &str) -> String {
    let line = message.lines().next().unwrap_or("");
    let line = if line.is_empty() { "error" } else { line };
    line.chars().take(120).collect()
}

fn has_word_404(message: &str) -> bool {
    let bytes = message.as_bytes();
    let word = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    message.match_indices("404").any(|(i, _)| (i == 0 || !word(bytes[i - 1])) && bytes.get(i + 3).is_none_or(|b| !word(*b)))
}

pub(crate) fn is_no_release(message: &str) -> bool {
    let lower = message.to_lowercase();
    has_word_404(message) || lower.contains("cannot find channel") || lower.contains("no release") || lower.contains("could not fetch a valid release json")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_messages_are_cut_to_120_characters() {
        assert_eq!(short_error(&"\u{e9}".repeat(300)).chars().count(), 120);
        assert_eq!(short_error(""), "error");
        assert_eq!(short_error("first\nsecond"), "first");
    }

    #[test]
    fn a_number_containing_404_is_not_a_missing_release() {
        for message in ["port 14040 refused", "error 4041", "id_404x"] {
            assert!(!is_no_release(message), "{message}");
        }
    }
}
