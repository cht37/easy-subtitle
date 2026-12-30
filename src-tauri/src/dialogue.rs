//! Extra processing for dialogue. Work in the original sample clock, without
//! cutting out pauses or modifying the movie's audio or the playback path.
use crate::{
    alignment::{cjk, Span},
    domain::Segment,
};
use std::borrow::Cow;

/// A fixed audio window may end in the middle of a conversation. Keep a
/// short text history across real pauses, but never prime the model with
/// words from a shared audio overlap or a different language.
#[derive(Default)]
pub(crate) struct DialogueContext {
    text: String,
    until: Option<u64>,
}

impl DialogueContext {
    pub fn prompt(&mut self, start: u64, known_language: bool) -> &str {
        if !known_language
            || self
                .until
                .is_none_or(|end| start < end || start - end > 700)
        {
            self.text.clear();
        }
        &self.text
    }

    pub fn remember(&mut self, end: u64, segments: &[Segment], confirmed: bool) {
        if !confirmed || segments.is_empty() {
            self.text.clear();
            self.until = None;
            return;
        }
        self.until = Some(end);
        for s in segments {
            if !self.text.is_empty() {
                self.text.push(' ');
            }
            self.text.push_str(s.text.trim());
        }
        let keep = self
            .text
            .ceil_char_boundary(self.text.len().saturating_sub(240));
        self.text.drain(..keep);
    }
}

/// Keep the original small/CPU path stable. Raise long quiet passages only.
pub(crate) fn lift_quiet(pcm: &[u8]) -> Cow<'_, [u8]> {
    lift(pcm, 100, 4, 2048, 64.0, 20)
}

/// Preserve syllable-to-background contrast across whole phrases. A short
/// fast gain ramp alone can turn continuous background into false speech.
pub(crate) fn lift_scene(pcm: &[u8]) -> Cow<'_, [u8]> {
    lift(pcm, 100, 16, 16384, 5.0, 1)
}

/// A separate fast envelope catches a soft aside between loud voices.
pub(crate) fn lift_dialogue(pcm: &[u8]) -> Cow<'_, [u8]> {
    lift(pcm, 40, 6, 2048, 96.0, 1)
}

/// Symmetric look-ahead and interpolated gains avoid clipping, steps and
/// changes to the sample clock. The pipeline may reuse the original tail.
fn lift(
    pcm: &[u8],
    frame_ms: usize,
    radius: usize,
    target: u16,
    cap: f32,
    sustain: usize,
) -> Cow<'_, [u8]> {
    let frame = frame_ms * 32;
    let peaks: Vec<u16> = pcm
        .chunks(frame)
        .map(|chunk| {
            chunk
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| i16::from_le_bytes(*pair).unsigned_abs())
                .max()
                .unwrap_or(0)
        })
        .collect();
    if peaks.is_empty()
        || !peaks
            .windows(sustain.min(peaks.len()))
            .any(|run| run.iter().all(|&p| p < target))
    {
        return Cow::Borrowed(pcm);
    }
    let gains: Vec<f32> = (0..=peaks.len())
        .map(|i| {
            let peak = peaks[i.saturating_sub(radius)..(i + radius).min(peaks.len())]
                .iter()
                .copied()
                .max()
                .unwrap_or(0);
            if (8..target).contains(&peak) {
                (target as f32 / peak as f32).min(cap)
            } else {
                1.0
            }
        })
        .collect();
    if gains.iter().all(|&g| g == 1.0) {
        return Cow::Borrowed(pcm);
    }
    let mut out = pcm.to_vec();
    for (chunk, ramp) in out.chunks_mut(frame).zip(gains.windows(2)) {
        if ramp == [1.0, 1.0] {
            continue;
        }
        for (i, pair) in chunk.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let gain = ramp[0] + (ramp[1] - ramp[0]) * i as f32 / (frame / 2) as f32;
            *pair = ((i16::from_le_bytes(*pair) as f32 * gain).round() as i16).to_le_bytes();
        }
    }
    Cow::Owned(out)
}

pub(crate) fn confirmed(span: Span, primary: &[Span]) -> bool {
    primary
        .iter()
        .any(|p| span.start < p.end && p.start < span.end)
}

/// A few hundred milliseconds of noise can decode as a whole closing
/// credit, sometimes with high confidence. Use the actual acoustic span,
/// allow extra room for clipped edges, and never block a specific phrase.
pub(crate) fn plausible(segments: &[Segment], duration_ms: u64) -> bool {
    if duration_ms >= 2000 {
        return true;
    }
    let units: u64 = segments
        .iter()
        .flat_map(|s| s.text.chars())
        .filter(|c| c.is_alphanumeric())
        .map(|c| if cjk(c) { 2u64 } else { 1 })
        .sum();
    units <= 6 + duration_ms * 30 / 1000
}

/// Measure energy *before* automatic gain. A few counts of background
/// quantisation noise can sound surprisingly loud after amplification.
const STEP: u64 = 20;
fn powers(pcm: &[u8]) -> Vec<u32> {
    pcm.chunks(STEP as usize * 32)
        .filter_map(|bytes| {
            let samples = bytes.as_chunks::<2>().0;
            let sum: u64 = samples
                .iter()
                .map(|b| {
                    let x = i64::from(i16::from_le_bytes(*b));
                    (x * x) as u64
                })
                .sum();
            sum.checked_div(samples.len() as u64).map(|n| n as u32)
        })
        .collect()
}

/// In a busy window, VAD history can hide a quieter following speaker.
/// Retry only long, unexplained stretches with at least a second of sound
/// above the local background. Zero the other frames, preserving the clock.
pub(crate) fn unresolved(pcm: &[u8], window: Span, spoken: &[Span]) -> Option<Vec<u8>> {
    let mut remaining = None;
    let mut cursor = window.start;
    for edge in spoken.iter().copied().chain([Span {
        start: window.end,
        end: window.end,
    }]) {
        if edge.start.saturating_sub(cursor) >= 1600 {
            let start = ((cursor - window.start) * 32) as usize;
            let end = ((edge.start - window.start) * 32) as usize;
            let mut levels = powers(&pcm[start..end]);
            levels.sort_unstable();
            let threshold = levels[levels.len() / 10].saturating_mul(4).max(144);
            if levels[levels.len() - 50] >= threshold {
                remaining.get_or_insert_with(|| vec![0; pcm.len()])[start..end]
                    .copy_from_slice(&pcm[start..end]);
            }
        }
        cursor = edge.end;
    }
    remaining
}

/// Whispered consonants can precede the VAD onset by more than a second.
/// Follow the continuous sound back to an actual pause. In a steady noisy
/// bed, with no clear boundary, leave the original detector edge in place.
fn extension(frames: impl Iterator<Item = u32>, floor: u32) -> u64 {
    let mut last = 0;
    for (i, power) in frames.take(270).enumerate() {
        if power >= floor {
            last = i + 1;
        } else if i + 1 - last >= 8 {
            return last as u64 * STEP;
        }
    }
    0
}

/// The sensitive detector sometimes labels a whole stretch of background
/// as one long utterance. Preserve sustained pauses inside that interval so
/// alignment cannot move a subtitle onto the next speaker's words.
fn separate(voice: Span, window: Span, power: &[u32], floor: u32, out: &mut Vec<Span>) {
    let mut start = voice.start;
    let mut last = start;
    let begin = ((start - window.start) / STEP) as usize;
    for (i, &level) in power.iter().enumerate().skip(begin) {
        let at = window.start + i as u64 * STEP;
        if at >= voice.end {
            break;
        }
        if level >= floor {
            if at.saturating_sub(last) >= 520 {
                if last - start >= 100 {
                    out.push(Span { start, end: last });
                }
                start = at;
            }
            last = (at + STEP).min(voice.end);
        }
    }
    if voice.end - last < 520 {
        last = voice.end;
    }
    if last - start >= 100 {
        out.push(Span { start, end: last });
    }
}

/// Two clicks separated by quiet room noise can pass both detectors and
/// decode as fluent speech. At very low levels only, look for a sustained
/// syllable over the *local* background after expanding and joining edges.
fn sustained(levels: &[u32]) -> bool {
    if levels.is_empty() {
        return false;
    }
    let mut sorted = levels.to_vec();
    sorted.sort_unstable();
    if sorted[sorted.len() / 2] >= 4096 {
        return true;
    }
    let bed = sorted[sorted.len() / 4];
    // A 6 dB rise for 120 ms distinguishes a syllable from the brief tail
    // of a click, even when the tap itself is much louder than the voice.
    let threshold = (bed * 4).max(36);
    sorted[sorted.len() * 85 / 100] >= bed * 6
        && levels
            .windows(6)
            .any(|run| run.iter().all(|&p| p >= threshold))
}

pub(crate) fn include_soft(
    primary: &[Span],
    sensitive: &[Span],
    pcm: &[u8],
    window: Span,
) -> Vec<Span> {
    let power = powers(pcm);
    if power.is_empty() {
        return Vec::new();
    }
    // The quietest tenth of the current window estimates the ambient bed.
    // Limit its influence on uninterrupted dialogue with no quiet passages.
    let mut ordered = power.clone();
    let ambient = *ordered.select_nth_unstable(power.len() / 10).1;
    let extras = sensitive
        .iter()
        .copied()
        .filter(|s| s.end - s.start >= 240 && !confirmed(*s, primary));
    let mut combined = Vec::new();
    for mut voice in primary.iter().copied().chain(extras) {
        let begin = (((voice.start - window.start) / STEP) as usize).min(power.len());
        let end = (((voice.end - window.start).div_ceil(STEP)) as usize).min(power.len());
        let mut levels = power[begin..end].to_vec();
        if levels.is_empty() {
            continue;
        }
        levels.sort_unstable();
        let p = |n: usize| levels[(levels.len() - 1) * n / 100];
        let high = p(85);
        if high < 36 {
            continue;
        }
        // Slow breathing, tape hiss and isolated clicks lack the changes
        // in energy that accompany even very quiet syllables.
        if (high < 4096 || high < ambient.saturating_mul(3))
            && (!confirmed(voice, primary) || voice.end - voice.start < 1400)
            && (high < p(35).saturating_mul(3) || p(95) < p(40).saturating_mul(5))
        {
            continue;
        }
        let bed = (ambient.saturating_mul(5) / 2).min(high / 4).max(36);
        let floor = (high / 64).max(bed);
        let before = extension(power[..begin].iter().rev().copied(), floor);
        let after = extension(power[end..].iter().copied(), floor);
        voice.start = voice.start.saturating_sub(before).max(window.start);
        voice.end = (voice.end + after).min(window.end);
        separate(voice, window, &power, bed, &mut combined);
    }
    combined.sort_by_key(|s| s.start);
    let mut joined: Vec<Span> = Vec::new();
    for voice in combined {
        if let Some(prev) = joined.last_mut().filter(|p| p.end >= voice.start) {
            prev.end = prev.end.max(voice.end);
        } else {
            joined.push(voice);
        }
    }
    joined.retain(|s| {
        let begin = (((s.start - window.start) / STEP) as usize).min(power.len());
        let end = (((s.end - window.start).div_ceil(STEP)) as usize).min(power.len());
        s.end - s.start >= 2500 || sustained(&power[begin..end])
    });
    joined
}

/// Isolate tentative speech from confirmed speech. A noise-only candidate
/// then has to pass its own decoder confidence check before becoming a cue.
pub(crate) fn split_at(
    spans: &[Span],
    primary: &[Span],
    multilingual: bool,
    enhanced: bool,
) -> usize {
    spans
        .windows(2)
        .position(|w| {
            let gap = w[1].start.saturating_sub(w[0].end);
            gap >= if multilingual { 360 } else { 1050 }
                || confirmed(w[0], primary) != confirmed(w[1], primary)
                || (enhanced
                    && gap >= 200
                    && w[0].end - spans[0].start >= 1800
                    && w[1].end - w[1].start >= 1000)
        })
        .map_or(spans.len(), |i| i + 1)
}

/// Keep both sides of a pause in the recording, but never feed a neighbour's
/// words into two different language detections.
pub(crate) fn padded(voice: Span, before: Option<u64>, after: Option<u64>, window: Span) -> Span {
    let left = before.map_or(window.start, |end| end.midpoint(voice.start));
    let right = after.map_or(window.end, |start| start.midpoint(voice.end));
    Span {
        start: voice.start.saturating_sub(280).max(window.start).max(left),
        end: (voice.end + 400).min(window.end).min(right),
    }
}

/// Only retry complete VAD intervals missed by a multi-utterance decode.
/// Word timestamps are estimates, so leave a margin around existing text.
pub(crate) fn missed(voice: &[Span], segments: &[Segment], range: Span) -> Vec<Span> {
    if voice.len() < 2 {
        return vec![];
    }
    voice
        .iter()
        .enumerate()
        .filter_map(|(i, &v)| {
            if v.end - v.start < 280
                || v.end > range.end
                || segments
                    .iter()
                    .any(|s| s.start_ms < v.end + 80 && s.end_ms + 80 > v.start)
            {
                return None;
            }
            let before = i.checked_sub(1).map(|p| voice[p].end);
            let after = voice.get(i + 1).map(|p| p.start);
            let mut clip = padded(v, before, after, range);
            for s in segments {
                if s.end_ms <= v.start {
                    clip.start = clip.start.max(s.end_ms);
                } else if s.start_ms >= v.end {
                    clip.end = clip.end.min(s.start_ms);
                }
            }
            Some(clip)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn span(start: u64, end: u64) -> Span {
        Span { start, end }
    }

    #[test]
    fn text_context_is_local_and_never_cuts_a_multibyte_character() {
        let mut history = DialogueContext::default();
        let mut say = Segment {
            id: String::new(),
            start_ms: 100,
            end_ms: 27000,
            tokens: vec![],
            text: format!("{}！", "冬日a".repeat(70)),
        };
        history.remember(27000, std::slice::from_ref(&say), true);
        let prompt = history.prompt(27400, true);
        assert!(prompt.len() <= 240 && prompt.ends_with("冬日a！"));
        assert_eq!(history.prompt(26900, true), "");
        say.text = "夜幕降临".into();
        for (start, known, valid) in [
            (28500, true, true),
            (27200, false, true),
            (27200, true, false),
        ] {
            history.remember(27000, std::slice::from_ref(&say), valid);
            assert_eq!(history.prompt(start, known), "");
        }
    }

    #[test]
    fn lifts_a_brief_aside_between_two_loud_voices_without_clipping() {
        let loud = i16::MIN.to_le_bytes().repeat(16_000);
        let soft = 36i16.to_le_bytes().repeat(9_600);
        let input = [&loud[..], &soft, &loud].concat();
        let out = lift_dialogue(&input);
        assert_eq!(out.len(), input.len());
        assert_eq!(out[..32000], loud);
        assert_eq!(out[51200..], loud);
        assert_eq!(out[41600..41602], 2048i16.to_le_bytes());
        for value in [0i16, -6, 4096, i16::MAX] {
            assert!(matches!(
                lift_dialogue(&value.to_le_bytes().repeat(3200)),
                Cow::Borrowed(_)
            ));
        }
    }

    #[test]
    fn keeps_real_pauses_and_requires_more_than_an_impulse() {
        let main = [span(1000, 2400), span(5400, 6900)];
        let mut pcm = vec![0; 7000 * 32];
        for v in [main[0], main[1], span(2850, 3410)] {
            for (i, frame) in pcm[v.start as usize * 32..v.end as usize * 32]
                .chunks_mut(640)
                .enumerate()
            {
                frame.fill(if i % 2 == 0 { 10 } else { 2 });
            }
        }
        let bounds = span(0, 7000);
        assert_eq!(include_soft(&main, &[span(300, 7000)], &pcm, bounds), main);
        let extra = include_soft(&main, &[span(90, 220), span(2850, 3410)], &pcm, bounds);
        assert_eq!(extra, [main[0], span(2850, 3410), main[1]]);
        assert_eq!(split_at(&extra, &main, false, true), 1);
    }

    #[test]
    fn isolates_an_unexplained_quiet_phrase_without_changing_the_clock() {
        let window = span(4000, 10000);
        let mut pcm = 30i16.to_le_bytes().repeat(16_000 * 6);
        let spoken = [span(4000, 5900), span(9200, 10000)];
        assert!(unresolved(&pcm, window, &spoken).is_none());
        let phrase = 110i16.to_le_bytes().repeat(16_000);
        pcm[96_000..128_000].copy_from_slice(&phrase);
        let found = unresolved(&pcm, window, &spoken).unwrap();
        assert_eq!(found.len(), pcm.len());
        assert_eq!(&found[96_000..128_000], &phrase);
        assert!(found[..1900 * 32].iter().all(|&b| b == 0));
        assert!(found[5200 * 32..].iter().all(|&b| b == 0));
        assert!(unresolved(&pcm, window, &[span(5900, 9200)]).is_none());
    }

    #[test]
    fn separates_quiet_syllables_from_taps_and_faint_hiss() {
        let mut levels = [500u32; 40];
        levels[3..7].fill(30_000);
        levels[21..26].fill(30_000);
        assert!(!sustained(&levels));
        levels[21..29].fill(2_000);
        assert!(!sustained(&levels));
        levels[21..29].fill(4_000);
        assert!(sustained(&levels));
        levels[23..26].fill(1_800);
        assert!(!sustained(&levels));
        assert!(sustained(&[u32::MAX; 24]));
    }

    #[test]
    fn retains_the_start_of_a_whisper_but_not_the_background_between_speakers() {
        let mut pcm = 65i16.to_le_bytes().repeat(16_000 * 7);
        for (a, b) in [(500, 3100), (4300, 6000)] {
            pcm[a * 32..b * 32].copy_from_slice(&240i16.to_le_bytes().repeat((b - a) * 16));
        }
        let bounds = span(12000, 19000);
        let expected = [span(12500, 15100), span(16300, 18000)];
        let core = [span(14000, 14800), span(16700, 17300)];
        assert_eq!(include_soft(&core, &[], &pcm, bounds), expected);
        assert_eq!(
            include_soft(&[], &[span(12500, 18000)], &pcm, bounds),
            expected
        );
        assert!(include_soft(&[], &[span(15200, 16000)], &pcm, bounds).is_empty());
        assert!(include_soft(&[], &[], &pcm, bounds).is_empty());
    }

    #[test]
    fn rejects_long_credits_over_a_click_but_preserves_short_spoken_answers() {
        let phrase = |text: &str| {
            [Segment {
                id: String::new(),
                start_ms: 0,
                end_ms: 350,
                tokens: Vec::new(),
                text: text.into(),
            }]
        };
        assert!(plausible(&phrase("谢谢大家"), 350));
        assert!(plausible(&phrase("Thank you."), 350));
        assert!(!plausible(&phrase("字幕制作由以下人员提供"), 350));
        assert!(plausible(&phrase("字幕制作由以下人员提供"), 1800));
    }

    #[test]
    fn rechecks_languages_and_isolates_a_missing_middle_phrase() {
        let voice = [span(500, 2400), span(2810, 3510), span(4100, 6300)];
        let spoken = |v: Span| Segment {
            id: String::new(),
            start_ms: v.start,
            end_ms: v.end,
            text: "話".into(),
            tokens: vec![],
        };
        assert_eq!(split_at(&voice, &voice, false, false), 3);
        assert_eq!(split_at(&voice, &voice, true, true), 1);
        let range = span(200, 6700);
        assert_eq!(
            missed(&voice, &[spoken(voice[0]), spoken(voice[2])], range),
            [span(2605, 3805)]
        );
        assert!(missed(&voice, &[spoken(span(300, 6400))], range).is_empty());
    }
}
