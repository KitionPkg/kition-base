//! Where a line of East Asian text may end: the marks no line starts or ends with, and the sides of a
//! quotation mark. Each kit breaks its lines its own way (words, hyphens, what a file asks for) and takes
//! from here what is the same in all of them:
//!
//! - a kit that has the Unicode line-break opportunities (UAX #14) of a whole text adjusts them with
//!   [`keep_marks`] and [`part_quotes`];
//! - one that goes from character to character asks [`between`].

/// East Asian characters a line may not start with: closing brackets and quotes, the ideographic comma
/// and full stop, fullwidth and halfwidth punctuation, the middle dot, the fullwidth tilde, iteration and
/// sound marks.
const NO_START: &str = "、。，．・：；？！～゛゜ヽヾゝゞ々〻〉》」』】〕〗〙〛〞〟）］｝｠｡｣､･ﾞﾟ％￠";

/// East Asian characters a line may not end with: opening brackets and quotes, currency signs.
const NO_END: &str = "〈《「『【〔〖〘〚〝（［｛｟｢＄￡￥";

/// Half-width marks a line may not end with: opening brackets and quotes, currency signs.
const NO_END_HALF_WIDTH: &str = "([{“‘$£¥₩";

/// Half-width marks and symbols a line of East Asian text may not start with, whatever comes before them
/// (UAX #14 keeps the closing marks and `/` from it; `/` may start one after a space). Nor does it with a
/// dash, which is a mark of two of them there.
const NO_START_HALF_WIDTH: &str = "%>…·—―";

/// What a closing quotation mark keeps on its line besides [`NO_START`] and [`NO_START_HALF_WIDTH`].
const NO_START_AFTER_QUOTE: &str = "”’—·.,!?)]}:; \u{3000}";

/// Marks UAX #14 keeps from the start of a line, for text that is looked at without it.
const NO_START_ALONE: &str = ",.;:!?)]}”’ー〜℃℉°‰′″¢";

/// Whether `c` is East Asian text: CJK ideographs, kana, bopomofo, CJK punctuation, and
/// fullwidth/halfwidth forms (not spaces, not combining sound marks, not Hangul, whose words are parted
/// by spaces).
pub fn is_east_asian(c: char) -> bool {
    matches!(c as u32,
        0x2E80..=0x2FFF          // radicals, ideographic description
        | 0x3001..=0x303F        // CJK symbols and punctuation (not the ideographic space)
        | 0x3040..=0x3098        // hiragana
        | 0x309B..=0x30FF        // sound marks, katakana
        | 0x3100..=0x312F        // bopomofo
        | 0x3190..=0x31FF        // kanbun, CJK strokes, katakana extensions
        | 0x3400..=0x4DBF        // CJK extension A
        | 0x4E00..=0x9FFF        // CJK unified ideographs
        | 0xF900..=0xFAFF        // compatibility ideographs
        | 0xFE30..=0xFE4F        // CJK compatibility forms
        | 0xFF01..=0xFFEF        // fullwidth and halfwidth forms
        | 0x20000..=0x3FFFF) // supplementary ideographs
}

/// Whether no line starts with `c`: a closing mark, or another that belongs to what stands before it.
pub fn starts_no_line(c: char) -> bool {
    NO_START.contains(c) || NO_START_HALF_WIDTH.contains(c) || NO_START_ALONE.contains(c)
}

/// Whether no line ends with `c`: an opening mark, or a currency sign.
pub fn ends_no_line(c: char) -> bool {
    NO_END.contains(c) || NO_END_HALF_WIDTH.contains(c)
}

/// Whether a line may end between `a` and `b`, which no space parts: beside an East Asian character (or a
/// syllable of Hangul or Yi), but not before a mark no line starts with nor after one no line ends
/// with.
pub fn between(a: char, b: char) -> bool {
    let alone = |c: char| {
        is_east_asian(c) || matches!(c as u32, 0x3000 | 0x3130..=0x318F | 0x3200..=0x33FF | 0xA000..=0xA4CF | 0xA960..=0xA97F | 0xAC00..=0xD7FF)
    };
    (alone(a) || alone(b)) && !starts_no_line(b) && !ends_no_line(a)
}

fn next_char(text: &str, i: usize) -> Option<char> {
    text.get(i..).and_then(|t| t.chars().next())
}

fn prev_char(text: &str, i: usize) -> Option<char> {
    text.get(..i).and_then(|t| t.chars().next_back())
}

/// Takes from `breaks` (byte offsets into `text` where a line may start) those that part a mark from
/// the text it belongs to. What may not end a line holds on to what comes after the spaces behind it
/// too. Text with no East Asian characters keeps the Unicode rules for its half-width closing marks.
pub fn keep_marks(text: &str, breaks: &mut Vec<usize>) {
    let held = |i: usize| {
        let Some(t) = text.get(..i).map(|t| t.trim_end_matches(' ')) else { return false };
        let mut back = t.chars().rev();
        let Some(c) = back.next() else { return false };
        // „Wort“ ends with the mark others open with: one right after a word or its full stop closes.
        let closes = matches!(c, '“' | '‘') && back.next().is_some_and(|b| !b.is_whitespace() && !is_east_asian(b) && !NO_END_HALF_WIDTH.contains(b));
        !closes && ends_no_line(c)
    };
    breaks.retain(|&i| !next_char(text, i).is_some_and(|c| NO_START.contains(c)) && !held(i));
    if text.chars().any(is_east_asian) {
        breaks.retain(|&i| !next_char(text, i).is_some_and(|c| NO_START_HALF_WIDTH.contains(c)));
        // A middle dot keeps the names it joins on one line.
        let joined = |i: usize| text.get(..i).and_then(|t| t.strip_suffix('·')).and_then(|t| t.chars().next_back()).is_some_and(is_east_asian);
        breaks.retain(|&i| !joined(i));
    }
}

/// Adds to `breaks` the places beside the quotation marks of text with East Asian characters. UAX #14
/// keeps those marks with the text on both sides, not knowing which way they face. Here a line may start
/// at an opening one and after a closing one, except between two opening or two closing marks and inside
/// a Latin word (an apostrophe). What is added may be there already and is not in order.
pub fn part_quotes(text: &str, breaks: &mut Vec<usize>) {
    if !text.chars().any(is_east_asian) {
        return;
    }
    let (opens, closes) = (|c: char| matches!(c, '“' | '‘'), |c: char| matches!(c, '”' | '’'));
    breaks.extend(text.char_indices().skip(1).map(|(i, _)| i).filter(|&i| {
        let (Some(before), Some(after)) = (prev_char(text, i), next_char(text, i)) else { return false };
        let next = text.get(i..).and_then(|t| t.chars().nth(1));
        let last = text.get(..i).and_then(|t| t.chars().rev().nth(1));
        let latin = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric());
        let in_word = opens(after) && latin(Some(before)) && latin(next) || closes(before) && latin(last) && latin(Some(after));
        !in_word
            && (opens(after) && !opens(before) && !NO_END.contains(before) && !"([{".contains(before)
                || closes(before) && !NO_START.contains(after) && !NO_START_HALF_WIDTH.contains(after) && !NO_START_AFTER_QUOTE.contains(after))
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The pieces of `text` between the places where a line may end.
    fn pieces(text: &str) -> Vec<String> {
        let mut out = vec![String::new()];
        let mut before = None;
        for c in text.chars() {
            if before.is_some_and(|before| between(before, c)) {
                out.push(String::new());
            }
            out.last_mut().unwrap().push(c);
            before = Some(c);
        }
        out
    }

    /// `breaks` of `text` after both rules, as the text from each to the next.
    fn adjusted(text: &str, every: bool) -> Vec<&str> {
        let mut breaks: Vec<usize> = text.char_indices().skip(1).map(|(i, _)| i).filter(|_| every).collect();
        keep_marks(text, &mut breaks);
        part_quotes(text, &mut breaks);
        parts(text, breaks)
    }

    /// `text` parted at `breaks`.
    fn parts(text: &str, mut breaks: Vec<usize>) -> Vec<&str> {
        breaks.sort_unstable();
        breaks.dedup();
        breaks.push(text.len());
        let mut from = 0;
        breaks.into_iter().map(|i| text.get(std::mem::replace(&mut from, i)..i).unwrap()).collect()
    }

    #[test]
    fn a_line_ends_between_east_asian_characters_and_not_beside_their_marks() {
        assert_eq!(pieces("\u{4e00}\u{4e8c}，\u{4e09}（\u{56db}）\u{4e94}"), ["\u{4e00}", "\u{4e8c}，", "\u{4e09}", "（\u{56db}）", "\u{4e94}"]);
        // A Latin word stays whole, with the marks that close or open it.
        assert_eq!(pieces("\u{4e00}word,\u{4e8c}(a b)\u{4e09}"), ["\u{4e00}", "word,", "\u{4e8c}", "(a b)", "\u{4e09}"]);
        assert_eq!(pieces("5%\u{4e00}“\u{4e8c}”……\u{4e09}々"), ["5%", "\u{4e00}", "“\u{4e8c}”……", "\u{4e09}々"]);
        assert_eq!(pieces("\u{ac00}\u{b098}\u{3002}\u{b2e4}"), ["\u{ac00}", "\u{b098}\u{3002}", "\u{b2e4}"]);
        assert_eq!(pieces("\u{a000}\u{a001}\u{3002}"), ["\u{a000}", "\u{a001}\u{3002}"]);
        assert_eq!(pieces("plain words, no more"), ["plain words, no more"]);
    }

    #[test]
    fn a_mark_stays_with_the_text_it_belongs_to() {
        assert_eq!(adjusted("\u{4e00}（\u{4e8c}）。\u{4e09}", true), ["\u{4e00}", "（\u{4e8c}）。", "\u{4e09}"]);
        // What may not end a line holds on over the spaces after it; a middle dot joins two names.
        assert_eq!(adjusted("\u{4e00}¥ 5", true), ["\u{4e00}", "¥ 5"]);
        assert_eq!(adjusted("\u{4e00}·\u{4e8c}\u{4e09}", true), ["\u{4e00}·\u{4e8c}", "\u{4e09}"]);
        // Text with no East Asian characters keeps the Unicode rules: `%` starts a line there.
        assert_eq!(adjusted("a%", true), ["a", "%"]);
    }

    #[test]
    fn a_dash_and_a_wave_stay_with_what_stands_before_them() {
        for mark in ["～", "——", "―", "……", "·"] {
            let text = format!("\u{4e00}\u{4e8c}{mark}\u{4e09}\u{56db}");
            // A middle dot holds on to what follows it as well.
            let expected = if mark == "·" {
                vec!["\u{4e00}".to_owned(), "\u{4e8c}·\u{4e09}".to_owned(), "\u{56db}".to_owned()]
            } else {
                vec!["\u{4e00}".to_owned(), format!("\u{4e8c}{mark}"), "\u{4e09}".to_owned(), "\u{56db}".to_owned()]
            };
            let mut breaks: Vec<usize> = text.char_indices().skip(1).map(|(i, _)| i).collect();
            keep_marks(&text, &mut breaks);
            assert_eq!(parts(&text, breaks), expected, "{mark}");
        }
        assert_eq!(pieces("10～20\u{5143}"), ["10～", "20", "\u{5143}"]);
        assert_eq!(pieces("\u{4e00}——\u{4e8c}"), ["\u{4e00}——", "\u{4e8c}"]);
    }

    #[test]
    fn a_line_starts_at_an_opening_quotation_mark_and_after_a_closing_one() {
        assert_eq!(adjusted("\u{4e00}“\u{4e8c}”\u{4e09}", false), ["\u{4e00}", "“\u{4e8c}”", "\u{4e09}"]);
        assert_eq!(adjusted("\u{4e00}“‘\u{4e8c}’”。\u{4e09}", false), ["\u{4e00}", "“‘\u{4e8c}’”。\u{4e09}"]);
        // An apostrophe is inside its word, and Latin text has the Unicode rules.
        assert_eq!(adjusted("\u{4e00}don’t", false), ["\u{4e00}don’t"]);
        assert_eq!(adjusted("say “so” now", false), ["say “so” now"]);
    }
}
