import { create } from "zustand"
import { api, native } from "./api"
import { isMac } from "./platform"
import {
  addPaths,
  addSamples,
  batch,
  batchBusy,
  canTranslate,
  processing,
  runQueue,
  setBatch,
  showQueue,
  summary,
  syncBatchProject,
} from "./batch"
import {
  applyEdit,
  atTime,
  canRetry,
  isActive,
  joinText,
  linesFor,
  needsNewDraft,
  newCue,
  recognitionModes,
  splitText,
  type Change,
  type CaptionMode,
  type Cue,
  type ModelStatus,
  type Project,
  type RecentProject,
  type RecognitionMode,
  type Sample,
} from "./domain"
import { player } from "./player"
import type { TranslationRequest, Target } from "./translation"

export type DialogName =
  | "import"
  | "export"
  | "edit"
  | "new"
  | "search"
  | "prepare"
  | "batchTranslation"
  | "track"
  | "batchTrack"
  | "delete"
  | "shortcuts"
  | "projects"
  | "offset"
  | "script"
  | "style"
  | "models"
  | "translate"
export type Filter = "all" | "locked" | "edited" | "issues"
export type Job = { id: string; projectId: string; stopping: boolean }
type Studio = {
  project: Project | null
  recent: RecentProject[]
  selectedId: string | null
  draft: Cue | null
  editing: Cue | null
  modal: DialogName | null
  filter: Filter
  query: string
  find: boolean
  history: Change[]
  future: Change[]
  sidebar: boolean
  precision: boolean
  timeline: boolean
  expanded: boolean
  grid: boolean
  captions: boolean
  snap: boolean
  subtitleSize: number
  subtitleBottom: number
  captionMode: CaptionMode
  translationPanel: boolean
  translationTarget: Target | null
  translationRequest: TranslationRequest | null
  translationBusy: boolean
  job: Job | null
  language: string
  recognitionMode: RecognitionMode
  track: number | null
  loading: string
  saving: boolean
  alert: string
  toast: string
  path: string
  models: ModelStatus | null
  batchTranslation: { status: ModelStatus; fillOnly: boolean } | null
  downloading: [number, number] | null
}

const modeKey = "ez-subtitle.recognitionMode"
function savedMode(): RecognitionMode | null {
  try {
    const mode = localStorage.getItem(modeKey)
    if (mode && Object.hasOwn(recognitionModes, mode)) return mode as RecognitionMode
  } catch {
    // A private WebView can disable local storage.
  }
  return null
}
const preference = savedMode()
let chooseInstalled = !preference
let checking: Promise<ModelStatus | undefined> | undefined

export const useStudio = create<Studio>(() => ({
  project: null,
  recent: [],
  selectedId: null,
  draft: null,
  editing: null,
  modal: null,
  filter: "all",
  query: "",
  find: false,
  history: [],
  future: [],
  sidebar: true,
  precision: false,
  timeline: true,
  expanded: false,
  grid: false,
  captions: true,
  snap: true,
  subtitleSize: 100,
  subtitleBottom: 7,
  captionMode: "both",
  translationPanel: false,
  translationTarget: null,
  translationRequest: null,
  translationBusy: false,
  job: null,
  language: "auto",
  recognitionMode: preference ?? (native && isMac ? "dialogue" : "fast"),
  track: null,
  loading: "",
  saving: false,
  alert: "",
  toast: "",
  path: "",
  models: null,
  batchTranslation: null,
  downloading: null,
}))
export const get = useStudio.getState
export const set = useStudio.setState
export function selected(state: Studio = get()) {
  return state.project?.cues.find((c) => c.id === state.selectedId)
}

let messageTimer: number
export function notify(message: string, path = "") {
  window.clearTimeout(messageTimer)
  set({ toast: message, path })
  if (!path) messageTimer = window.setTimeout(() => set({ toast: "" }), 3500)
}
export function fail(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  set({ alert: text })
}
export function dialog(modal: DialogName | null) {
  if (get().downloading || get().translationBusy) return
  if (batchBusy(batch()) && (modal === "track" || modal === "translate" || modal === "models")) {
    fail("批量识别正在使用模型，请先暂停队列或等待完成。")
    return
  }
  if (
    (modal === "export" || modal === "script") &&
    (!get().project?.cues.length || get().job || get().saving)
  )
    return
  if (modal) player.pause()
  set({ modal, alert: "", editing: modal === "edit" ? get().editing : null })
}
export function showTranslation(open = true) {
  const { project, job } = get()
  if (!project || (open && (job || !project.cues.length))) {
    notify("请在出稿完成后翻译")
    return
  }
  player.pause()
  set({
    translationPanel: open,
    sidebar: true,
    expanded: false,
    precision: false,
    find: false,
    query: "",
    filter: "all",
  })
}
export function selectCue(cue: Cue, listen = false) {
  player.pause()
  set({ selectedId: cue.id })
  player.seek(cue.startMs, false)
  if (listen) player.listen(cue)
}
function canSwitch() {
  if (
    get().saving ||
    get().job ||
    get().downloading ||
    get().loading ||
    get().translationBusy ||
    get().modal === "translate"
  ) {
    notify("请先等待当前操作完成，或取消任务")
    return false
  }
  return true
}

export async function refresh() {
  try {
    set({ recent: await api.list() })
  } catch (e) {
    fail(e)
  }
}
export async function models() {
  if (!native) return
  if (checking) return checking
  const mode = get().recognitionMode
  // Startup, the consent sheet and an immediate import can share one hash
  // check. A selection made while it is running supersedes its result.
  const pending = api.models(recognitionModes[mode].group, chooseInstalled).then((status) => {
    if (checking !== pending) return
    const installed = chooseInstalled && status.model === "ggml-large-v3.bin" ? "film" : mode
    chooseInstalled = false
    set({ models: status, recognitionMode: installed })
    return status
  })
  checking = pending
  try {
    return await pending
  } finally {
    if (checking === pending) checking = undefined
  }
}

export function chooseRecognition(mode: RecognitionMode, check = true) {
  if (get().downloading || get().loading || get().job || batchBusy(batch())) return
  chooseInstalled = false
  checking = undefined
  try {
    localStorage.setItem(modeKey, mode)
  } catch {
    // The in-memory choice still works for this session.
  }
  set({ recognitionMode: mode, models: null, alert: "" })
  if (check) void models().catch(fail)
}

function enter(project: Project) {
  const { info, cues } = project
  const ms = info.media.sample === "color" && atTime(cues, 8120) ? 8120 : (cues[0]?.startMs ?? 0)
  player.reset(info.media.durationMs, cues, ms, (id) => {
    if (!get().draft) set({ selectedId: id })
  })
  set({
    project,
    selectedId: atTime(cues, ms)?.id ?? null,
    modal: null,
    draft: null,
    editing: null,
    filter: "all",
    query: "",
    find: false,
    history: [],
    future: [],
    sidebar: true,
    precision: false,
    timeline: true,
    expanded: false,
    grid: false,
    captions: true,
    captionMode: info.media.sample || cues.some((c) => c.translation) ? "both" : "source",
    translationPanel: false,
    translationTarget: batch().rows.find((r) => r.projectId === info.id)?.lastTarget ?? null,
    translationRequest: null,
    alert: "",
    path: "",
    toast: "",
    track: info.track,
    language: info.language,
  })
  void refresh()
}
export function home() {
  if (!canSwitch()) return
  setBatch({ visible: false })
  player.reset(0, [], 0, () => {})
  set({ project: null, selectedId: null, alert: "", toast: "", modal: null, draft: null })
  void refresh()
}

export async function openProject(promise: () => Promise<Project>, loading = "正在打开项目") {
  if (!canSwitch()) return
  player.pause()
  set({ loading, alert: "" })
  try {
    const project = await promise()
    if (
      isActive(project.info.stage) ||
      batch().rows.some(
        (r) => r.projectId === project.info.id && (processing(r) || r.status === "queuedTranslation"),
      )
    ) {
      fail("队列正在处理这份稿件，完成后即可打开。")
      return
    }
    setBatch({ visible: false })
    const current = get().project
    if (
      current?.info.id === project.info.id &&
      current.info.revision === project.info.revision &&
      current.info.updatedAt === project.info.updatedAt &&
      current.info.jobId === project.info.jobId &&
      current.info.stage === project.info.stage
    ) {
      // Opening the same file again should keep the playhead and undo stack.
      set({ modal: null })
      return current
    }
    enter(project)
    return project
  } catch (e) {
    fail(e)
  } finally {
    set({ loading: "" })
  }
}
export const openSample = (film: Sample) => openProject(() => api.sample(film))
export const reopen = (id: string) => openProject(() => api.load(id))

export function openBatch() {
  if (!canSwitch()) return
  player.pause()
  set({ modal: null, expanded: false, alert: "", toast: "", path: "" })
  const current = get().project
  if (current) syncBatchProject(current)
  showQueue(get().language)
}

export function leaveBatch() {
  if (get().modal || get().loading) return
  setBatch({ visible: false })
  set({ alert: "" })
  void refresh()
}

export async function chooseBatch(folder = false) {
  if (!native) return addSamples()
  try {
    const paths = folder ? undefined : await api.pick(true)
    if (!folder && !paths?.length) return
    const files = await api.batchPaths(paths)
    if (files) addPaths(files)
  } catch (e) {
    fail(e)
  }
}

export async function importNative(paths?: string[]) {
  if (!native || !canSwitch()) return
  try {
    const files = paths ?? (await api.pick())
    if (!files.length) return
    if (batch().visible && get().modal) return
    if (batch().visible || files.length > 1 || paths || batchBusy(batch())) {
      const selection = await api.batchPaths(files)
      if (!selection) return
      if (
        batch().visible ||
        selection.folders ||
        selection.paths.length > 1 ||
        (files.length > 2 && selection.paths.length) ||
        (batchBusy(batch()) && files.length === 1 && selection.paths.length)
      ) {
        if (!batch().visible) openBatch()
        if (batch().visible) addPaths(selection)
        return
      }
    }
    const language = get().language
    const project = await openProject(() => api.importFiles(files), "正在检查影片和音轨")
    if (!project) return
    if (needsNewDraft(project)) {
      if (project.info.jobId || project.info.revision) notify("已打开已有稿件，保留了字幕和修改")
      return
    }
    if (project.info.stage !== "waiting" && !canRetry(project)) return
    set({ language })
    if (project.info.media.tracks.length > 1) dialog("track")
    else await prepare()
  } catch (e) {
    fail(e)
  }
}
export async function importWeb(file?: File) {
  if (!file) return
  if (!/\.(srt|vtt|txt)$/i.test(file.name)) {
    fail("自动转写需要 Mac 或 Windows 桌面版。网页预览可打开 SRT、VTT 或 TXT 文稿。")
    return
  }
  await openProject(async () => {
    const text = await file.text()
    if (!text.trim() || (!/\.txt$/i.test(file.name) && !text.includes("-->")))
      throw Error("没有找到带有效时间码的字幕")
    return api.text(file.name.replace(/\.[^.]+$/, ""), text)
  })
}

export async function startBatch(fillOnly = false) {
  if (!batch().visible || batchBusy(batch()) || !canSwitch()) return
  const { rows, target } = batch()
  const { ready, checking } = summary(rows)
  if (checking || (fillOnly ? !native || !target || !rows.some(canTranslate) : !ready)) return
  set({ alert: "", modal: null })
  if (native) {
    setBatch({ phase: "checking" })
    set({ loading: "正在检查本机模型" })
    try {
      if (!fillOnly) {
        const status = await models()
        if (!status) return
        if (status.missingBytes) {
          dialog("prepare")
          return
        }
      }
      if (target) {
        const status = await api.models("translation")
        if (status.missingBytes) {
          set({ batchTranslation: { status, fillOnly } })
          dialog("batchTranslation")
          return
        }
      }
    } catch (e) {
      fail(e)
      return
    } finally {
      setBatch({ phase: "idle" })
      set({ loading: "" })
    }
  }
  // Translation and retries can change the mounted project's revision.
  // Never leave the editor pointing at the old copy in the background.
  const current = get().project
  if (
    current &&
    batch().rows.some(
      (r) =>
        r.projectId === current.info.id &&
        (fillOnly ? canTranslate(r) : r.status === "ready" && !needsNewDraft(current)),
    )
  ) {
    home()
    setBatch({ visible: true })
  }
  await runQueue(get().recognitionMode, () => void refresh(), fillOnly)
  if (!batch().visible) {
    const { completed, skipped, issues } = summary(batch().rows)
    notify(
      (fillOnly ? "批量补译" : target ? "识别并翻译" : "批量识别") +
        (batch().paused ? "已暂停" : "已结束") +
        " · " +
        completed +
        " 份稿件" +
        (!fillOnly && skipped ? " · 已跳过 " + skipped + " 项" : "") +
        (issues ? " · " + issues + " 项需检查" : ""),
    )
  }
}

export async function prepare() {
  if (batchBusy(batch())) return fail("请先暂停批量识别或等待完成。")
  const { project, track, language } = get()
  if (!project || track === null || !native || !canSwitch()) return
  set({ loading: "正在检查本机模型", alert: "" })
  try {
    const status = await models()
    set({ loading: "" })
    if (!status) return
    const mode = get().recognitionMode
    if (status.missingBytes) {
      dialog("prepare")
      return
    }
    let current = project
    if (needsNewDraft(project)) {
      const next = await openProject(() => api.fork(project.info.id))
      if (!next) return
      current = next
    }
    const id = crypto.randomUUID(),
      projectId = current.info.id
    set({ modal: null, job: { id, projectId, stopping: false }, language, track, alert: "" })
    try {
      const done = await api.start(projectId, id, track, language, mode, (delta) => {
        const { project, job } = get()
        if (
          !project ||
          project.info.id !== projectId ||
          job?.id !== id ||
          job.stopping ||
          delta.info.jobId !== id
        )
          return
        // Wait for SQLite to accept the new job before clearing the previous
        // attempt. Its partial cues must never be appended to the new batch.
        const first = project.info.jobId !== id
        const existing = first ? [] : project.cues
        const cues = delta.cues.length
          ? [...existing, ...delta.cues].sort((a, b) => a.startMs - b.startMs)
          : existing
        const info = { ...delta.info, revision: Math.max(delta.info.revision, project.info.revision) }
        set({
          project: { info, cues },
          selectedId:
            (first ? null : get().selectedId) ?? atTime(cues, player.now())?.id ?? cues[0]?.id ?? null,
        })
        player.setCues(cues)
      })
      if (get().job?.id !== id) return
      const latest = get().project
      const result = latest && latest.info.revision > done.info.revision ? await api.load(projectId) : done
      const selectedId = get().selectedId
      set({
        project: result,
        selectedId: result.cues.some((cue) => cue.id === selectedId)
          ? selectedId
          : (result.cues[0]?.id ?? null),
      })
      player.setCues(result.cues)
      if (done.info.stage === "complete") notify("出稿完成 · " + result.cues.length + " 句")
    } catch (e) {
      const latest = await api.load(projectId)
      set({ project: latest })
      player.setCues(latest.cues)
      fail(e)
    } finally {
      set({ job: null })
      void refresh()
    }
  } catch (e) {
    fail(e)
  } finally {
    set({ loading: "" })
  }
}

export async function download() {
  const translation = get().modal === "batchTranslation" ? get().batchTranslation : null
  const status = translation ? translation.status : get().models
  if (get().downloading || !status?.missingBytes) return
  const resume = get().modal === "prepare"
  const group = translation ? "translation" : recognitionModes[get().recognitionMode].group
  set({ downloading: [0, status.missingBytes], alert: "" })
  try {
    const ok = await api.download((progress) => set({ downloading: progress }), group)
    if (ok) {
      if (!translation) await models()
      set({ downloading: null, modal: null })
      if (translation) await startBatch(translation.fillOnly)
      else if (resume) await (batch().visible ? startBatch() : prepare())
      else notify("模型已就绪，可以离线转写")
    }
  } catch (e) {
    fail(e)
  } finally {
    set({ downloading: null })
  }
}

export async function cancel() {
  const { job, downloading } = get()
  if (!job && !downloading) return
  if (job) set({ job: { ...job, stopping: true } })
  try {
    await api.stop(job?.id ?? "models")
  } catch (e) {
    set({ job })
    fail(e)
  }
}

export async function commit(change: Change, mode: "new" | "undo" | "redo" = "new") {
  const { project, saving, history, future } = get()
  if (!project || saving) return false
  const edit = {
    revision: project.info.revision,
    removeIds: change.before.map((c) => c.id),
    insert: change.after,
  }
  set({ saving: true, alert: "" })
  try {
    applyEdit(project, edit)
    const saved = await api.edit(project, edit)
    const live = get().project
    // The job can deliver a newer stable batch while SQLite acknowledges this edit.
    const next =
      live &&
      (live.info.processedMs > saved.info.processedMs ||
        (isActive(saved.info.stage) && !isActive(live.info.stage)))
        ? await api.load(project.info.id)
        : saved
    const index = project.cues.findIndex((c) => c.id === get().selectedId)
    const focus =
      (get().translationPanel ? next.cues.find((c) => c.id === get().selectedId) : undefined) ??
      change.after.find((c) => c.id === get().selectedId) ??
      change.after[0] ??
      next.cues[Math.min(index, next.cues.length - 1)]
    const original = mode === "undo" ? { before: change.after, after: change.before } : change
    const hadTranslations = project.cues.some((c) => c.translation)
    const hasTranslations = next.cues.some((c) => c.translation)
    syncBatchProject(next)
    set({
      project: next,
      ...(hadTranslations !== hasTranslations
        ? { captionMode: hasTranslations ? ("both" as const) : ("source" as const) }
        : {}),
      selectedId: focus?.id ?? null,
      draft: null,
      history: mode === "undo" ? history.slice(0, -1) : [...history, original].slice(-100),
      future: mode === "undo" ? [...future, original] : mode === "redo" ? future.slice(0, -1) : [],
    })
    player.setCues(next.cues)
    if (focus && !get().job && !(player.now() >= focus.startMs && player.now() < focus.endMs))
      player.seek(focus.startMs, false)
    return true
  } catch (e) {
    fail(e)
    return false
  } finally {
    set({ saving: false })
  }
}
export function undo() {
  const change = get().history.at(-1)
  if (change) void commit({ before: change.after, after: change.before }, "undo")
}
export function redo() {
  const change = get().future.at(-1)
  if (change) void commit(change, "redo")
}
export function toggleLock(cue = selected()) {
  if (cue) void commit({ before: [cue], after: [{ ...cue, locked: !cue.locked }] })
}

export function editCue(cue = selected()) {
  if (!cue || cue.locked) return
  set({ editing: cue, selectedId: cue.id })
  dialog("edit")
}
export function addCue() {
  const { project } = get()
  if (!project) return
  let start = player.now()
  for (const c of project.cues) {
    if (c.endMs <= start) continue
    if (c.startMs - start >= 80) break
    start = c.endMs
  }
  const end = Math.min(
    project.info.media.durationMs,
    start + 2500,
    project.cues.find((c) => c.startMs > start)?.startMs ?? Infinity,
  )
  if (end - start < 80) {
    notify("这里没有足够的空隙，请移动播放头")
    return
  }
  set({ editing: newCue(start, end) })
  dialog("edit")
}
export function split() {
  const cue = selected(),
    at = player.now()
  if (!cue || cue.locked) return
  if (at - cue.startMs < 80 || cue.endMs - at < 80) {
    notify("请将播放头移到要拆分的句子中间")
    return
  }
  try {
    const f = (at - cue.startMs) / (cue.endMs - cue.startMs)
    const [left, right] = splitText(cue.text, f)
    const [a, b] = splitText(cue.translation, f)
    void commit({
      before: [cue],
      after: [
        { ...cue, text: left, translation: a, endMs: at },
        { ...cue, id: crypto.randomUUID(), text: right, translation: b, startMs: at },
      ],
    })
  } catch (e) {
    fail(e)
  }
}
export function merge() {
  const { project, selectedId } = get()
  if (!project) return
  const index = project.cues.findIndex((c) => c.id === selectedId)
  const [a, b] = project.cues.slice(index, index + 2)
  if (!a || !b || a.locked || b.locked) {
    notify("需要相邻的两句未锁定字幕")
    return
  }
  void commit({
    before: [a, b],
    after: [
      {
        ...a,
        endMs: b.endMs,
        text: joinText(a.text, b.text),
        translation: joinText(a.translation, b.translation),
        sourceIds: [...new Set([...a.sourceIds, ...b.sourceIds])],
      },
    ],
  })
}
export async function copyAll() {
  const { project, captionMode } = get()
  if (!project?.cues.length) return
  if (captionMode === "translation" && project.cues.some((c) => !c.translation)) {
    fail("还有未翻译的字幕，请先补译或切换为双语再复制。")
    return
  }
  try {
    await navigator.clipboard.writeText(
      project.cues.map((c) => linesFor(c, captionMode).join("\n")).join("\n"),
    )
    notify("已复制全文")
  } catch {
    fail("无法访问剪贴板，可导出 TXT 文稿。")
  }
}
