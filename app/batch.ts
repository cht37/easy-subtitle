import { create } from "zustand"
import { api, native, samples, type BatchPaths } from "./api"
import { languages, needsNewDraft, type ProjectInfo, type RecognitionMode, type Sample } from "./domain"

export type RowStatus =
  "checking" | "ready" | "running" | "writing" | "done" | "existing" | "failed" | "silent" | "cancelled"

export type BatchRow = {
  id: string
  path: string
  // The inspection ID is temporary. Only projectId may be opened in the editor.
  info?: ProjectInfo
  projectId?: string
  status: RowStatus
  track?: number
  language?: string
  newDraft?: boolean
  processed?: number
  count?: number
  error?: string
  output?: string
  exportError?: string
  sample?: Sample
  // Preserve this entry until its media has actually been checked on launch.
  previous?: Entry
  stage?: ProjectInfo["stage"]
}
type Batch = {
  visible: boolean
  rows: BatchRow[]
  language: string
  sidecars: boolean
  phase: "idle" | "checking" | "running" | "pausing" | "stopping"
  job?: { id: string; row: string; cancelling: boolean }
  paused: boolean
  exporting: boolean
  notice: string
  trackRow?: string
}

const savedKey = "ez-subtitle.batch.v1"
type Entry = Pick<
  BatchRow,
  "path" | "projectId" | "track" | "language" | "newDraft" | "output" | "exportError"
> & {
  key?: string
  status: RowStatus
}
function restore() {
  if (!native) return
  try {
    const data = JSON.parse(localStorage.getItem(savedKey) ?? "null")
    if (Array.isArray(data?.entries) && data.entries.every((e: Entry) => typeof e?.path === "string")) {
      return data as { language: string; sidecars: boolean; entries: Entry[] }
    }
  } catch {
    // Storage may be disabled in a private WebView.
  }
}
const saved = restore()
export const useBatch = create<Batch>(() => ({
  visible: false,
  rows:
    saved?.entries.map((previous) => ({
      id: crypto.randomUUID(),
      path: previous.path,
      projectId: previous.projectId,
      status: "checking",
      previous,
    })) ?? [],
  language: saved && Object.hasOwn(languages, saved.language) ? saved.language : "auto",
  sidecars: saved?.sidecars === true,
  phase: "idle",
  paused: false,
  exporting: false,
  notice: "",
}))
export const batch = useBatch.getState
export const setBatch = useBatch.setState
export const batchBusy = (s: Batch) => s.phase !== "idle" || s.exporting
export const filename = (path: string) => path.split(/[\\/]/).at(-1) ?? path
export const retryable = (r: BatchRow) => ["failed", "cancelled", "silent"].includes(r.status)
export const finished = (r: BatchRow) => r.status === "done" || r.status === "existing"
export function summary(rows: BatchRow[]) {
  const ready = rows.filter((r) => r.status === "ready").length
  const checking = rows.filter((r) => r.status === "checking").length
  const completed = rows.filter(finished).length
  const issues = rows.filter((r) => retryable(r) || r.exportError).length
  const current = rows.find((r) => r.status === "running" || r.status === "writing")
  const duration = rows.reduce((sum, r) => sum + (r.info?.media.durationMs ?? 0), 0)
  const settled = rows.filter((r) => finished(r) || retryable(r)).length
  const fraction = current?.info?.media.durationMs
    ? Math.min(1, (current.processed ?? 0) / current.info.media.durationMs)
    : 0
  // A corrupt input skipped at inspection shouldn't move the progress bar.
  const total = completed + ready + checking + (current ? 1 : 0)
  return {
    ready,
    checking,
    completed,
    issues,
    current,
    duration,
    settled,
    progress: (completed + fraction) / (total || 1),
  }
}

function persist() {
  if (!native) return
  const { rows, language, sidecars } = batch()
  try {
    if (!rows.length) {
      localStorage.removeItem(savedKey)
      return
    }
    // No transcripts, thumbnails or raw media in the queue snapshot.
    const entries = rows.map(
      ({ path, projectId, info, status, track, language, newDraft, output, exportError, previous }) =>
        previous ?? {
          path,
          projectId,
          key: info?.importKey,
          status,
          track,
          language,
          newDraft,
          output,
          exportError,
        },
    )
    localStorage.setItem(savedKey, JSON.stringify({ language, sidecars, entries }))
  } catch {
    setBatch({ notice: "无法保存队列，下次启动需重新添加文件。已出稿的项目不受影响。" })
  }
}

export function configure(values: Partial<Pick<Batch, "language" | "sidecars">>) {
  if (batchBusy(batch())) return
  setBatch(values)
  persist()
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const rowById = (id: string) => batch().rows.find((r) => r.id === id)
function patch(id: string, changes: Partial<BatchRow>, save = true) {
  setBatch((s) => ({ rows: s.rows.map((r) => (r.id === id ? { ...r, ...changes } : r)) }))
  if (save) persist()
}
export function editRow(id: string, changes: Pick<BatchRow, "language" | "track">) {
  if (rowById(id)?.status === "ready") patch(id, changes)
}

function release(rows: BatchRow[]) {
  if (!native) return
  const ids = rows.flatMap((r) => (r.info ? [r.info.id] : []))
  if (ids.length) void api.releaseBatch(ids).catch(() => {})
}
export function removeRows(remove: (r: BatchRow) => boolean) {
  const removed = batch().rows.filter((r) => !["running", "writing"].includes(r.status) && remove(r))
  if (!removed.length) return
  const ids = new Set(removed.map((r) => r.id))
  const rows = batch().rows.filter((r) => !ids.has(r.id))
  setBatch({
    rows,
    notice: "",
    paused: batch().paused && rows.some((r) => r.status === "ready" || r.status === "checking"),
  })
  release(removed)
  persist()
}
export function moveFirst(id: string) {
  const { rows } = batch()
  const row = rowById(id)
  if (row?.status !== "ready") return
  const first = rows.findIndex((r) => r.status === "ready")
  const next = rows.filter((r) => r !== row)
  next.splice(first, 0, row)
  setBatch({ rows: next })
  persist()
}

const normalize = (p: string) => p.replaceAll("\\", "/").toLowerCase()
const pending: { id: string; retry?: boolean }[] = []
let workers = 0
async function inspect(id: string, retry = false) {
  const row = rowById(id)
  if (!row) return
  const { previous } = row
  try {
    const { info, existing: result, count } = await api.inspect(row.path, previous?.projectId, previous?.key)
    if (!rowById(id)) {
      await api.releaseBatch([info.id])
      return
    }
    if (info.importKey && batch().rows.some((r) => r.id !== id && r.info?.importKey === info.importKey)) {
      removeRows((r) => r.id === id)
      setBatch({ notice: "已跳过重复文件" })
      await api.releaseBatch([info.id])
      return
    }
    const same = previous?.key === info.importKey && !!previous?.key
    const old = same ? previous : undefined
    const track =
      info.media.tracks.find((t) => t.index === (old?.track ?? result?.track))?.index ?? info.track
    const changes: Partial<BatchRow> = {
      previous: undefined,
      info,
      projectId: result?.id,
      track: track ?? undefined,
      language: old?.language ?? row.language,
      status: "ready",
      newDraft: row.newDraft || old?.newDraft,
      error: undefined,
      output: undefined,
      exportError: undefined,
      processed: 0,
      count: undefined,
    }
    if (result?.stage === "complete" && !changes.newDraft) {
      const completed = old?.projectId === result.id && old.status !== "existing"
      Object.assign(changes, {
        status: completed ? "done" : "existing",
        count: count ?? undefined,
        output: old?.projectId === result.id ? old.output : undefined,
        exportError: old?.projectId === result.id ? old.exportError : undefined,
      })
    } else if (result && result.revision > 0) {
      // A manually corrected partial draft must never be retried in place.
      changes.newDraft = true
    } else if (
      old &&
      !retry &&
      old.status !== "ready" &&
      result &&
      ["failed", "cancelled", "silent"].includes(result.stage)
    ) {
      Object.assign(changes, {
        status: result.stage,
        error: result.error ?? undefined,
        count: count ?? undefined,
      })
    }
    if (!retry && previous?.key && !same) {
      Object.assign(changes, { previous, status: "failed", error: "原文件已变化，请确认后重新排队" })
    } else if (track == null) {
      Object.assign(changes, { status: "failed", error: "没有音轨，无法识别人声" })
    }
    patch(id, changes, false)
  } catch (e) {
    if (rowById(id)) patch(id, { status: "failed", error: errorText(e) }, false)
  }
}
function checkFiles() {
  // Bound simultaneous ffprobe processes, even when several drops overlap.
  while (workers < 2 && pending.length) {
    const { id, retry } = pending.shift()!
    workers++
    void inspect(id, retry).finally(() => {
      workers--
      checkFiles()
      if (!workers) persist()
    })
  }
}
let restored = false
export function showQueue(language: string) {
  if (!batch().rows.length) setBatch({ language })
  setBatch({ visible: true })
  if (restored) return
  restored = true
  for (const row of batch().rows) if (row.previous) pending.push({ id: row.id })
  checkFiles()
}

export function addPaths({ paths, skipped, folders }: BatchPaths) {
  const known = new Set(batch().rows.map((r) => normalize(r.path)))
  const added: BatchRow[] = []
  // Keep a multi-selection's order. Folder enumeration has no stable order,
  // so put "第 2 集" before "第 10 集" using the local file-name collation.
  const ordered = folders
    ? [...paths].sort(new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare)
    : paths
  for (const path of ordered) {
    const key = normalize(path)
    if (known.has(key)) continue
    known.add(key)
    added.push({ id: crypto.randomUUID(), path, status: "checking" })
  }
  const duplicates = paths.length - added.length
  const notice = !paths.length
    ? "没有找到可读取的音视频文件"
    : [
        duplicates && "已跳过 " + duplicates + " 个重复文件",
        skipped && "已略过 " + skipped + " 项（子文件夹、非音视频或不可读）",
      ]
        .filter(Boolean)
        .join("，")
  setBatch((s) => ({ rows: [...s.rows, ...added], notice }))
  persist()
  pending.push(...added.map(({ id }) => ({ id })))
  checkFiles()
}

export function requeue(rows: BatchRow[], newDraft = false) {
  if (batchBusy(batch())) return
  const retry = rows.filter((r) => !r.sample && (retryable(r) || (newDraft && finished(r))))
  const ids = new Set(retry.map((r) => r.id))
  release(retry)
  for (const { id } of retry) pending.push({ id, retry: true })
  setBatch((s) => ({
    notice: "",
    rows: s.rows.map((row): BatchRow => {
      if (!ids.has(row.id)) return row
      const { id, path, language, track, projectId } = row
      const previous: Entry = {
        path,
        language,
        track,
        projectId,
        key: row.info?.importKey,
        status: "ready",
        newDraft,
      }
      return {
        id,
        path,
        language,
        track,
        projectId,
        status: "checking",
        previous: row.previous ?? previous,
        newDraft,
      }
    }),
  }))
  persist()
  checkFiles()
}

export function addSamples() {
  if (native) return
  const added = (["color", "iceland"] as Sample[])
    .filter((sample) => !batch().rows.some((r) => r.sample === sample))
    .map((sample): BatchRow => {
      const id = crypto.randomUUID()
      const name = samples[sample].title
      return {
        id,
        path: name + ".mp4",
        status: "ready",
        sample,
        info: {
          id,
          name,
          stage: "waiting",
          track: null,
          language: "en",
          detectedLanguage: "en",
          jobId: null,
          error: null,
          processedMs: 0,
          revision: 0,
          updatedAt: 0,
          media: {
            sample,
            path: null,
            durationMs: 38000,
            videoCodec: "h264",
            width: 1440,
            height: 810,
            tracks: [],
          },
        },
      }
    })
  setBatch((s) => ({ rows: [...s.rows, ...added] }))
}

export async function exportRows(rows: BatchRow[], chooseFolder = true) {
  if (batch().exporting || (chooseFolder && batchBusy(batch())) || !native) return
  const ids = rows.flatMap((r) => (r.projectId ? [r.projectId] : []))
  if (!ids.length) return
  setBatch({ exporting: true, notice: "" })
  try {
    const results = await api.exportBatch(ids, chooseFolder)
    if (!results) return
    const byProject = new Map(results.map((r) => [r.id, r]))
    setBatch((s) => ({
      rows: s.rows.map((row) => {
        const result = row.projectId && byProject.get(row.projectId)
        return result
          ? { ...row, output: result.path ?? row.output, exportError: result.error ?? undefined }
          : row
      }),
    }))
    if (chooseFolder) {
      const paths = results.flatMap((r) => (r.path ? [r.path] : []))
      const path = paths.at(-1)
      if (!path) setBatch({ notice: "导出失败，请检查输出文件夹或更换保存位置。" })
      else return { path, count: paths.length, failed: results.length - paths.length }
    }
  } catch (e) {
    if (chooseFolder) setBatch({ notice: "导出失败 · " + errorText(e) })
    else for (const row of rows) patch(row.id, { exportError: errorText(e) }, false)
  } finally {
    setBatch({ exporting: false })
    persist()
  }
}

export async function stopBatch(all: boolean) {
  const { job, phase } = batch()
  if (!["running", "pausing"].includes(phase)) return
  if (all) setBatch({ phase: "stopping" })
  if (!job || job.cancelling) return
  setBatch({ job: { ...job, cancelling: true } })
  try {
    await api.stop(job.id)
  } catch (error) {
    if (batch().job?.id === job.id)
      setBatch({ job, phase: all ? "pausing" : phase, notice: errorText(error) })
  }
}

async function processRow(row: BatchRow, mode: RecognitionMode) {
  const id = row.id
  const jobId = crypto.randomUUID()
  const language = row.language ?? batch().language
  const cancelling = () => batch().job?.cancelling || batch().phase === "stopping"
  setBatch({ job: { id: jobId, row: id, cancelling: false } })
  patch(id, { status: "running", stage: "waiting", processed: 0, count: 0, error: undefined })
  try {
    if (row.sample) {
      // Browser preview only opens existing sample scripts. No simulated ASR.
      const sample = await api.sample(row.sample)
      patch(id, { status: "done", projectId: sample.info.id, count: sample.cues.length })
      return
    }
    if (!row.info || row.track === undefined) throw Error("请重新检查音轨")
    let project = await api.batchProject(row.info.id, row.projectId)
    if (needsNewDraft(project)) {
      if (!row.newDraft && project.info.stage === "complete") {
        patch(id, { status: "existing", projectId: project.info.id, count: project.cues.length })
        return
      }
      if (cancelling()) return
      project = await api.fork(project.info.id)
    }
    const projectId = project.info.id
    patch(id, { projectId, newDraft: false })
    if (cancelling()) return
    let count = 0
    const done = await api.start(projectId, jobId, row.track, language, mode, (delta) => {
      if (batch().job?.id !== jobId || delta.info.jobId !== jobId || delta.info.id !== projectId) return
      if (cancelling()) {
        // The first stop may have arrived just before the host registered the job.
        void api.stop(jobId).catch(() => {})
        return
      }
      count += delta.cues.length
      patch(id, { stage: delta.info.stage, processed: delta.info.processedMs, count }, false)
    })
    const { stage, error, processedMs } = done.info
    const status =
      stage === "complete"
        ? "done"
        : stage === "silent"
          ? "silent"
          : stage === "cancelled"
            ? "cancelled"
            : "failed"
    // A host-initiated cancellation (e.g. a closing window) must not start
    // another inference before the native process exits.
    if (status === "cancelled" && !cancelling()) setBatch({ phase: "stopping" })
    const write = status === "done" && batch().sidecars
    patch(id, {
      status: write ? "writing" : status,
      stage,
      processed: processedMs,
      count: done.cues.length,
      error: error ?? undefined,
    })
    if (write) {
      await exportRows([rowById(id)!], false)
      patch(id, { status: "done" })
    }
  } catch (e) {
    patch(id, { status: cancelling() ? "cancelled" : "failed", error: errorText(e) })
  } finally {
    if (rowById(id)?.status === "running") patch(id, { status: "cancelled" })
    setBatch({ job: undefined })
  }
}

// Only this loop owns the inference worker. Re-read the queue after every
// result so removing, reprioritising and cancelling cannot start a stale row.
export async function runQueue(mode: RecognitionMode, onResult: () => void) {
  if (batchBusy(batch()) || !batch().rows.some((r) => r.status === "ready")) return
  setBatch({ phase: "running", paused: false, notice: "" })
  try {
    while (batch().phase === "running") {
      const next = batch().rows.find((r) => r.status === "ready" || r.status === "checking")
      if (!next) break
      if (next.status === "checking") {
        // Files dropped mid-run stay in their original order even if ffprobe
        // finishes the next shorter item first.
        await new Promise<void>((resolve) => {
          const unsubscribe = useBatch.subscribe((s) => {
            if (s.phase === "running" && s.rows.includes(next)) return
            unsubscribe()
            resolve()
          })
        })
        continue
      }
      await processRow(next, mode)
      onResult()
    }
  } finally {
    const paused =
      batch().phase !== "running" && batch().rows.some((r) => r.status === "ready" || r.status === "checking")
    setBatch({ phase: "idle", job: undefined, paused })
    persist()
  }
}
