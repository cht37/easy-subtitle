import { isMac } from "./platform"

export type Track = {
  index: number
  codec: string
  channels: number
  channelLayout?: string | null
  language: string | null
  title: string | null
  isDefault: boolean
}
export type Sample = "color" | "iceland"
export type Media = {
  path: string | null
  sample: Sample | null
  durationMs: number
  videoCodec: string | null
  width: number
  height: number
  tracks: Track[]
}
export type Stage =
  "waiting" | "reading" | "recognizing" | "composing" | "complete" | "cancelled" | "failed" | "silent"
export type ProjectInfo = {
  id: string
  name: string
  importKey?: string
  media: Media
  stage: Stage
  track: number | null
  language: string
  detectedLanguage: string | null
  recognitionMode?: RecognitionMode
  recognitionDevice?: string | null
  jobId: string | null
  error: string | null
  processedMs: number
  revision: number
  updatedAt: number
}
export type Cue = {
  id: string
  startMs: number
  endMs: number
  text: string
  translation: string
  edited: boolean
  locked: boolean
  sourceIds: string[]
  version: number
}
export type Project = { info: ProjectInfo; cues: Cue[] }
export type RecentProject = ProjectInfo & { drafts?: ProjectInfo[] }

export function canRetry({ info, cues }: Project) {
  return (
    !!info.jobId &&
    info.revision === 0 &&
    ["cancelled", "failed", "silent"].includes(info.stage) &&
    cues.every((cue) => !cue.edited && !cue.locked && !cue.translation)
  )
}

export function needsNewDraft(project: Project) {
  const { info, cues } = project
  return (
    !canRetry(project) && (!!info.jobId || !!cues.length || info.revision > 0 || info.stage === "complete")
  )
}
export type Edit = { revision: number; removeIds: string[]; insert: Cue[] }
export type Change = { before: Cue[]; after: Cue[] }
export type Format = "srt" | "vtt" | "ass" | "txt"
export const captionModes = {
  source: "仅原文",
  translation: "仅译文",
  both: "双语 · 译文在上",
  sourceFirst: "双语 · 原文在上",
}
export type CaptionMode = keyof typeof captionModes
export function linesFor(cue: Cue, mode: CaptionMode) {
  if (mode === "translation") return cue.translation ? [cue.translation] : []
  if (!cue.translation || mode === "source") return [cue.text]
  return mode === "both" ? [cue.translation, cue.text] : [cue.text, cue.translation]
}
export function textLanguage(text: string) {
  return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "ja" : undefined
}
export type ExportOptions = {
  format: Format
  content: CaptionMode
  first?: number
  last?: number
  zeroStart: boolean
}
export type ModelStatus = { directory: string; missingBytes: number; model?: string }
export const recognitionModes = {
  fast: { label: "基础识别", model: "small", group: "speech", hint: "适合清晰的独白，使用 CPU。" },
  dialogue: {
    label: "对白增强",
    model: "small",
    group: "speech",
    hint: isMac ? "用小模型补听轻声对白，优先使用 Metal 加速。" : "用现有小模型补听轻声对白，优先使用独显。",
  },
  film: {
    label: "影片精识",
    model: "large-v3",
    group: "film",
    hint: isMac
      ? "适合轻声、杂音和多人对白。优先使用 Metal 加速，不可用时使用 CPU。"
      : "适合轻声、杂音和多人对白。优先使用独显，无可用独显时使用 CPU。",
  },
} as const
export type RecognitionMode = keyof typeof recognitionModes
export type ModelGroup = (typeof recognitionModes)[RecognitionMode]["group"] | "translation"

export const languages: Record<string, string> = {
  auto: "自动检测",
  multi: "多语种",
  zh: "中文",
  ja: "日语",
  en: "英语",
  ko: "韩语",
  de: "德语",
  es: "西班牙语",
  fr: "法语",
  it: "意大利语",
  pt: "葡萄牙语",
  ru: "俄语",
}
const trackLanguages: Record<string, string> = {
  ...languages,
  eng: "英语",
  chi: "中文",
  zho: "中文",
  cmn: "普通话",
  yue: "粤语",
  jpn: "日语",
  kor: "韩语",
  fra: "法语",
  deu: "德语",
  spa: "西班牙语",
}
export function trackName(track: Track, index: number) {
  const language = track.language && (trackLanguages[track.language] || track.language)
  return ["音轨 " + (index + 1), language, track.title].filter(Boolean).join(" · ")
}

export function isActive(stage?: Stage) {
  return stage === "reading" || stage === "recognizing" || stage === "composing"
}

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const pad = (n: number, size = 2) => String(n).padStart(size, "0")

export function clock(ms: number, digits = 2, hours = false) {
  ms = Math.max(0, Math.floor(ms))
  const h = Math.floor(ms / 3600000)
  const m = Math.floor(ms / 60000) % 60
  const s = Math.floor(ms / 1000) % 60
  return (
    (h || hours ? pad(h) + ":" : "") +
    pad(m) +
    ":" +
    pad(s) +
    (digits ? "." + pad(ms % 1000, 3).slice(0, digits) : "")
  )
}

export function parseTime(value: string) {
  const text = value.trim().replace(/[,，]/, ".").replaceAll("：", ":")
  if (!/^(?:\d+:){0,2}\d+(?:\.\d{1,3})?$/.test(text)) return null
  const parts = text.split(":").map(Number)
  if (parts.some((v, i) => i > 0 && v >= 60)) return null
  const ms = Math.round(parts.reduce((total, n) => total * 60 + n, 0) * 1000)
  return Number.isSafeInteger(ms) ? ms : null
}

// First index whose end is after the clock. The render interval is [start,end).
export function firstVisible(cues: Cue[], ms: number) {
  let low = 0,
    high = cues.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (cues[mid].endMs <= ms) low = mid + 1
    else high = mid
  }
  return low
}

export function atTime(cues: Cue[], ms: number) {
  const cue = cues[firstVisible(cues, ms)]
  return cue && cue.startMs <= ms ? cue : null
}
export function visibleCues(cues: Cue[], from: number, to: number) {
  const start = firstVisible(cues, from)
  let end = start
  while (end < cues.length && cues[end].startMs < to) end++
  return cues.slice(start, end)
}

// Preserve the sample layout and keep ordinary phrases readable on long material.
// All scales are CSS pixels per millisecond, with 100% zoom at 360 px/s.
export function timelineScale(duration: number, width: number, zoom: number) {
  const fit = Math.max(1, width) / Math.max(duration, 1)
  return fit * Math.pow(Math.max(0.36 / fit, 1), clamp(zoom, 0, 100) / 100)
}

export function defaultZoom(duration: number, width: number) {
  const fit = timelineScale(duration, width, 0)
  const target = Math.min(0.07, Math.max(1, width) / 15000)
  if (fit >= target) return 29
  return clamp((100 * Math.log(target / fit)) / Math.log(0.36 / fit), 29, 100)
}

export function newCue(startMs: number, endMs: number, text = ""): Cue {
  return {
    id: crypto.randomUUID(),
    startMs,
    endMs,
    text,
    translation: "",
    sourceIds: [],
    edited: false,
    locked: false,
    version: 1,
  }
}

export function validate(cues: Cue[], duration: number) {
  let end = 0
  const ids = new Set<string>()
  for (const cue of cues) {
    if (!cue.id || ids.has(cue.id)) throw Error("字幕标识无效或重复")
    ids.add(cue.id)
    if (!cue.text.trim()) throw Error("原文不能为空")
    if ([cue.text, cue.translation].some((t) => /\n\s*\n|\0|\r/.test(t.trim())))
      throw Error("字幕中不能有空白行")
    if (![cue.startMs, cue.endMs].every(Number.isSafeInteger) || cue.startMs < 0 || cue.endMs <= cue.startMs)
      throw Error("请检查开始和结束时间")
    if (cue.startMs < end) throw Error("与前后字幕重叠，请调整时间")
    if (cue.endMs > duration) throw Error("字幕超出影片时长")
    end = cue.endMs
  }
}

export function applyEdit(project: Project, edit: Edit): Project {
  if (edit.revision !== project.info.revision) throw Error("稿件已更新，请重试")
  const removed = new Set(edit.removeIds)
  const keep = project.cues.filter((c) => !removed.has(c.id))
  if (keep.length + removed.size !== project.cues.length) throw Error("找不到要编辑的字幕")
  for (const c of project.cues) {
    if (
      c.locked &&
      removed.has(c.id) &&
      !edit.insert.some(
        (n) =>
          n.id === c.id &&
          !n.locked &&
          n.startMs === c.startMs &&
          n.endMs === c.endMs &&
          n.text === c.text &&
          n.translation === c.translation &&
          n.sourceIds.length === c.sourceIds.length &&
          n.sourceIds.every((id, i) => c.sourceIds[i] === id),
      )
    ) {
      throw Error("请先解锁此句")
    }
  }
  const revision = project.info.revision + 1
  const cues = keep
    .concat(
      edit.insert.map((c) => ({
        ...c,
        edited: true,
        version: revision + 1,
        text: c.text.trim(),
        translation: c.translation.trim(),
      })),
    )
    .sort((a, b) => a.startMs - b.startMs)
  validate(cues, project.info.media.durationMs)
  return { info: { ...project.info, revision, updatedAt: Date.now() }, cues }
}

export type DragMode = "start" | "end" | "move"
export function dragTiming(
  cue: Cue,
  mode: DragMode,
  deltaMs: number,
  min: number,
  max: number,
  snap: boolean,
  threshold = 50,
): Cue {
  if (cue.locked) return cue
  const duration = cue.endMs - cue.startMs
  const minLength = Math.min(duration, 80)
  function adjust(ms: number, lo: number, hi: number) {
    const value = Math.round(ms)
    if (!snap) return clamp(value, lo, hi)
    if (Math.abs(value - lo) < threshold) return lo
    if (Math.abs(value - hi) < threshold) return hi
    const grid = Math.round(value / 100) * 100
    return clamp(Math.abs(grid - value) < Math.min(threshold, 22) ? grid : value, lo, hi)
  }
  if (mode === "start") return { ...cue, startMs: adjust(cue.startMs + deltaMs, min, cue.endMs - minLength) }
  if (mode === "end") return { ...cue, endMs: adjust(cue.endMs + deltaMs, cue.startMs + minLength, max) }
  const startMs = adjust(cue.startMs + deltaMs, min, max - duration)
  return { ...cue, startMs, endMs: startMs + duration }
}

export function splitText(text: string, fraction: number): [string, string] {
  const points = Array.from(text)
  if (!text) return ["", ""]
  if (points.length < 2) throw Error("这句太短，无法拆分")
  const aim = clamp(Math.round(points.length * fraction), 1, points.length - 1)
  const boundaries = points
    .map((c, i) => (/[\s.,!?。！？、，；]/.test(c) ? i + 1 : -1))
    .filter((n) => n > 0 && n < points.length)
  const split = boundaries.sort((a, b) => Math.abs(a - aim) - Math.abs(b - aim))[0] ?? aim
  return [points.slice(0, split).join("").trim(), points.slice(split).join("").trim()]
}

export const joinText = (a: string, b: string) =>
  [a, b].filter(Boolean).join(/[\u3000-\u9fff，。！？]$/.test(a) ? "" : " ")
export function cueIssue(cue: Cue) {
  if (cue.locked) return ""
  const length = Array.from(cue.text).reduce((sum, ch) => sum + (ch.codePointAt(0)! > 255 ? 2 : 1), 0)
  if (cue.endMs - cue.startMs < 650) return "显示时间过短"
  if (length > 68) return "单行文字过长"
  if (length * 1000 > (cue.endMs - cue.startMs) * 22) return "阅读速度偏快"
  return ""
}
