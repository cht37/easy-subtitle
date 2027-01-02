import { create } from "zustand"
import { api, native, samples, type BatchInspection, type BatchPaths } from "./api"
import { localizeResults } from "./conversion"
import {
  captionModes,
  languages,
  needsNewDraft,
  type CaptionMode,
  type Project,
  type ProjectInfo,
  type RecognitionMode,
  type Sample,
} from "./domain"
import { targets, translationChange, type Target } from "./translation"

export type RowStatus =
  | "checking"
  | "ready"
  | "skipped"
  | "running"
  | "queuedTranslation"
  | "translating"
  | "writing"
  | "done"
  | "existing"
  | "failed"
  | "silent"
  | "cancelled"

export type BatchRow = {
  id: string
  path: string
  // The inspection ID is temporary. Only projectId may be opened in the editor.
  info?: ProjectInfo
  subtitles?: BatchInspection["subtitles"]
  projectId?: string
  status: RowStatus
  track?: number
  language?: string
  newDraft?: boolean
  processed?: number
  count?: number
  translated?: number
  missing?: number
  lastTarget?: Target
  translationError?: string
  translation?: { target: Target; only: boolean; done: number; total: number }
  error?: string
  output?: string
  exportError?: string
  sample?: Sample
  // Preserve this entry until its media has actually been checked on launch.
  previous?: Entry
  stage?: ProjectInfo["stage"]
}
type BatchOptions = {
  language: string
  skipSubtitled: boolean
  sidecars: boolean
  target?: Target
  content: CaptionMode
}
type Batch = BatchOptions & {
  visible: boolean
  rows: BatchRow[]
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
  "path" | "projectId" | "track" | "language" | "newDraft" | "output" | "exportError" | "lastTarget"
> & {
  key?: string
  status: RowStatus
  incomplete?: boolean
}
function restore() {
  if (!native) return
  try {
    const data = JSON.parse(localStorage.getItem(savedKey) ?? "null")
    if (Array.isArray(data?.entries) && data.entries.every((e: Entry) => typeof e?.path === "string")) {
      return data as BatchOptions & { entries: Entry[] }
    }
  } catch {
    // Storage may be disabled in a private WebView.
  }
}
const saved = restore()
const validTarget = (target?: Target) => (target && Object.hasOwn(targets, target) ? target : undefined)
export const useBatch = create<Batch>(() => ({
  visible: false,
  rows:
    saved?.entries.map((previous) => ({
      id: crypto.randomUUID(),
      path: previous.path,
      projectId: previous.projectId,
      lastTarget: validTarget(previous.lastTarget),
      status: "checking",
      previous,
    })) ?? [],
  language: saved && Object.hasOwn(languages, saved.language) ? saved.language : "auto",
  skipSubtitled: saved?.skipSubtitled === true,
  sidecars: saved?.sidecars === true,
  target: validTarget(saved?.target),
  content: saved && Object.hasOwn(captionModes, saved.content) ? saved.content : "source",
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
export const processing = (r: BatchRow) => ["running", "translating", "writing"].includes(r.status)
export const needsAttention = (r: BatchRow) =>
  retryable(r) || (finished(r) && !!(r.translationError || r.exportError))
export const canTranslate = (r: BatchRow) => finished(r) && !r.sample && !!r.projectId && !!r.missing

function rowProgress(row: BatchRow) {
  if (row.status === "writing") return 1
  const { translation } = row
  // Reserve the second half for translation so switching stages never takes
  // a completed file back to 0%. A fill-only run has just one stage.
  if (row.status === "translating" && translation) {
    const fraction = translation.done / (translation.total || 1)
    return translation.only ? fraction : (1 + fraction) / 2
  }
  const duration = row.info?.media.durationMs
  const fraction = duration ? Math.min(1, (row.processed ?? 0) / duration) : 0
  return translation ? fraction / 2 : fraction
}

export function summary(rows: BatchRow[]) {
  const ready = rows.filter((r) => r.status === "ready" || r.status === "queuedTranslation").length
  const checking = rows.filter((r) => r.status === "checking").length
  const skipped = rows.filter((r) => r.status === "skipped").length
  const completed = rows.filter(finished).length
  const issues = rows.filter(needsAttention).length
  const current = rows.find(processing)
  const duration = rows.reduce((sum, r) => sum + (r.info?.media.durationMs ?? 0), 0)
  const pending = ready + checking + (current ? 1 : 0)
  const fraction = current ? rowProgress(current) : 0
  // Skipped and unreadable files have no work to contribute to the progress bar.
  const total = completed + pending
  return {
    ready,
    checking,
    skipped,
    completed,
    issues,
    current,
    duration,
    pending,
    settled: rows.length - pending,
    progress: (completed + fraction) / (total || 1),
  }
}

function persist() {
  if (!native) return
  const { rows, language, skipSubtitled, sidecars, target, content } = batch()
  try {
    if (!rows.length) {
      localStorage.removeItem(savedKey)
      return
    }
    // No transcripts, thumbnails or raw media in the queue snapshot.
    const entries = rows.map(
      ({
        path,
        projectId,
        info,
        status,
        track,
        language,
        newDraft,
        output,
        exportError,
        lastTarget,
        previous,
        translationError,
      }) =>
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
          lastTarget,
          incomplete: !!translationError || status === "translating" || (status === "running" && !!target),
        },
    )
    localStorage.setItem(
      savedKey,
      JSON.stringify({ language, skipSubtitled, sidecars, target, content, entries }),
    )
  } catch {
    setBatch({ notice: "无法保存队列，下次启动需重新添加文件。已出稿的项目不受影响。" })
  }
}

// Only reconsider staged inputs. A changed source, saved draft or failed job
// keeps its own status even if a matching subtitle was found.
function applySubtitleSetting(row: BatchRow, skip: boolean): BatchRow {
  if (!row.info || row.previous) return row
  const noAudio = row.track === undefined && !row.sample
  if (row.status !== "ready" && row.status !== "skipped" && !(noAudio && row.status === "failed")) return row
  if (skip && row.subtitles) return { ...row, status: "skipped", error: undefined }
  if (noAudio) return { ...row, status: "failed", error: "没有音轨，无法识别人声" }
  return row.status === "skipped" ? { ...row, status: "ready" } : row
}

export function configure(values: Partial<BatchOptions>) {
  if (batchBusy(batch())) return
  if ("target" in values && !!values.target !== !!batch().target) {
    values = { content: values.target ? "both" : "source", ...values }
  }
  const { skipSubtitled } = values
  if (skipSubtitled !== undefined && skipSubtitled !== batch().skipSubtitled) {
    const rows = batch().rows.map((row) => applySubtitleSetting(row, skipSubtitled))
    const paused = batch().paused && rows.some((r) => r.status === "ready" || r.status === "checking")
    setBatch({ ...values, rows, paused })
  } else setBatch(values)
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

function cueCounts({ cues }: Project) {
  let translated = 0
  let missing = 0
  for (const cue of cues) {
    if (cue.translation.trim()) translated++
    else if (!cue.locked) missing++
  }
  return { count: cues.length, translated, missing }
}

export function syncBatchProject(project: Project) {
  const row = batch().rows.find((r) => r.projectId === project.info.id)
  if (!row || processing(row) || row.status === "queuedTranslation") return
  const counts = cueCounts(project)
  if (row.count === counts.count && row.translated === counts.translated && row.missing === counts.missing)
    return
  patch(row.id, { ...counts, translationError: counts.missing ? row.translationError : undefined })
}

function release(rows: BatchRow[]) {
  if (!native) return
  const ids = rows.flatMap((r) => (r.info ? [r.info.id] : []))
  if (ids.length) void api.releaseBatch(ids).catch(() => {})
}
export function removeRows(remove: (r: BatchRow) => boolean) {
  const removed = batch().rows.filter((r) => !processing(r) && remove(r))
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
    const {
      info,
      subtitles,
      existing: result,
      count,
      translated,
      missing,
    } = await api.inspect(row.path, previous?.projectId, previous?.key)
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
    const changes: BatchRow = {
      ...row,
      previous: undefined,
      info,
      subtitles,
      projectId: result?.id,
      track: track ?? undefined,
      language: old?.language ?? row.language,
      status: "ready",
      newDraft: row.newDraft || old?.newDraft,
      error: undefined,
      output: undefined,
      exportError: undefined,
      lastTarget: undefined,
      processed: 0,
      count: undefined,
    }
    if (result?.stage === "complete" && !changes.newDraft) {
      const completed = old?.projectId === result.id && old.status !== "existing"
      Object.assign(changes, {
        status: completed ? "done" : "existing",
        count: count ?? undefined,
        translated,
        missing,
        lastTarget: old?.projectId === result.id ? validTarget(old.lastTarget) : undefined,
        translationError: completed && old.incomplete && missing ? "翻译未完成，可补译缺失字幕" : undefined,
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
      old.status !== "skipped" &&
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
    }
    patch(id, applySubtitleSetting(changes, batch().skipSubtitled), false)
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
    const results = await api.exportBatch(ids, chooseFolder, batch().content)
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
      if (!path) setBatch({ notice: "导出失败 · " + (results[0]?.error || "请检查输出文件夹或更换保存位置") })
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

const cancelling = () => batch().job?.cancelling || batch().phase === "stopping"

async function saveResult(id: string) {
  setBatch({ job: undefined })
  if (batch().sidecars) {
    patch(id, { status: "writing" })
    await exportRows([rowById(id)!], false)
  }
  patch(id, { status: "done", translation: undefined })
}

// Translation is a separate task on an already saved project. An interruption
// must never turn that project into a failed ASR attempt or trigger a re-fork.
async function translateRow(row: BatchRow, target: Target, recognized?: Project) {
  const { id } = row
  const jobId = crypto.randomUUID()
  const translation = { target, only: !recognized, done: 0, total: row.missing ?? 0 }
  let started = false
  setBatch({ job: { id: jobId, row: id, cancelling: false } })
  patch(id, { status: "translating", translation, lastTarget: target, translationError: undefined })
  try {
    if (!row.info || !row.projectId) throw Error("找不到原稿")
    const project = recognized ?? (await api.batchProject(row.info.id, row.projectId, true))
    if (project.info.id !== row.projectId || project.info.stage !== "complete") throw Error("请重新检查稿件")
    const counts = cueCounts(project)
    patch(id, { ...counts, translation: { ...translation, total: counts.missing } }, false)
    if (!counts.missing) {
      patch(id, { status: "done", translation: undefined })
      return
    }
    if (cancelling()) throw Error("翻译已停止")
    started = true
    const report = await api.translate(
      project,
      jobId,
      { target },
      ({ done, total }) => {
        if (batch().job?.id !== jobId) return
        if (cancelling()) {
          void api.stop(jobId).catch(() => {})
          return
        }
        // Keep text out of the queue and its localStorage snapshot.
        patch(id, { translation: { ...translation, done, total } }, false)
      },
      true,
    )
    if (report.stopped && !cancelling()) setBatch({ phase: "stopping" })
    setBatch({ job: undefined })
    const localized = await localizeResults(report.translations, target)
    const change = translationChange(project.cues, localized)
    // Commit against the task's own revision, even when a different project
    // is being proofread in the foreground. Save partial reports on stop too.
    const saved = change.after.length
      ? await api.edit(project, {
          revision: project.info.revision,
          removeIds: change.before.map((c) => c.id),
          insert: change.after,
        })
      : project
    const result = cueCounts(saved)
    // A previous export does not contain the newly saved translations.
    patch(id, change.after.length ? { ...result, output: undefined, exportError: undefined } : result, false)
    if (report.stopped || report.error || result.missing) {
      const reason = report.stopped ? "翻译已停止" : report.error || "部分字幕未译出"
      patch(id, { status: "done", translation: undefined, translationError: reason })
      return
    }
    await saveResult(id)
  } catch (e) {
    patch(id, {
      status: "done",
      translation: undefined,
      translationError: cancelling() ? "翻译已停止" : "翻译失败 · " + errorText(e),
    })
  } finally {
    setBatch({ job: undefined })
    if (started) {
      try {
        if (await api.finishBatchTranslation(jobId)) setBatch({ phase: "stopping" })
      } catch (e) {
        // A failed acknowledgement cannot invalidate a completed transcript.
        setBatch({ phase: "stopping", notice: "无法结束翻译任务 · " + errorText(e) })
      }
    }
  }
}

async function processRow(row: BatchRow, mode: RecognitionMode) {
  const id = row.id
  const jobId = crypto.randomUUID()
  const language = row.language ?? batch().language
  const { target } = batch()
  setBatch({ job: { id: jobId, row: id, cancelling: false } })
  patch(id, {
    status: "running",
    stage: "waiting",
    processed: 0,
    count: 0,
    error: undefined,
    translation: target ? { target, only: false, done: 0, total: 0 } : undefined,
  })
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
        patch(id, {
          status: "existing",
          projectId: project.info.id,
          ...cueCounts(project),
          translation: undefined,
        })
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
    patch(id, { stage, processed: processedMs, ...cueCounts(done), error: error ?? undefined }, false)
    if (status !== "done") patch(id, { status, translation: undefined })
    else if (target && cancelling())
      patch(id, { status, translation: undefined, translationError: "翻译已停止" })
    else if (target) await translateRow(rowById(id)!, target, done)
    else await saveResult(id)
  } catch (e) {
    patch(id, { status: cancelling() ? "cancelled" : "failed", error: errorText(e) })
  } finally {
    if (rowById(id)?.status === "running") patch(id, { status: "cancelled" })
    setBatch({ job: undefined })
  }
}

// Only this loop owns the inference worker. Re-read the queue after every
// result so removing, reprioritising and cancelling cannot start a stale row.
export async function runQueue(mode: RecognitionMode, onResult: () => void, fillOnly = false) {
  const { rows, target } = batch()
  if (batchBusy(batch())) return
  if (fillOnly ? !target || !rows.some(canTranslate) : !rows.some((r) => r.status === "ready")) return
  // Only an explicit fill operation can touch completed drafts. New drops
  // during that operation must wait for a separate speech model check.
  const drafts = new Map<string, BatchRow>()
  if (fillOnly) for (const row of rows) if (canTranslate(row)) drafts.set(row.id, row)
  setBatch({
    phase: "running",
    paused: false,
    notice: "",
    rows: fillOnly ? rows.map((r) => (drafts.has(r.id) ? { ...r, status: "queuedTranslation" } : r)) : rows,
  })
  try {
    while (batch().phase === "running") {
      if (fillOnly && target) {
        const next = batch().rows.find((r) => r.status === "queuedTranslation")
        if (!next) break
        await translateRow(next, target)
        onResult()
        continue
      }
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
    const remaining = batch().rows
    const paused =
      batch().phase !== "running" &&
      remaining.some((r) => ["ready", "checking", "queuedTranslation"].includes(r.status))
    setBatch({
      phase: "idle",
      job: undefined,
      paused,
      rows: remaining.map((r) => (r.status === "queuedTranslation" ? drafts.get(r.id)! : r)),
    })
    persist()
  }
}
