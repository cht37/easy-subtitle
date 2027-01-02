import { Channel, convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"
import type {
  CaptionMode,
  Edit,
  ExportOptions,
  ModelGroup,
  ModelStatus,
  Project,
  ProjectInfo,
  RecentProject,
  RecognitionMode,
  Sample,
} from "./domain"
import type { TranslationProgress, TranslationRequest, TranslationReport } from "./translation"
import colorVideo from "../assets/color.mp4"
import iceVideo from "../assets/iceland.mp4"
import colorPoster from "../assets/color.jpg"
import icePoster from "../assets/poster.jpg"
import colorFrames from "../assets/color-frames.webp"
import iceFrames from "../assets/frames.webp"

export const native = isTauri()
export const samples = {
  color: {
    video: colorVideo,
    poster: colorPoster,
    frames: colorFrames,
    title: "光影练习 · 风的形状",
    cuts: [
      [0, 0],
      [3200, 1],
      [6680, 2],
      [13240, 3],
      [16880, 4],
      [20800, 0],
      [27280, 1],
      [31000, 2],
      [34320, 4],
    ],
  },
  iceland: {
    video: iceVideo,
    poster: icePoster,
    frames: iceFrames,
    title: "冰岛南岸",
    cuts: [
      [0, 0],
      [3200, 1],
      [6680, 2],
      [13240, 3],
      [20800, 2],
      [27280, 4],
    ],
  },
}
export function sampleIndex(sample: Sample, at: number) {
  let i = 0
  for (const [time, index] of samples[sample].cuts) if (time <= at) i = index
  return i
}
export function source(info: ProjectInfo) {
  const { media } = info
  if (media.sample) return samples[media.sample].video
  if (media.path && native) return convertFileSrc(media.path)
  return ""
}
export const windows = native ? getCurrentWindow() : null
const browser = () => import("./browser")

export type BatchPaths = { paths: string[]; folders: number; skipped: number }
export type BatchInspection = {
  info: ProjectInfo
  subtitles: "embedded" | "sidecar" | null
  existing: ProjectInfo | null
  count: number | null
  translated: number
  missing: number
}
export type BatchExport = { id: string; path: string | null; error: string | null }

export const api = {
  pick: (batch = false) => invoke<string[]>("pick_files", { batch }),
  batchPaths: (paths?: string[]) => invoke<BatchPaths | null>("batch_paths", { paths }),
  inspect: (path: string, previous?: string, previousKey?: string) =>
    invoke<BatchInspection>("inspect_batch_file", { path, previous, previousKey }),
  releaseBatch: (ids: string[]) => invoke<void>("release_batch_files", { ids }),
  batchProject: (id: string, previous?: string, existingOnly = false) =>
    invoke<Project>("batch_project", { id, previous, existingOnly }),
  exportBatch: (ids: string[], chooseFolder: boolean, content: CaptionMode) =>
    invoke<BatchExport[] | null>("export_batch", { ids, chooseFolder, content }),
  importFiles: (paths: string[]) => invoke<Project>("import_files", { paths }),
  models: (group: ModelGroup = "speech", preferFilm = false) =>
    invoke<ModelStatus>("model_status", { group, preferFilm }),
  download: (progress: (p: [number, number]) => void, group: ModelGroup = "speech") => {
    const onProgress = new Channel<[number, number]>(progress)
    return invoke<boolean>("prepare_models", { group, onProgress })
  },
  translate: (
    project: Project,
    jobId: string,
    request: TranslationRequest,
    progress: (p: TranslationProgress) => void,
    batch = false,
  ) => {
    const onProgress = new Channel<TranslationProgress>(progress)
    return invoke<TranslationReport>("translate", {
      projectId: project.info.id,
      revision: project.info.revision,
      jobId,
      request: { onlyId: request.onlyId, target: request.target === "ja" ? "ja" : "zh", batch },
      onProgress,
    })
  },
  finishBatchTranslation: (jobId: string) => invoke<boolean>("finish_batch_translation", { jobId }),
  start: (
    projectId: string,
    jobId: string,
    track: number,
    language: string,
    mode: RecognitionMode,
    receive: (delta: Project) => void,
  ) => {
    const onBatch = new Channel<Project>(receive)
    return invoke<Project>("transcribe", { projectId, jobId, track, language, mode, onBatch })
  },
  stop: (id: string) => invoke<boolean>("cancel_task", { id }),
  listen: async (projectId: string, track: number, atMs: number) =>
    convertFileSrc(await invoke<string>("audition", { projectId, track, atMs })),
  audio: async (projectId: string, track: number) =>
    convertFileSrc(await invoke<string>("playback_audio", { projectId, track })),
  compatiblePreview: async (projectId: string, jobId: string) =>
    convertFileSrc(await invoke<string>("compatible_preview", { projectId, jobId })),
  releasePreview: (jobId: string) => invoke<void>("release_preview", { jobId }),
  thumbnail: async (projectId: string, atMs: number) =>
    convertFileSrc(await invoke<string>("thumbnail", { projectId, atMs })),
  waveform: async (projectId: string, track: number) =>
    new Uint8Array(await invoke<ArrayBuffer>("waveform", { projectId, track })),
  fork: (id: string) => invoke<Project>("fork_project", { id }),
  list: async () => (native ? invoke<RecentProject[]>("list_projects") : (await browser()).list()),
  previewDraft: (jobId: string) => invoke<string>("preview_draft", { jobId }),
  load: async (id: string) => (native ? invoke<Project>("load_project", { id }) : (await browser()).load(id)),
  remove: async (id: string) =>
    native ? invoke<void>("remove_project", { id }) : (await browser()).remove(id),
  sample: async (name: Sample) =>
    native ? invoke<Project>("sample_project", { name }) : (await browser()).sample(name),
  text: async (name: string, text: string) =>
    native ? invoke<Project>("text_project", { name, text }) : (await browser()).create(name, text),
  edit: async (project: Project, edit: Edit) =>
    native
      ? invoke<Project>("save_edit", { projectId: project.info.id, edit })
      : (await browser()).edit(project, edit),
  preview: async (project: Project, options: ExportOptions) =>
    native
      ? invoke<string>("preview_export", {
          projectId: project.info.id,
          revision: project.info.revision,
          options,
        })
      : (await browser()).render(project, options),
  save: async (project: Project, options: ExportOptions, name: string) =>
    native
      ? invoke<string | null>("save_export", {
          projectId: project.info.id,
          revision: project.info.revision,
          options,
          name,
        })
      : (await browser()).save(project, options, name),
  reveal: () => invoke<void>("reveal_export"),
}
