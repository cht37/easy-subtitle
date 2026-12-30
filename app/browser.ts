// Local design preview for Vite. No native IPC, model simulation or network fallback.
import colorText from "../assets/color.srt?raw"
import iceText from "../assets/iceland.srt?raw"
import { samples } from "./api"
import { parseTimed } from "./translation"
import {
  applyEdit,
  clock,
  linesFor,
  newCue,
  validate,
  type Edit,
  type ExportOptions,
  type Project,
  type Sample,
} from "./domain"

const prefix = "ez.preview."
export function list() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => load(k.slice(prefix.length)).info)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
export function load(id: string): Project {
  const text = localStorage.getItem(prefix + id)
  if (!text) throw Error("找不到此稿件")
  return JSON.parse(text)
}
function store(project: Project) {
  localStorage.setItem(prefix + project.info.id, JSON.stringify(project))
  return project
}
export const remove = (id: string) => localStorage.removeItem(prefix + id)
export const edit = (project: Project, change: Edit) => store(applyEdit(project, change))

export function create(name: string, text: string, film: Sample | null = null) {
  text = text.replace(/\r/g, "").trim()
  const timed = text.includes("-->")
  const cues = timed
    ? parseTimed(text, !!film)
    : text
        .split("\n")
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t, i) => newCue(i * 3000, (i + 1) * 3000, t))
  const durationMs = film ? 38000 : (cues.at(-1)?.endMs ?? 60000)
  validate(cues, durationMs)
  return store({
    info: {
      id: crypto.randomUUID(),
      name,
      media: {
        path: null,
        sample: film,
        durationMs,
        videoCodec: film ? "h264" : null,
        width: film ? 1440 : 0,
        height: film ? 810 : 0,
        tracks: [],
      },
      stage: "complete",
      track: null,
      language: "auto",
      detectedLanguage: film ? "en" : null,
      jobId: null,
      error: null,
      processedMs: durationMs,
      revision: 0,
      updatedAt: Date.now(),
    },
    cues,
  })
}
export function sample(name: Sample) {
  return create(samples[name].title, name === "color" ? colorText : iceText, name)
}

export function render(project: Project, options: ExportOptions) {
  const { format, first = 1, last = project.cues.length } = options
  validate(project.cues, project.info.media.durationMs)
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 1 ||
    last < first ||
    last > project.cues.length
  )
    throw Error("请选择有效的字幕范围")
  const cues = project.cues.slice(first - 1, last)
  const offset = options.zeroStart ? cues[0].startMs : 0
  const stamp = (ms: number) => clock(ms - offset, 3, true).replace(".", format === "srt" ? "," : ".")
  const header = format === "vtt" ? "WEBVTT\n\n" : ""
  return (
    header +
    cues
      .map((c, i) => {
        const text = linesFor(c, options.content).join("\n")
        if (!text) throw Error("第 " + (first + i) + " 句还没有译文，请先补译或调整导出范围")
        if (format === "txt") return text + "\n"
        return (
          (format === "srt" ? i + 1 + "\n" : "") +
          stamp(c.startMs) +
          " --> " +
          stamp(c.endMs) +
          "\n" +
          text +
          "\n\n"
        )
      })
      .join("")
  )
}
export function save(project: Project, options: ExportOptions, name: string) {
  const url = URL.createObjectURL(new Blob([render(project, options)], { type: "text/plain;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name + "." + options.format
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
  return a.download
}
