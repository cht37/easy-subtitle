import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, type BatchInspection } from "./api"
import {
  addPaths,
  batch,
  exportRows,
  removeRows,
  runQueue,
  setBatch,
  stopBatch,
  summary,
  useBatch,
  type BatchRow,
} from "./batch"
import { newCue, type Project, type Stage } from "./domain"

vi.mock("./api", () => ({
  native: true,
  api: {
    inspect: vi.fn(),
    releaseBatch: vi.fn(),
    batchProject: vi.fn(),
    fork: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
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
const storage = { getItem: vi.fn(), removeItem: vi.fn(), setItem: vi.fn() }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal("localStorage", storage)
  setBatch(useBatch.getInitialState(), true)
  vi.mocked(api.releaseBatch).mockResolvedValue()
  vi.mocked(api.stop).mockResolvedValue(true)
  open.mockImplementation(async (id) => project(id))
  start.mockImplementation(async (id, job) => project(id, "complete", job))
})

afterEach(() => vi.unstubAllGlobals())

describe("batch recognition", () => {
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
    removed.resolve({ info: project("removed").info, existing: null, count: null })
    await vi.waitFor(() => expect(api.releaseBatch).toHaveBeenCalledWith(["removed"]))
    expect(batch().phase).toBe("running")
    late.resolve({ info: project("late").info, existing: null, count: null })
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
    expect(write).toHaveBeenCalledWith(["new"], false)
    expect(batch().rows).toMatchObject([{ status: "existing" }, { status: "done", exportError: "read-only" }])
    expect(summary(batch().rows)).toMatchObject({ completed: 2, issues: 1 })
    write.mockResolvedValue([{ id: "new", path: "D:/out.srt", error: null }])
    await exportRows([batch().rows[1]])
    expect(summary(batch().rows).issues).toBe(0)
    expect(batch().rows[1].output).toBe("D:/out.srt")
  })
})
