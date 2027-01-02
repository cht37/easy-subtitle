import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, type BatchInspection } from "./api"
import {
  addPaths,
  batch,
  canTranslate,
  configure,
  editRow,
  exportRows,
  removeRows,
  runQueue,
  setBatch,
  stopBatch,
  summary,
  syncBatchProject,
  useBatch,
  type BatchRow,
} from "./batch"
import { applyEdit, newCue, type Project, type Stage } from "./domain"
import { download, get, set, startBatch, useStudio } from "./studio"
import type { TranslationReport } from "./translation"

vi.mock("./api", () => ({
  native: true,
  api: {
    inspect: vi.fn(),
    releaseBatch: vi.fn(),
    batchProject: vi.fn(),
    fork: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    translate: vi.fn(),
    finishBatchTranslation: vi.fn(),
    edit: vi.fn(),
    models: vi.fn(),
    download: vi.fn(),
    list: vi.fn(),
    exportBatch: vi.fn(),
  },
}))

function project(id: string, stage: Stage = "waiting", jobId: string | null = null): Project {
  return {
    info: {
      id,
      name: id,
      stage,
      jobId,
      importKey: id,
      track: 2,
      language: "auto",
      detectedLanguage: null,
      error: null,
      processedMs: 0,
      revision: 0,
      updatedAt: 0,
      media: {
        path: id + ".wav",
        durationMs: 10000,
        sample: null,
        width: 0,
        height: 0,
        videoCodec: null,
        tracks: [{ index: 2, codec: "pcm", channels: 1, isDefault: true, language: null, title: null }],
      },
    },
    cues: stage === "complete" ? [newCue(10, 500, "private transcript")] : [],
  }
}

function ready(id: string): BatchRow {
  return { id, status: "ready", path: id + ".wav", track: 2, info: project(id).info }
}

function inspection(id: string, subtitles: BatchInspection["subtitles"] = null): BatchInspection {
  return { info: project(id).info, subtitles, existing: null, count: null, translated: 0, missing: 0 }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const start = vi.mocked(api.start)
const open = vi.mocked(api.batchProject)
const inspect = vi.mocked(api.inspect)
const write = vi.mocked(api.exportBatch)
const translate = vi.mocked(api.translate)
const edit = vi.mocked(api.edit)
const models = vi.mocked(api.models)
const storage = { getItem: vi.fn(), removeItem: vi.fn(), setItem: vi.fn() }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal("localStorage", storage)
  vi.stubGlobal("window", { cancelAnimationFrame: vi.fn() })
  setBatch(useBatch.getInitialState(), true)
  set(useStudio.getInitialState(), true)
  vi.mocked(api.releaseBatch).mockResolvedValue()
  vi.mocked(api.stop).mockResolvedValue(true)
  vi.mocked(api.finishBatchTranslation).mockResolvedValue(false)
  open.mockImplementation(async (id) => project(id))
  start.mockImplementation(async (id, job) => project(id, "complete", job))
  vi.mocked(api.list).mockResolvedValue([])
  models.mockResolvedValue({ missingBytes: 0, directory: "models" })
  edit.mockImplementation(async (project, change) => applyEdit(project, change))
})

afterEach(() => vi.unstubAllGlobals())

function report(translations: Record<string, string>, extra?: Partial<TranslationReport>): TranslationReport {
  return { translations, skipped: 0, stopped: false, error: null, ...extra }
}

function existing(id: string): BatchRow {
  return { ...ready(id), status: "existing", projectId: id, count: 1, translated: 0, missing: 1 }
}

describe("optional batch translation", () => {
  it("preflights both models separately before a new recognition-and-translation run", async () => {
    setBatch({ visible: true, rows: [ready("one")] })
    configure({ target: "zh" })
    const missingModel = { missingBytes: 1, directory: "local" }
    const prepared = { ...missingModel, missingBytes: 0 }
    models
      .mockResolvedValueOnce(missingModel)
      .mockResolvedValueOnce(prepared)
      .mockResolvedValueOnce(prepared)
      .mockResolvedValueOnce(missingModel)
    vi.mocked(api.download).mockResolvedValue(true)
    await startBatch()
    expect(get().modal).toBe("prepare")
    await download()
    expect(vi.mocked(api.download).mock.calls.map(([, group]) => group)).toEqual(["speech"])
    expect(get().modal).toBe("batchTranslation")
    expect(open).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(batch().rows[0].status).toBe("ready")
    translate.mockImplementationOnce(async ({ cues }) => report({ [cues[0].id]: "天氣" }))
    await download()
    expect(vi.mocked(api.download).mock.calls.map(([, group]) => group)).toEqual(["speech", "translation"])
    expect(edit.mock.calls[0][1].insert[0].translation).toBe("天气")
    expect(write).not.toHaveBeenCalled()
  })

  it("checks only the required groups and never downloads or starts a job without consent", async () => {
    setBatch({ visible: true, rows: [ready("one")] })
    expect(batch().target).toBeUndefined()
    expect(batch().content).toBe("source")
    await startBatch()
    expect(models.mock.calls.map(([group]) => group)).toEqual(["speech"])
    expect(translate).not.toHaveBeenCalled()

    configure({ target: "ja" })
    models.mockResolvedValueOnce({ missingBytes: 10, directory: "local" })
    await startBatch(true)
    expect(models.mock.calls.map(([group]) => group)).toEqual(["speech", "translation"])
    expect(get().modal).toBe("batchTranslation")
    expect(batch().phase).toBe("idle")
    expect(api.download).not.toHaveBeenCalled()
    expect(translate).not.toHaveBeenCalled()
    vi.mocked(api.download).mockResolvedValueOnce(false)
    await download()
    expect(get().modal).toBe("batchTranslation")
    expect(translate).not.toHaveBeenCalled()

    vi.mocked(api.download).mockResolvedValueOnce(true)
    open.mockResolvedValueOnce(project("one", "complete"))
    translate.mockImplementationOnce(async ({ cues }) => report({ [cues[0].id]: "雨です" }))
    await download()
    expect(api.download).toHaveBeenCalledWith(expect.any(Function), "translation")
    expect(start).toHaveBeenCalledTimes(1)
    expect(translate).toHaveBeenCalledTimes(1)
    expect(batch().rows[0]).toMatchObject({ status: "done", translated: 1, missing: 0 })
    expect(get().modal).toBeNull()
  })

  it("runs ASR, localized translation, revision-checked save and sidecar in order per new file", async () => {
    setBatch({ rows: [ready("one"), existing("old"), ready("two")] })
    configure({ target: "tw", sidecars: true })
    expect(batch().content).toBe("both")
    const first = deferred<TranslationReport>()
    translate
      .mockReturnValueOnce(first.promise)
      .mockImplementationOnce(async ({ cues }) => report({ [cues[0].id]: "下雨了。" }))
    write.mockImplementation(async ([id]) => [{ id, path: id + ".srt", error: null }])
    const running = runQueue("fast", () => {})
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(1))
    const [one, job, request, progress] = translate.mock.calls[0]
    expect(request).toEqual({ target: "tw" })
    expect(job).not.toBe(start.mock.calls[0][1])
    expect(start).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()
    expect(summary(batch().rows).progress).toBe(0.5)
    progress({ done: 1, total: 1, source: "private transcript", translation: "秘密" })
    expect(summary(batch().rows).progress).toBeCloseTo(2 / 3)
    configure({ target: undefined })
    removeRows((r) => r.id === "one")
    expect(batch().target).toBe("tw")
    first.resolve(report({ [one.cues[0].id]: "今天的天气很好。" }))
    await running
    progress({ done: 0, total: 1, source: "", translation: "" })
    expect(edit.mock.calls[0][1]).toEqual({
      revision: one.info.revision,
      removeIds: [one.cues[0].id],
      insert: [{ ...one.cues[0], translation: "今天的天氣很好。" }],
    })
    expect(edit.mock.invocationCallOrder[0]).toBeLessThan(write.mock.invocationCallOrder[0])
    const finish = vi.mocked(api.finishBatchTranslation)
    expect(finish).toHaveBeenNthCalledWith(1, job)
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(finish.mock.invocationCallOrder[0])
    expect(finish.mock.invocationCallOrder[0]).toBeLessThan(start.mock.invocationCallOrder[1])
    expect(write.mock.calls).toEqual([
      [["one"], false, "both"],
      [["two"], false, "both"],
    ])
    expect(batch().rows.map((r) => r.status)).toEqual(["done", "existing", "done"])
    expect(batch().rows[0].translation).toBeUndefined()
    expect(JSON.stringify(storage.setItem.mock.calls)).not.toMatch(/private transcript|秘密|天气|天氣/)
    expect(JSON.parse(storage.setItem.mock.calls.at(-1)![1])).toMatchObject({ target: "tw", content: "both" })
    configure({ content: "translation" })
    await exportRows([batch().rows[0]])
    expect(write).toHaveBeenLastCalledWith(["one"], true, "translation")
    configure({ target: undefined })
    expect(batch().content).toBe("source")
    expect(batch().rows.map((r) => r.lastTarget)).toEqual(["tw", undefined, "tw"])
    expect(JSON.parse(storage.setItem.mock.calls.at(-1)![1]).entries[0].lastTarget).toBe("tw")
  })

  it("stops just the active translator, keeps partial work and fills the remaining unlocked lines without ASR", async () => {
    const clip = project("clip", "complete")
    clip.cues.push(newCue(500, 800, "later"), { ...newCue(801, 900, "locked"), locked: true })
    setBatch({ rows: [ready("clip"), ready("next")] })
    configure({ target: "ja", sidecars: true })
    start.mockResolvedValueOnce(clip)
    const pending = deferred<TranslationReport>()
    translate
      .mockReturnValueOnce(pending.promise)
      .mockImplementationOnce(async ({ cues }) => report({ [cues[0].id]: "次" }))
    const running = runQueue("dialogue", () => {})
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(1))
    await stopBatch(false)
    expect(api.stop).toHaveBeenCalledWith(translate.mock.calls[0][1])
    pending.resolve(report({ [clip.cues[0].id]: "最初" }, { stopped: true }))
    await running
    expect(write.mock.calls).toEqual([[["next"], false, "both"]])
    expect(summary(batch().rows)).toMatchObject({ completed: 2, issues: 1 })
    expect(batch().rows.filter(canTranslate)).toMatchObject([{ id: "clip", translated: 1, missing: 1 }])
    const saved = await edit.mock.results[0].value
    open.mockResolvedValueOnce(saved)
    const [first, second, locked] = clip.cues
    translate.mockResolvedValueOnce(
      report({ [first.id]: "replace", [second.id]: "後", [locked.id]: "ignored" }),
    )
    await runQueue("dialogue", () => {}, true)
    expect(open).toHaveBeenLastCalledWith("clip", "clip", true)
    expect(start).toHaveBeenCalledTimes(2)
    expect(api.fork).not.toHaveBeenCalled()
    expect(edit).toHaveBeenLastCalledWith(saved, {
      revision: 1,
      removeIds: [second.id],
      insert: [{ ...second, translation: "後" }],
    })
    expect(batch().rows[0]).toMatchObject({ status: "done", translated: 2, missing: 0 })
    expect(summary(batch().rows).issues).toBe(0)
    expect(write).toHaveBeenLastCalledWith(["clip"], false, "both")
  })

  it("keeps recognized drafts on translation and save failures, and skips silent inputs", async () => {
    setBatch({ rows: ["silent", "fail", "skip", "conflict"].map(ready) })
    configure({ target: "ja", sidecars: true })
    start.mockResolvedValueOnce(project("silent", "silent"))
    translate
      .mockRejectedValueOnce(Error("offline model failed"))
      .mockResolvedValueOnce(report({}, { skipped: 1 }))
      .mockImplementationOnce(async ({ cues }) => report({ [cues[0].id]: "次" }))
    edit.mockRejectedValueOnce(Error("revision changed"))
    await runQueue("fast", () => {})
    expect(translate).toHaveBeenCalledTimes(3)
    expect(write).not.toHaveBeenCalled()
    expect(batch().rows.map((r) => r.status)).toEqual(["silent", "done", "done", "done"])
    expect(summary(batch().rows)).toMatchObject({ completed: 3, issues: 4 })
    expect(batch().rows[3].translationError).toContain("revision changed")
    const fixed = project("fail", "complete")
    fixed.cues[0].translation = "手動"
    syncBatchProject(fixed)
    expect(summary(batch().rows).issues).toBe(3)
    expect(
      batch()
        .rows.filter(canTranslate)
        .map((r) => r.id),
    ).toEqual(["skip", "conflict"])
  })

  it("does not start another job after a native stop, or pick up new inputs during a fill-only run", async () => {
    setBatch({ rows: [existing("current"), existing("next"), ready("new")], target: "ja" })
    open.mockResolvedValueOnce(project("current", "complete"))
    translate.mockResolvedValueOnce(report({}, { stopped: true }))
    await runQueue("fast", () => {}, true)
    expect(batch().paused).toBe(true)
    expect(translate).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
    expect(batch().rows.map((r) => r.status)).toEqual(["done", "existing", "ready"])
  })

  it("respects a close request received after inference while saving the last translation", async () => {
    setBatch({ rows: [ready("one"), ready("two")] })
    configure({ target: "ja" })
    translate.mockImplementationOnce(async ({ cues }) => report({ [cues[0].id]: "日" }))
    vi.mocked(api.finishBatchTranslation).mockResolvedValueOnce(true)
    await runQueue("film", () => {})
    expect(batch()).toMatchObject({
      phase: "idle",
      paused: true,
      rows: [{ status: "done", translated: 1 }, { status: "ready" }],
    })
    expect(start).toHaveBeenCalledTimes(1)
  })
})

describe("batch recognition", () => {
  it("can skip every file without preparing models and restore per-file settings", async () => {
    setBatch({ visible: true })
    inspect
      .mockResolvedValueOnce(inspection("film", "embedded"))
      .mockResolvedValueOnce(inspection("clip", "sidecar"))
    addPaths({ paths: ["film.mp4", "clip.mp4"], skipped: 0, folders: 0 })
    await vi.waitFor(() => expect(summary(batch().rows).ready).toBe(2))
    editRow(batch().rows[0].id, { language: "ja" })

    configure({ skipSubtitled: true })
    expect(batch().rows.map((r) => r.status)).toEqual(["skipped", "skipped"])
    expect(summary(batch().rows)).toMatchObject({ skipped: 2, settled: 2, ready: 0, completed: 0, issues: 0 })
    expect(JSON.parse(storage.setItem.mock.calls.at(-1)![1]).skipSubtitled).toBe(true)
    await startBatch()
    expect(models).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()

    configure({ skipSubtitled: false })
    expect(batch().rows).toMatchObject([{ status: "ready", language: "ja", track: 2 }, { status: "ready" }])
    await startBatch()
    expect(start.mock.calls.map(([id]) => id)).toEqual(["film", "clip"])
  })

  it("skips subtitled files added mid-run but keeps completed projects available", async () => {
    setBatch({ rows: [ready("first")] })
    configure({ skipSubtitled: true })
    inspect
      .mockResolvedValueOnce(inspection("film", "embedded"))
      .mockResolvedValueOnce({
        ...inspection("old", "sidecar"),
        existing: project("old", "complete").info,
        count: 1,
      })
      .mockResolvedValueOnce(inspection("next"))
    const running = runQueue("fast", () => {})
    addPaths({ paths: ["film.mp4", "old.mp4", "next.wav"], skipped: 0, folders: 0 })
    await running
    expect(open.mock.calls.map(([id]) => id)).toEqual(["first", "next"])
    expect(batch().rows.map((r) => r.status)).toEqual(["done", "skipped", "existing", "done"])
    expect(summary(batch().rows)).toMatchObject({ completed: 3, skipped: 1, progress: 1 })
  })

  it("restores the missing-audio warning when a subtitled video is no longer skipped", async () => {
    const video = inspection("video", "embedded")
    video.info.track = null
    video.info.media.tracks = []
    inspect.mockResolvedValueOnce(video)
    configure({ skipSubtitled: true })
    addPaths({ paths: ["video.mkv"], skipped: 0, folders: 0 })
    await vi.waitFor(() => expect(batch().rows[0].status).toBe("skipped"))
    configure({ skipSubtitled: false })
    expect(batch().rows[0]).toMatchObject({ status: "failed", error: "没有音轨，无法识别人声" })
    configure({ skipSubtitled: true })
    expect(batch().rows[0].status).toBe("skipped")
  })

  it("runs exactly one job, skips broken files, and respects file-specific language and track", async () => {
    const first = deferred<Project>()
    const observer = vi.fn()
    setBatch({
      rows: [ready("one"), ready("bad"), { ...ready("two"), track: 7, language: "en" }],
      language: "multi",
    })
    start.mockImplementationOnce(() => first.promise).mockRejectedValueOnce(Error("unreadable"))
    const running = runQueue("film", observer)
    await runQueue("film", observer)
    expect(start).toHaveBeenCalledTimes(1)
    const [, job, , , , receive] = start.mock.calls[0]
    receive(project("one", "complete", "late"))
    expect(batch().rows[0].count).toBe(0)
    first.resolve(project("one", "complete", job))
    await running
    expect(start.mock.calls.map(([id, , track, lang, mode]) => [id, track, lang, mode])).toEqual([
      ["one", 2, "multi", "film"],
      ["bad", 2, "multi", "film"],
      ["two", 7, "en", "film"],
    ])
    expect(batch().rows.map((r) => r.status)).toEqual(["done", "failed", "done"])
    expect(summary(batch().rows)).toMatchObject({ completed: 2, issues: 1, progress: 1 })
    expect(observer).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(storage.setItem.mock.calls)).not.toContain("private transcript")
  })

  it("waits for probes added during a run and never enqueues removed rows", async () => {
    const late = deferred<BatchInspection>()
    const removed = deferred<BatchInspection>()
    inspect.mockReturnValueOnce(late.promise).mockReturnValueOnce(removed.promise)
    setBatch({ rows: [ready("first")] })
    const running = runQueue("fast", () => {})
    addPaths({ paths: ["late.wav", "removed.wav", "late.wav"], skipped: 0, folders: 0 })
    expect(inspect).toHaveBeenCalledTimes(2)
    removeRows((r) => r.path === "removed.wav")
    removed.resolve(inspection("removed"))
    await vi.waitFor(() => expect(api.releaseBatch).toHaveBeenCalledWith(["removed"]))
    expect(batch().phase).toBe("running")
    late.resolve(inspection("late"))
    await running
    expect(start.mock.calls.map(([id]) => id)).toEqual(["first", "late"])
  })

  it("stops safely before the inference worker has registered a job", async () => {
    const attaching = deferred<Project>()
    open.mockReturnValueOnce(attaching.promise)
    setBatch({ rows: [ready("one"), ready("two")] })
    const running = runQueue("fast", () => {})
    await stopBatch(true)
    attaching.resolve(project("one"))
    await running
    expect(start).not.toHaveBeenCalled()
    expect(batch()).toMatchObject({
      phase: "idle",
      paused: true,
      rows: [{ status: "cancelled" }, { status: "ready" }],
    })
  })

  it("does not restart inference on a host shutdown", async () => {
    setBatch({ rows: [ready("one"), ready("two")] })
    start.mockImplementationOnce(async (id, job) => project(id, "cancelled", job))
    await runQueue("fast", () => {})
    expect(start).toHaveBeenCalledTimes(1)
    expect(batch().paused).toBe(true)
  })

  it("rechecks existing drafts at start and saves only new results", async () => {
    const existing = project("edited", "complete")
    existing.info.revision = 2
    open.mockResolvedValueOnce(existing).mockResolvedValueOnce(existing)
    vi.mocked(api.fork).mockResolvedValue(project("new"))
    write.mockResolvedValue([{ id: "new", path: null, error: "read-only" }])
    setBatch({ rows: [ready("old"), { ...ready("other"), newDraft: true }], sidecars: true })
    await runQueue("dialogue", () => {})
    expect(api.fork).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0][0]).toBe("new")
    expect(write).toHaveBeenCalledWith(["new"], false, "source")
    expect(translate).not.toHaveBeenCalled()
    expect(batch().rows).toMatchObject([{ status: "existing" }, { status: "done", exportError: "read-only" }])
    expect(summary(batch().rows)).toMatchObject({ completed: 2, issues: 1 })
    write.mockResolvedValue([{ id: "new", path: "D:/out.srt", error: null }])
    await exportRows([batch().rows[1]])
    expect(summary(batch().rows).issues).toBe(0)
    expect(batch().rows[1].output).toBe("D:/out.srt")
  })
})
