//! All coordinates are original-media milliseconds. No character-count interpolation.
use crate::domain::{Cue, Segment, Token};

pub(crate) const CONTEXT_MS: u64 = 1800;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub start: u64,
    pub end: u64,
}

#[derive(Clone, Debug)]
struct Word {
    text: String,
    start: u64,
    end: u64,
    sources: Vec<String>,
    before: Option<Span>,
}

pub(crate) fn cjk(ch: char) -> bool {
    matches!(ch, '\u{3000}'..='\u{9fff}' | '\u{ac00}'..='\u{d7af}' | '\u{f900}'..='\u{faff}' | '\u{ff01}'..='\u{ff9f}')
}

fn punctuation(s: &str) -> bool {
    s.chars()
        .all(|c| c.is_ascii_punctuation() || "。，、！？…：；”’》）」』】".contains(c))
}

fn spoken(s: &str) -> bool {
    let t = s.trim();
    !t.is_empty()
        && t.chars().any(char::is_alphanumeric)
        && !(t.starts_with('[') && t.ends_with(']'))
        && !matches!(
            t.to_lowercase().as_str(),
            "(music)"
                | "(applause)"
                | "(silence)"
                | "（音乐）"
                | "（掌声）"
                | "（音楽）"
                | "（拍手）"
                | "（無音）"
                | "(音楽)"
                | "(拍手)"
                | "(無音)"
        )
}

fn words(segments: &[Segment]) -> Vec<Word> {
    let mut words: Vec<Word> = vec![];
    for segment in segments {
        if !spoken(&segment.text) {
            continue;
        }
        let joined = segment
            .tokens
            .iter()
            .map(|t| t.text.as_str())
            .collect::<String>();
        // Keep the entire segment if the engine omitted timing or a token.
        if segment.tokens.is_empty()
            || joined.trim() != segment.text.trim()
            || !segment.tokens.iter().any(|t| t.end_ms > t.start_ms)
        {
            words.push(Word {
                text: segment.text.clone(),
                start: segment.start_ms,
                end: segment.end_ms,
                sources: vec![segment.id.clone()],
                before: None,
            });
            continue;
        }
        for Token {
            text,
            start_ms,
            end_ms,
        } in &segment.tokens
        {
            if text.is_empty() {
                continue;
            }
            let first = text.chars().next().unwrap();
            let attach = words.last().is_some_and(|w| {
                !first.is_whitespace()
                    && (punctuation(text)
                        || (!cjk(first)
                            && !w.text.ends_with(cjk)
                            && w.sources.last() == Some(&segment.id)))
            });
            if attach {
                let last = words.last_mut().unwrap();
                last.text.push_str(text);
                // A punctuation timestamp frequently points at the next utterance.
                if !punctuation(text) {
                    last.end = last.end.max(*end_ms)
                }
                if last.sources.last() != Some(&segment.id) {
                    last.sources.push(segment.id.clone())
                }
            } else {
                words.push(Word {
                    text: text.clone(),
                    start: *start_ms,
                    end: *end_ms,
                    sources: vec![segment.id.clone()],
                    before: None,
                });
            }
        }
    }
    words
}

fn sentence_end(text: &str) -> bool {
    let t = text
        .trim()
        .trim_end_matches(['"', '\'', '”', '’', '）', ')', '」', '』', '】']);
    t.ends_with(['.', '!', '?', '。', '！', '？', '…'])
        && !matches!(
            t.to_ascii_lowercase().as_str(),
            "mr." | "mrs." | "dr." | "ms." | "e.g." | "i.e." | "u.s."
        )
}

fn width(text: &str) -> usize {
    text.chars().map(|c| if cjk(c) { 2 } else { 1 }).sum()
}

// Token times are approximate. A sentence-final word can land *inside*
// a detected pause. Match the whole gap to one nearby word boundary.
fn assign_gaps(words: &mut [Word], voice: &[Span]) {
    let mut from = 0;
    for pair in voice.windows(2) {
        let gap = Span {
            start: pair[0].end,
            end: pair[1].start,
        };
        if gap.end <= gap.start {
            continue;
        }
        let best = words
            .windows(2)
            .enumerate()
            .skip(from)
            .filter(|(_, w)| {
                // Approximate token clocks sometimes put the first syllable of
                // the next sentence just before the acoustic end of this one.
                let sentence = sentence_end(&w[0].text);
                (sentence || (w[0].start < gap.end && w[1].end > gap.start))
                    && w[0].end.abs_diff(gap.start) <= 1300
                    && w[1].start.abs_diff(gap.end) <= 1300
            })
            .min_by_key(|(_, w)| {
                let distance = w[0].end.abs_diff(gap.start) + w[1].start.abs_diff(gap.end);
                let cost = if sentence_end(&w[0].text) {
                    0
                } else if w[0].text.ends_with([',', '，']) {
                    660
                } else if gap.end - gap.start >= 360 {
                    1450
                } else {
                    950
                };
                distance + cost
            })
            .map(|(i, _)| i + 1);
        if let Some(i) = best {
            words[i].before = Some(gap);
            from = i;
        }
    }
}

fn clause_end(text: &str) -> bool {
    text.ends_with([',', '，', '、', ';', '；', ':', '：', '—'])
}

fn clause_start(text: &str) -> bool {
    matches!(
        text,
        "and"
            | "but"
            | "so"
            | "because"
            | "when"
            | "which"
            | "then"
            | "while"
            | "before"
            | "after"
            | "although"
            | "until"
            | "unless"
            | "if"
            | "但是"
            | "然后"
            | "然後"
            | "因为"
            | "因為"
            | "所以"
            | "如果"
            | "我们"
            | "我們"
            | "しかし"
            | "そして"
            | "それから"
            | "だから"
            | "ところが"
    )
}

fn incomplete(text: &str) -> bool {
    matches!(
        text,
        "a" | "an"
            | "the"
            | "my"
            | "your"
            | "our"
            | "this"
            | "that"
            | "with"
            | "to"
            | "at"
            | "of"
            | "for"
            | "on"
            | "by"
            | "as"
            | "from"
            | "in"
            | "we"
            | "he"
            | "she"
            | "they"
            | "i"
            | "you"
            | "will"
            | "would"
            | "can"
            | "could"
            | "的"
            | "在"
            | "和"
            | "跟"
            | "了"
            | "就"
            | "把"
            | "被"
    ) || clause_start(text)
}

fn kana(c: char) -> bool {
    matches!(c, 'ぁ'..='ゖ' | 'ァ'..='ヿ' | 'ｦ'..='ﾟ')
}

// Soft costs for long Japanese utterances without punctuation. Prefer a
// particle followed by a new phrase to the middle of a name, number or verb.
// Sentence stops and strong acoustic pauses still take precedence.
fn japanese_cost(left: &str, right: &str) -> i64 {
    let (Some(a), Some(b)) = (left.chars().last(), right.chars().next()) else {
        return 0;
    };
    let kanji = |c| matches!(c, '㐀'..='鿿' | '々');
    let katakana = |c| matches!(c,'ァ'..='ヿ' | 'ｦ'..='ﾟ');
    if "ゃゅょぁぃぅぇぉっャュョァィゥェォッー々、。！？）」』".contains(b)
        || "（「『".contains(a)
        || (katakana(a) && katakana(b))
        || (a.is_numeric()
            && (b.is_numeric() || "十百千万億兆人年月日時分秒円本件個回歳台％".contains(b)))
    {
        return 85;
    }
    if kanji(a) && kanji(b) {
        return 42;
    }
    if "をはがものにへでと".contains(b) && right.chars().count() == 1 {
        return 34;
    }
    if "はをがもへとでにて".contains(a) && (kanji(b) || katakana(b) || b.is_ascii_alphanumeric())
    {
        return -15;
    }
    if (kanji(a) || kana(a)) && kana(b) && !katakana(b) {
        return 23;
    }
    0
}

fn pause_before(word: &Word) -> u64 {
    word.before.map_or(0, |gap| gap.end - gap.start)
}

/// A short VAD gap at a decode-window edge can bisect a Japanese compound.
/// Hold at most one unstable fragment and decide before publishing either cue.
/// Published subtitles, including ones the user has edited, never move.
pub(crate) fn settle_japanese(tail: &mut Option<Cue>, cues: &mut Vec<Cue>, until: u64, hold: bool) {
    if let Some(mut prev) = tail.take() {
        if let Some(next) = cues.first_mut().filter(|next| {
            next.start_ms >= prev.end_ms
                && next.start_ms - prev.end_ms <= 350
                && next.end_ms - prev.start_ms <= 6100
                && width(&prev.text) + width(&next.text) <= 68
                && japanese_cost(&prev.text, &next.text) > 0
        }) {
            prev.text.push_str(&next.text);
            prev.end_ms = next.end_ms;
            for id in &next.source_ids {
                if !prev.source_ids.contains(id) {
                    prev.source_ids.push(id.clone())
                }
            }
            *next = prev;
        } else {
            cues.insert(0, prev);
        }
    }
    if hold
        && cues.last().is_some_and(|last| {
            until.saturating_sub(last.end_ms) <= 350
                && last.end_ms - last.start_ms < 4200
                && width(&last.text) < 55
                && !sentence_end(&last.text)
                && !clause_end(&last.text)
        })
    {
        *tail = cues.pop()
    }
}

// Look ahead to the end of a thought *before* choosing an internal cut.
// A greedy limit at the 68th column can strand the final word in a 20 ms
// subtitle. Both boundaries of a split must be supported by timing evidence.
fn boundary(words: &[Word], start: u64, limit: u64) -> usize {
    let mut n = words.len();
    let mut size = 0;
    for (i, left) in words.iter().enumerate() {
        size += width(if i == 0 {
            left.text.trim_start()
        } else {
            &left.text
        });
        let Some(right) = words.get(i + 1) else { break };
        if punctuation(right.text.trim()) || right.start <= start {
            continue;
        }
        let gap = pause_before(right);
        let duration = left.end.saturating_sub(start);
        if gap >= 680
            || (right.start.saturating_sub(left.end) >= 820 && gap > 140)
            || (sentence_end(&left.text) && (duration >= 740 || size >= 11 || gap >= 360))
        {
            n = i + 1;
            break;
        }
    }
    if n < 2 {
        return n;
    }
    let end = words
        .get(n)
        .and_then(|w| w.before)
        .map(|g| g.start)
        .unwrap_or_else(|| {
            if n == words.len() {
                limit
            } else {
                words[n - 1].end
            }
        })
        .min(limit);
    let duration = end.saturating_sub(start);
    let long = size > 68 || duration > 6100;
    let japanese = long && words[..n].iter().any(|word| word.text.contains(kana));
    let target_width = (size / 2).min(51);
    let target_ms = (duration / 2).min(4300);
    let mut columns = 0;
    let mut best = None;
    for i in 1..n {
        let left = &words[i - 1];
        let right = &words[i];
        columns += width(if i == 1 {
            left.text.trim_start()
        } else {
            &left.text
        });
        if punctuation(right.text.trim()) {
            continue;
        }
        let (a, b) = right
            .before
            .map_or((left.end.min(right.start), right.start), |g| {
                (g.start, g.end)
            });
        if a.saturating_sub(start) < 650 || end.saturating_sub(b) < 650 {
            continue;
        }
        let gap = pause_before(right);
        let pause = right.start.saturating_sub(left.end);
        let before = right.text.trim().to_ascii_lowercase();
        let after = left.text.trim().to_ascii_lowercase();
        let natural = clause_end(&left.text) || clause_start(&before);
        if !long
            && !(natural
                && columns >= 12
                && size - columns >= 8
                && (gap >= 160 || (duration >= 4700 && pause >= 240)))
        {
            continue;
        }
        // A balanced split of a long sentence can still leave its first
        // subtitle overlong. Prefer an earlier pause with similar evidence:
        // the remaining words will get another pass, the first group won't.
        let elapsed = a.saturating_sub(start);
        let mut cost = columns.abs_diff(target_width) as i64
            + (elapsed.abs_diff(target_ms) / 125) as i64
            + (elapsed.saturating_sub(6100) / 25) as i64;
        if columns > 68 {
            cost += ((columns - 68) * 4) as i64
        }
        if incomplete(&after) {
            cost += 55
        }
        if clause_end(&left.text) {
            cost -= if japanese { 65 } else { 45 }
        } else if clause_start(&before) {
            cost -= 30
        } else if japanese {
            cost += japanese_cost(&after, &before);
        } else if matches!(
            before.as_str(),
            "on" | "with" | "in" | "for" | "at" | "from" | "near" | "to"
        ) {
            cost -= 15
        }
        cost -= ((gap / 12).min(30) + (pause / 25).min(14)) as i64;
        if best.is_none_or(|(known, _)| cost < known) {
            best = Some((cost, i))
        }
    }
    best.map_or(n, |(_, i)| i)
}

fn norm(word: &Word) -> String {
    word.text
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn center(word: &Word) -> u64 {
    word.start.midpoint(word.end)
}

/// Find the end of the common phrase in the incoming window *before* discarding
/// its left context. Whisper can place the same words several hundred ms apart
/// in successive windows. The offset may go either way, so blindly cutting by
/// midpoint first would either duplicate words or lose them.
fn shared_prefix(tail: &[Word], incoming: &[Word], boundary: u64) -> Option<usize> {
    let mut best = None;
    for split in 1..=incoming.len() {
        let last = &incoming[split - 1];
        if center(last) > boundary + CONTEXT_MS {
            break;
        }
        let mut count = 0usize;
        let mut distinct = false;
        let mut tight = true;
        let mut min_delta = i64::MAX;
        let mut max_delta = i64::MIN;
        let mut difference = 0u64;
        let end_word = norm(last);
        for (left, right) in tail.iter().rev().zip(incoming[..split].iter().rev()) {
            let delta = center(right) as i64 - center(left) as i64;
            let token = norm(left);
            if delta.unsigned_abs() > 1050 || token.is_empty() || token != norm(right) {
                break;
            }
            min_delta = min_delta.min(delta);
            max_delta = max_delta.max(delta);
            if max_delta - min_delta > 580 {
                break;
            }
            difference += delta.unsigned_abs();
            tight &= left.start < right.end
                && right.start < left.end
                && left.start.abs_diff(right.start) < 390;
            distinct |= token != end_word;
            count += 1;
        }
        // A short or repetitive match must coincide acoustically. A longer,
        // varied phrase can also establish a consistent local clock offset.
        let same_interval = count >= 3
            && distinct
            && tail[tail.len() - count].start < last.end
            && incoming[split - count].start < tail[tail.len() - 1].end;
        if count == 0 || !(tight || same_interval) {
            continue;
        }
        let score = count as i64 * 300 - (difference / count as u64) as i64;
        if best.is_none_or(|(s, _)| score > s) {
            best = Some((score, split))
        }
    }
    best.map(|(_, split)| split)
}

/// Prefer boundaries supported by the acoustic detector. Clip ownership at the
/// midpoint of an artificial overlap; only compare repeated text in that area.
#[derive(Default)]
pub struct Aligner {
    tail: Vec<Word>,
    last_end: u64,
    dialogue: bool,
}

impl Aligner {
    pub(crate) fn new(dialogue: bool) -> Self {
        Self {
            dialogue,
            ..Self::default()
        }
    }

    pub fn compose(
        &mut self,
        segments: &[Segment],
        voice: &[Span],
        owned: Span,
        overlap: bool,
    ) -> Vec<Cue> {
        if voice.is_empty() || owned.end <= owned.start {
            return vec![];
        }
        // An edge token inside a short, uninterrupted acoustic span may
        // have a poor time estimate. Use the same tolerance as assign_gaps
        // there. Never extend that extra tolerance across a real pause.
        let snap = |time: u64, edge: u64, span: Span| {
            let delta = time.abs_diff(edge);
            delta < 950
                || (self.dialogue
                    && span.start < time
                    && time < span.end
                    && span.end - span.start <= 6000
                    && delta <= 1300)
        };
        let final_voice = *voice.last().unwrap();
        let mut items = words(segments);
        items.retain(|w| {
            center(w) < owned.end
                || (w.start == owned.end
                    && w.end == owned.end
                    && voice.last().unwrap().end <= owned.end)
        });
        let shared = if overlap && voice[0].start < owned.start && voice[0].end > owned.start {
            shared_prefix(&self.tail, &items, owned.start)
        } else {
            None
        };
        if let Some(split) = shared {
            items.drain(..split);
            if let Some(first) = items.first_mut() {
                if first.start.abs_diff(owned.start) < 1050 && self.last_end == owned.start {
                    first.start = owned.start;
                }
            }
        } else {
            items.retain(|w| center(w) >= owned.start);
        }
        self.tail = items
            .iter()
            .filter(|w| w.end + CONTEXT_MS + 400 >= owned.end)
            .cloned()
            .collect();
        assign_gaps(&mut items, voice);
        let mut result: Vec<Cue> = Vec::new();
        let mut rest = items.as_slice();
        let mut previous: Option<&Word> = None;
        while !rest.is_empty() {
            let anchor = rest[0]
                .before
                .map_or(rest[0].start, |gap| gap.end)
                .max(owned.start)
                .max(self.last_end)
                .max(voice[0].start);
            let n = boundary(rest, anchor, owned.end.min(voice.last().unwrap().end));
            let (group, remaining) = rest.split_at(n);
            let first = &group[0];
            let last = &group[n - 1];
            let mut text = String::new();
            let mut ids = vec![];
            for w in group {
                if text.ends_with(|c: char| c.is_ascii_alphanumeric() || ".!?".contains(c))
                    && w.text.starts_with(|c: char| c.is_ascii_alphanumeric())
                {
                    text.push(' ')
                }
                text.push_str(&w.text);
                for source in &w.sources {
                    if !ids.contains(source) {
                        ids.push(source.clone())
                    }
                }
            }
            let mut start = first.start;
            let mut end = last.end;
            if let Some(gap) = first.before {
                start = gap.end;
            } else if previous.is_none() && snap(start, voice[0].start, voice[0]) {
                start = voice[0].start;
            }
            if let Some(next) = remaining.first() {
                if let Some(gap) = next.before {
                    end = gap.start
                } else {
                    end = end.min(next.start)
                }
            } else if snap(end, final_voice.end, final_voice) {
                end = final_voice.end;
            }
            start = start
                .max(owned.start)
                .max(self.last_end)
                .max(voice[0].start);
            end = end.min(owned.end).min(voice.last().unwrap().end);
            if end > start && spoken(&text) {
                let mut cue = Cue::new(start, end, text.trim().to_string());
                cue.source_ids = ids;
                result.push(cue);
                self.last_end = end;
            } else if spoken(&text) {
                if let Some(prev) = result.last_mut() {
                    prev.text.push_str(&text);
                    for source in ids {
                        if !prev.source_ids.contains(&source) {
                            prev.source_ids.push(source)
                        }
                    }
                }
            }
            previous = Some(last);
            rest = remaining;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn segment(tokens: &[(u64, u64, &str)]) -> Segment {
        Segment {
            id: "s".into(),
            start_ms: tokens[0].0,
            end_ms: tokens.last().unwrap().1,
            text: tokens.iter().map(|t| t.2).collect(),
            tokens: tokens
                .iter()
                .map(|&(a, b, s)| Token {
                    start_ms: a,
                    end_ms: b,
                    text: s.to_string(),
                })
                .collect(),
        }
    }
    #[test]
    fn joins_a_split_japanese_word_at_window_edge_without_crossing_silence() {
        let mut tail = None;
        let mut first = Cue::new(0, 1100, "諸国との外".into());
        first.source_ids.push("a".into());
        let mut second = Cue::new(1250, 3300, "交関係を築く。".into());
        second.source_ids.push("b".into());
        let mut cues = vec![first.clone()];
        settle_japanese(&mut tail, &mut cues, 1130, true);
        assert!(cues.is_empty());
        cues.push(second.clone());
        settle_japanese(&mut tail, &mut cues, 3300, true);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].text, "諸国との外交関係を築く。");
        assert_eq!(cues[0].source_ids, ["a", "b"]);
        assert_eq!((cues[0].start_ms, cues[0].end_ms), (0, 3300));
        assert!(tail.is_none());
        tail = Some(first.clone());
        second.start_ms = 2000;
        let mut separate = vec![second.clone()];
        settle_japanese(&mut tail, &mut separate, 3300, false);
        assert_eq!(separate, [first, second]);
    }
    #[test]
    fn japanese_compounds_stay_together_between_pauses() {
        let tokens = [
            "観光客は",
            "美しい",
            "日本",
            "の",
            "自然",
            "と",
            "伝",
            "統",
            "的な",
            "文化を",
            "楽しんで",
            "います。",
        ];
        let timed: Vec<_> = tokens
            .iter()
            .enumerate()
            .map(|(i, word)| (i as u64 * 600, (i + 1) as u64 * 600, *word))
            .collect();
        let items = words(&[segment(&timed)]);
        assert_eq!(boundary(&items, 0, 7200), 6);
        assert!(japanese_cost("駅", "は") > 0);
        assert!(japanese_cost("インター", "ネット") > 0);
        assert!(japanese_cost("33", "万人") > 0);
        assert!(sentence_end("「おはよう。」"));
        assert!(!spoken("（音楽）"));
    }
    #[test]
    fn prefers_an_earlier_pause_to_an_overlong_first_subtitle() {
        let mut items = words(&[segment(&[
            (0, 2700, " Check the camera angle,"),
            (3300, 6400, " it starts beside the right window,"),
            (6900, 10000, " then it moves toward the front door,"),
            (10400, 13100, " as the light begins to fade."),
        ])]);
        assign_gaps(
            &mut items,
            &[
                Span {
                    start: 0,
                    end: 2880,
                },
                Span {
                    start: 3240,
                    end: 6560,
                },
                Span {
                    start: 6920,
                    end: 10200,
                },
                Span {
                    start: 10370,
                    end: 13100,
                },
            ],
        );
        assert_eq!(boundary(&items, 0, 13100), 1);
    }

    #[test]
    fn isolated_dialogue_keeps_an_audible_tail_with_early_token_timing() {
        let raw = segment(&[(610, 1310, " The"), (1310, 2720, " answer.")]);
        let window = Span {
            start: 0,
            end: 5000,
        };
        let end_at = |end, enhanced| {
            Aligner::new(enhanced).compose(
                std::slice::from_ref(&raw),
                &[Span { start: 540, end }],
                window,
                false,
            )[0]
            .end_ms
        };
        assert_eq!(end_at(3670, false), 2720);
        assert_eq!(end_at(3670, true), 3670);
        assert_eq!(end_at(3840, true), 3840);
        assert_eq!(end_at(4500, true), 2720);
        let with_pause = |start| {
            Aligner::new(true)
                .compose(
                    std::slice::from_ref(&raw),
                    &[
                        Span {
                            start: 540,
                            end: 1800,
                        },
                        Span { start, end: 3670 },
                    ],
                    window,
                    false,
                )
                .last()
                .unwrap()
                .end_ms
        };
        assert_eq!(with_pause(2260), 3670);
        assert_eq!(with_pause(2840), 2720);
    }

    #[test]
    fn preserves_real_repetition_and_silence() {
        let speech = [
            Span {
                start: 3200,
                end: 4800,
            },
            Span {
                start: 6500,
                end: 8000,
            },
        ];
        let raw = segment(&[
            (3080, 3850, "准备"),
            (3850, 4900, "好了"),
            (4900, 5400, "吗？"),
            (6580, 7450, "准备"),
            (7450, 7980, "好了吗？"),
        ]);
        let cues = Aligner::default().compose(
            &[raw],
            &speech,
            Span {
                start: 0,
                end: 9000,
            },
            false,
        );
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].text, cues[1].text);
        assert_eq!(
            (
                cues[0].start_ms,
                cues[0].end_ms,
                cues[1].start_ms,
                cues[1].end_ms
            ),
            (3200, 4800, 6500, 8000)
        );
    }
    #[test]
    fn delayed_last_word_still_belongs_to_its_sentence() {
        let raw = segment(&[
            (6850, 7000, " The"),
            (7000, 7420, " leaves"),
            (8080, 8400, " did"),
            (8400, 8770, " the"),
            (9280, 9770, " rest."),
            (10880, 11020, " Just"),
            (11190, 11540, " look."),
        ]);
        let spans = [
            Span {
                start: 6770,
                end: 8880,
            },
            Span {
                start: 10070,
                end: 11800,
            },
        ];
        let cues = Aligner::default().compose(
            &[raw],
            &spans,
            Span {
                start: 0,
                end: 12000,
            },
            false,
        );
        assert_eq!(cues[0].text, "The leaves did the rest.");
        assert_eq!(cues[0].end_ms, 8880);
        assert_eq!(cues[1].start_ms, 10070);
    }
    #[test]
    fn chooses_a_phrase_break_instead_of_stranding_the_last_word() {
        let raw = segment(&[
            (0, 960, " Could you please bring"),
            (960, 1920, " the train ticket"),
            (1920, 2720, " to the school"),
            (2720, 3060, " before"),
            (3060, 3430, " you go"),
            (3490, 3720, " home?"),
        ]);
        let span = Span {
            start: 0,
            end: 3510,
        };
        let window = Span {
            start: 0,
            end: 3900,
        };
        let cues = Aligner::default().compose(&[raw], &[span], window, false);
        assert_eq!(cues.len(), 2);
        assert!(cues.iter().all(|c| c.end_ms - c.start_ms >= 650));
        assert_eq!(cues[1].text, "before you go home?");
    }

    #[test]
    fn uses_the_gap_even_if_the_next_syllable_lands_just_before_it() {
        let raw = segment(&[
            (39825, 42910, "如果你看到地图，"),
            (42910, 44245, "请帮我带回来。"),
            (45155, 45155, "你"),
            (45235, 45385, "还"),
            (45455, 45845, "记得"),
            (45845, 48495, "这条路吗？"),
        ]);
        let spans = [
            Span {
                start: 39825,
                end: 45195,
            },
            Span {
                start: 45905,
                end: 48495,
            },
        ];
        let cues = Aligner::default().compose(
            &[raw],
            &spans,
            Span {
                start: 39000,
                end: 48850,
            },
            false,
        );
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].end_ms, 45195);
        assert_eq!(cues[1].start_ms, 45905);
        assert_eq!(cues[1].text, "你还记得这条路吗？");
    }

    #[test]
    fn keeps_final_word_with_zero_length_at_file_end() {
        let raw = segment(&[(100, 800, " Let's go"), (1300, 1300, " home!")]);
        let span = Span {
            start: 100,
            end: 1300,
        };
        let cues = Aligner::default().compose(&[raw], &[span], span, false);
        assert_eq!(cues[0].text, "Let's go home!");
        assert_eq!(cues[0].end_ms, 1300);
    }

    #[test]
    fn no_guess_for_untimed_long_text() {
        let mut raw=segment(&[(500,19800,"Some things cannot be split without evidence. Even a very long sentence needs real timestamps.")]);
        raw.tokens.clear();
        let span = Span {
            start: 500,
            end: 19800,
        };
        let cues = Aligner::default().compose(&[raw], &[span], span, false);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].end_ms, 19800);
    }
    #[test]
    fn does_not_cut_english_inside_a_word() {
        let raw = segment(&[
            (0, 225, " Let"),
            (225, 460, "'s"),
            (480, 900, " start"),
            (900, 930, "."),
            (980, 1300, " Then"),
            (1300, 1600, " go"),
            (1650, 1790, "!"),
        ]);
        let span = Span {
            start: 0,
            end: 1800,
        };
        let cues = Aligner::default().compose(&[raw], &[span], span, false);
        assert_eq!(
            cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(),
            ["Let's start.", "Then go!"]
        );
    }
    #[test]
    fn matches_shifted_context_before_discarding_words_on_either_side() {
        for offset in [600, -600] {
            let mut aligner = Aligner::default();
            let first = segment(&[
                (2000, 2300, " people"),
                (2300, 2500, " who"),
                (2500, 2700, " work"),
                (2700, 2900, " there"),
                (2900, 3100, " still"),
                (3100, 3500, " remember"),
            ]);
            let mut next = segment(&[
                (2000, 2300, " people"),
                (2300, 2500, " who"),
                (2500, 2700, " work"),
                (2700, 2900, " there"),
                (2900, 3100, " still"),
                (3100, 3500, " remember"),
                (3500, 3800, " my"),
                (3800, 4200, " name."),
            ]);
            for token in &mut next.tokens {
                token.start_ms = token.start_ms.saturating_add_signed(offset);
                token.end_ms = token.end_ms.saturating_add_signed(offset);
            }
            let voice = [Span {
                start: 1200,
                end: 5000,
            }];
            let a = aligner.compose(
                &[first],
                &voice,
                Span {
                    start: 0,
                    end: 3050,
                },
                false,
            );
            let b = aligner.compose(
                &[next],
                &voice,
                Span {
                    start: 3050,
                    end: 5000,
                },
                true,
            );
            assert_eq!(a[0].text, "people who work there still");
            assert_eq!(b[0].text, "remember my name.");
            assert!(a[0].end_ms <= b[0].start_ms);
        }
    }

    #[test]
    fn does_not_merge_two_consecutive_three_word_phrases() {
        let before = words(&[segment(&[
            (1100, 1300, " Here"),
            (1300, 1500, " we"),
            (1500, 1730, " go!"),
        ])]);
        let after = words(&[segment(&[
            (1900, 2100, " Here"),
            (2100, 2300, " we"),
            (2300, 2530, " go!"),
        ])]);
        assert_eq!(shared_prefix(&before, &after, 1800), None);
    }

    #[test]
    fn keeps_a_genuine_repeat_when_the_audio_intervals_differ() {
        let mut aligner = Aligner::default();
        let voice = [Span {
            start: 500,
            end: 3400,
        }];
        aligner.compose(
            &[segment(&[(1100, 1450, " Go"), (1450, 1840, " now!")])],
            &voice,
            Span {
                start: 0,
                end: 1900,
            },
            false,
        );
        let b = aligner.compose(
            &[segment(&[(1950, 2220, " Go"), (2220, 2620, " now!")])],
            &voice,
            Span {
                start: 1900,
                end: 3400,
            },
            true,
        );
        assert_eq!(b[0].text, "Go now!");
    }

    #[test]
    fn only_deduplicates_in_the_overlap_using_both_clocks_and_text() {
        let mut a = Aligner::default();
        let voice = [Span {
            start: 1500,
            end: 3500,
        }];
        let one = a.compose(
            &[segment(&[(1500, 1700, " Start"), (1720, 2150, " now.")])],
            &voice,
            Span {
                start: 0,
                end: 2000,
            },
            false,
        );
        let two = a.compose(
            &[segment(&[(1860, 2210, " now."), (2450, 3100, " Now.")])],
            &voice,
            Span {
                start: 2000,
                end: 3500,
            },
            true,
        );
        assert_eq!(one[0].text, "Start now.");
        assert_eq!(two[0].text, "Now.");
    }
}
