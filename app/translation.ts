import {
  languages,
  newCue,
  parseTime,
  textLanguage,
  validate,
  type Change,
  type Cue,
  type Project,
} from "./domain"

import { scripts } from "./conversion"

export const targets = { zh: scripts.cn, ja: "日语", tw: scripts.tw, hk: scripts.hk }
export type Target = keyof typeof targets
export type TranslationRequest = { target: Target; onlyId?: string }
export type TranslationProgress = { done: number; total: number; source: string; translation: string }
export type TranslationReport = {
  translations: Record<string, string>
  skipped: number
  stopped: boolean
  error: string | null
}

// ASR knows the original language. Timed subtitles and pasted text may only
// have kana/kanji as clues. The direction always remains user-selectable.
export function translationSource({ info, cues }: Project) {
  const detected = info.detectedLanguage ?? (info.language !== "auto" ? info.language : null)
  if (detected) return detected
  const sample = cues
    .slice(0, 120)
    .map((c) => c.text)
    .join("")
  if (textLanguage(sample)) return "ja"
  if (/\p{Script=Han}/u.test(sample)) {
    const lang = info.media.tracks.find((track) => track.index === info.track)?.language
    return lang === "ja" || lang === "jpn" ? "ja" : "zh"
  }
  return "auto"
}

export function direction(source: string, target: Target) {
  const from =
    source === "ja" || source === "zh"
      ? target === "ja"
        ? "中文"
        : "日语"
      : source === "auto"
        ? "原文"
        : (languages[source] ?? "原文")
  return from + " → " + targets[target]
}

export function translationChange(cues: Cue[], results: Record<string, string>, onlyId?: string): Change {
  const change: Change = { before: [], after: [] }
  for (const cue of cues) {
    if (cue.locked || (onlyId ? cue.id !== onlyId : !!cue.translation.trim())) continue
    const translation = Object.hasOwn(results, cue.id) ? results[cue.id].trim() : ""
    if (!translation || translation === cue.translation) continue
    change.before.push(cue)
    change.after.push({ ...cue, translation })
  }
  return change
}

export function parseTimed(text: string, sample = false) {
  const cues = text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n\s*\n/)
    .filter((b) => b.includes("-->"))
    .map((block) => {
      const lines = block.split("\n")
      const index = lines.findIndex((l) => l.includes("-->"))
      const [from, to] = lines[index].split("-->")
      const start = parseTime(from),
        end = parseTime(to.trim().split(/\s/)[0])
      if (start === null || end === null) throw Error("字幕时间码格式有误")
      const cue = newCue(
        start,
        end,
        lines
          .slice(index + 1)
          .join("\n")
          .trim(),
      )
      if (sample) {
        cue.translation = lines[index + 1]
        cue.text = lines[index + 2]
      }
      return cue
    })
  if (!cues.length) throw Error("请使用带时间码的 UTF-8 SRT 或 VTT 字幕")
  validate(cues, Number.MAX_SAFE_INTEGER)
  return cues
}

// Monotonic one-to-one matching. A candidate matched to a locked or already
// translated row must never move onto a neighbouring empty one.
export function matchTranslations(cues: Cue[], incoming: Cue[]): Change {
  const results: Record<string, string> = Object.create(null)
  let start = 0
  for (const row of incoming) {
    while (
      start < cues.length &&
      (cues[start].endMs <= row.startMs || cues[start].startMs < row.startMs - 350)
    )
      start++
    let best = -1
    for (
      let i = start;
      i < cues.length && cues[i].startMs < row.endMs && cues[i].startMs <= row.startMs + 350;
      i++
    ) {
      if (best < 0 || Math.abs(cues[i].startMs - row.startMs) < Math.abs(cues[best].startMs - row.startMs))
        best = i
    }
    if (best >= 0) {
      results[cues[best].id] = row.text
      start = best + 1
    }
  }
  return translationChange(cues, results)
}
