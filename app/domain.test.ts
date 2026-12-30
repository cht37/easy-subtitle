import { describe, expect, it } from "vitest"
import { localizeResults, scriptChange } from "./conversion"
import { direction, matchTranslations, parseTimed, translationChange, translationSource } from "./translation"
import {
  applyEdit,
  atTime,
  canRetry,
  clock,
  defaultZoom,
  dragTiming,
  firstVisible,
  joinText,
  linesFor,
  needsNewDraft,
  newCue,
  parseTime,
  splitText,
  textLanguage,
  timelineScale,
  validate,
  visibleCues,
  type Cue,
  type Project,
} from "./domain"

function draft(): Project {
  return {
    info: {
      id: "p",
      name: "工作稿",
      stage: "complete",
      track: 1,
      language: "auto",
      detectedLanguage: "zh",
      error: null,
      jobId: "job",
      processedMs: 10000,
      revision: 0,
      updatedAt: 1,
      media: {
        durationMs: 10000,
        tracks: [],
        path: "C:/movie.mp4",
        sample: null,
        videoCodec: "h264",
        width: 640,
        height: 360,
      },
    },
    cues: [
      { ...newCue(3200, 4800, "准备好了吗？"), sourceIds: ["segment"] },
      newCue(6500, 8000, "我们出发吧。"),
    ],
  }
}

describe("recognition retries", () => {
  it("only retries an untouched, unfinished attempt in the same project", () => {
    const p = draft()
    expect(needsNewDraft(p)).toBe(true)
    for (const stage of ["failed", "silent", "cancelled"] as const) {
      p.info.stage = stage
      expect(canRetry(p)).toBe(true)
      expect(needsNewDraft(p)).toBe(false)
    }
    p.info.revision = 1
    expect(needsNewDraft(p)).toBe(true)
    p.info.revision = 0
    for (const protectedCue of [{ locked: true }, { edited: true }, { translation: "已翻译" }]) {
      expect(needsNewDraft({ ...p, cues: [{ ...p.cues[0], ...protectedCue }] })).toBe(true)
    }
    p.info.jobId = null
    p.info.stage = "waiting"
    expect(needsNewDraft(p)).toBe(true)
    p.cues = []
    expect(needsNewDraft(p)).toBe(false)
    expect(canRetry(p)).toBe(false)
  })
})

describe("Chinese and Japanese subtitles", () => {
  it("normalizes generated Chinese according to the target and never converts Japanese kanji", async () => {
    const jp = { a: "電車は東京駅に到着します。" }
    expect(await localizeResults(jp, "ja")).toEqual(jp)
    expect(await localizeResults({ a: "今天的天氣很好。" }, "zh")).toEqual({ a: "今天的天气很好。" })
    for (const target of ["hk", "tw"] as const) {
      expect(await localizeResults({ a: "今天的天气很好。" }, target)).toEqual({ a: "今天的天氣很好。" })
    }
  })
  it("chooses the opposite target from ASR, kana or CJK text and permits manual switching", () => {
    const project = draft()
    expect(translationSource(project)).toBe("zh")
    project.info.detectedLanguage = "ja"
    expect(translationSource(project)).toBe("ja")
    project.info.detectedLanguage = null
    project.cues[0].text = "東京駅"
    project.cues[1].text = "ここから電車に乗ります。"
    expect(translationSource(project)).toBe("ja")
    expect(textLanguage("テスト")).toBe("ja")
    expect(direction("ja", "zh")).toBe("日语 → 简体中文")
    expect(direction("zh", "ja")).toBe("中文 → 日语")
    expect(direction("ja", "ja")).toBe("中文 → 日语")
    expect(direction("en", "ja")).toBe("英语 → 日语")
  })

  it("only fills blanks, preserves the source and timing, and allows a specific unlocked retry", () => {
    const project = draft()
    const [a, b] = project.cues
    a.translation = "準備できた？"
    const results = { [a.id]: "準備はいいですか？", [b.id]: "出発しましょう。", stale: "x" }
    const change = translationChange(project.cues, results)
    expect(change.before).toEqual([b])
    expect(change.after).toEqual([{ ...b, translation: results[b.id] }])
    expect(translationChange(project.cues, results, a.id).after).toEqual([
      { ...a, translation: results[a.id] },
    ])
    b.locked = true
    expect(translationChange(project.cues, results).after).toHaveLength(0)
    expect(translationChange(project.cues, results, b.id).after).toHaveLength(0)
    expect(translationChange(project.cues, { [a.id]: " " }, a.id).after).toHaveLength(0)
  })

  it("imports overlapping timecodes at 350ms inclusive and refuses unrelated lines", () => {
    const cues = draft().cues
    const incoming = parseTimed(
      "WEBVTT\n\n00:03.550 --> 00:04.800 align:start\n準備はいい？\n\n00:06.851 --> 00:08.000\n行こう。",
    )
    const change = matchTranslations(cues, incoming)
    expect(change.after).toEqual([{ ...cues[0], translation: "準備はいい？" }])
    incoming[0].startMs = 3000
    incoming[0].endMs = 3200
    expect(matchTranslations(cues, incoming).after).toHaveLength(0)
    expect(() => parseTimed("翻訳のないテキスト")).toThrow()
  })

  it("never uses the same import twice or moves a locked match to its neighbour", () => {
    const cues = [newCue(0, 200, "第一句"), newCue(200, 400, "第二句")]
    const incoming = [newCue(0, 400, "ひとつ")]
    cues[0].locked = true
    expect(matchTranslations(cues, incoming).after).toHaveLength(0)
    cues[0].locked = false
    expect(matchTranslations(cues, incoming).before).toEqual([cues[0]])
    cues[0].translation = "保留"
    expect(matchTranslations(cues, incoming).after).toHaveLength(0)
  })

  it("supports translation only and both bilingual orders without fabricating missing output", () => {
    const [cue] = draft().cues
    expect(linesFor(cue, "translation")).toEqual([])
    expect(linesFor(cue, "both")).toEqual([cue.text])
    cue.translation = "準備はいいですか？"
    expect(linesFor(cue, "source")).toEqual([cue.text])
    expect(linesFor(cue, "translation")).toEqual([cue.translation])
    expect(linesFor(cue, "sourceFirst")).toEqual([cue.text, cue.translation])
    expect(linesFor(cue, "both")).toEqual([cue.translation, cue.text])
  })
})

describe("original playback clock", () => {
  it("round trips integer milliseconds including long films", () => {
    for (const t of [0, 1, 151, 60_000, 3_600_001, 5_433_570, 367_230_124]) {
      expect(parseTime(clock(t, 3))).toBe(t)
    }
    expect(clock(6829)).toBe("00:06.82")
    expect(parseTime(" 01：02：03，2 ")).toBe(3_723_200)
    expect(parseTime("03,001")).toBe(3001)
    expect(parseTime("90:30.500")).toBe(5430500)
  })
  it("rejects ambiguous, negative, fractional millisecond and invalid fields", () => {
    for (const text of ["", ":10", "00:60", "1:65:00", "1e8", "-1", "0.0001", "1:2:3:4", "Infinity"]) {
      expect(parseTime(text)).toBeNull()
    }
  })
  it("clears exactly at the end and does not select future text in silence", () => {
    const { cues } = draft()
    for (const t of [0, 3199, 4800, 6499, 8000]) expect(atTime(cues, t)).toBeNull()
    expect(atTime(cues, 3200)).toBe(cues[0])
    expect(atTime(cues, 4799)).toBe(cues[0])
    expect(atTime(cues, 6500)).toBe(cues[1])
    expect(visibleCues(cues, 4800, 6500)).toEqual([])
    expect(visibleCues(cues, 4799, 6501)).toEqual(cues)
  })
  it("indexes only the visible range in large projects and keeps default scale readable", () => {
    const cues = Array.from({ length: 10000 }, (_, i) => newCue(i * 2000, i * 2000 + 1800, "Line " + i))
    expect(firstVisible(cues, 19000000)).toBe(9500)
    expect(visibleCues(cues, 19000000, 19020000)).toEqual(cues.slice(9500, 9510))
    const duration = 5434000,
      width = 1390
    expect(timelineScale(duration, width, 0) * duration).toBeCloseTo(width)
    expect(timelineScale(duration, width, 100)).toBeCloseTo(0.36)
    expect(timelineScale(duration, width, defaultZoom(duration, width))).toBeCloseTo(0.07)
  })
})

describe("valid edits", () => {
  it("retains cue identity and source links without mutating earlier snapshots", () => {
    const p = draft(),
      c = p.cues[0]
    const next = applyEdit(p, {
      revision: 0,
      removeIds: [c.id],
      insert: [{ ...c, text: "  改字  ", startMs: 3231 }],
    })
    expect(next.info.revision).toBe(1)
    expect(next.cues[0]).toMatchObject({
      text: "改字",
      id: c.id,
      sourceIds: ["segment"],
      version: 2,
      edited: true,
    })
    expect(p.cues[0]).toEqual(c)
    expect(p.cues[0].text).toBe("准备好了吗？")
    expect(() => applyEdit(next, { revision: 0, removeIds: [c.id], insert: [] })).toThrow(/已更新/)
    expect(() => applyEdit(next, { revision: 1, removeIds: ["missing"], insert: [] })).toThrow(/找不到/)
  })
  it("refuses to change a locked cue and allows a stand-alone unlock", () => {
    const p = draft(),
      c = p.cues[0]
    c.locked = true
    const unlock = { ...c, locked: false }
    const edit = (insert: Cue[]) => applyEdit(p, { revision: 0, removeIds: [c.id], insert })
    for (const insert of [
      [],
      [{ ...unlock, text: "修改" }],
      [{ ...unlock, endMs: 4900 }],
      [{ ...unlock, sourceIds: [] }],
    ]) {
      expect(() => edit(insert)).toThrow(/解锁/)
    }
    expect(edit([unlock]).cues[0].locked).toBe(false)
    expect(dragTiming(c, "move", 101, 0, 6500, false)).toBe(c)
  })
  it("rejects malformed changes before saving", () => {
    const p = draft(),
      c = p.cues[0]
    for (const bad of [
      { id: "" },
      { id: p.cues[1].id },
      { startMs: -1 },
      { startMs: 1.5 },
      { endMs: 3200 },
      { text: " " },
      { text: "一\n \n二" },
      { translation: "\0" },
      { endMs: 6501 },
      { endMs: Infinity },
    ]) {
      expect(() => validate([{ ...c, ...bad }, p.cues[1]], 10000)).toThrow()
    }
    expect(() => validate(p.cues, 7999)).toThrow(/超出/)
    expect(() => validate([{ ...c, endMs: 6500 }, p.cues[1]], 10000)).not.toThrow()
  })
  it("clamps edits to neighbours and preserves duration when moving", () => {
    const c = draft().cues[0]
    const drag = (mode: "start" | "end" | "move", delta: number, snap = true) =>
      dragTiming(c, mode, delta, 2700, 6500, snap)
    expect(drag("start", -600).startMs).toBe(2700)
    expect(drag("start", 3000).startMs).toBe(4720)
    expect(drag("end", 1675).endMs).toBe(6500)
    expect(drag("end", 1675, false).endMs).toBe(6475)
    expect(drag("move", 5000)).toMatchObject({ startMs: 4900, endMs: 6500 })
    expect(drag("move", -1000)).toMatchObject({ startMs: 2700, endMs: 4300 })
  })
  it("prefers a phrase break when manually dividing a line", () => {
    expect(splitText("The leaves did the rest.", 0.46)).toEqual(["The leaves", "did the rest."])
    const pair = splitText("剩下的，就交给树叶。", 0.5)
    expect(joinText(...pair)).toBe("剩下的，就交给树叶。")
    expect(splitText("", 0.5)).toEqual(["", ""])
    expect(() => splitText("好", 0.5)).toThrow(/太短/)
  })
})

describe("Chinese script conversion", () => {
  it("previews only differing unlocked text and leaves source timing and translations intact", async () => {
    const { cues } = draft()
    const mixed = { ...cues[0], text: "我們回家了。", translation: "We went home." }
    const change = await scriptChange(
      [mixed, { ...cues[1], text: "檔案", locked: true }, newCue(8000, 8500, "EN")],
      "text",
      "cn",
    )
    expect(change.before).toEqual([mixed])
    expect(change.after).toEqual([{ ...mixed, text: "我们回家了。" }])
    expect(mixed.text).toBe("我們回家了。")
  })
  it("converts only the requested language track", async () => {
    const cue = { ...newCue(0, 3000, "树叶"), translation: "今天的天气很好。" }
    for (const target of ["hk", "tw"] as const) {
      const { after } = await scriptChange([cue], "translation", target)
      expect(after).toEqual([{ ...cue, translation: "今天的天氣很好。" }])
    }
  })
})
