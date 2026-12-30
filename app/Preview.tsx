import { useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  AudioLines,
  CircleAlert,
  FileText,
  Headphones,
  LoaderCircle,
  Maximize,
  RefreshCcw,
  X,
} from "lucide-react"
import { api, native, samples, source } from "./api"
import { Button, useSize } from "./controls"
import {
  clock,
  isActive,
  languages,
  linesFor,
  recognitionModes,
  textLanguage,
  type ProjectInfo,
} from "./domain"
import { player, useClock } from "./player"
import { isMac } from "./platform"
import { cancel, dialog, editCue, fail, get, prepare, useStudio } from "./studio"

function Status({ info }: { info: ProjectInfo }) {
  const job = useStudio((s) => s.job)
  const { stage, processedMs, media } = info
  const label = stage === "reading" ? "读取音轨" : stage === "composing" ? "生成字幕" : "识别语音"
  const language = info.detectedLanguage
  const mode = info.recognitionMode ?? "fast"
  const profile = recognitionModes[mode]
  const device = info.recognitionDevice
  const accelerator = device?.startsWith("CPU") ? "CPU" : "GPU"
  const progress = mode !== "fast" ? profile.label + " · " + (device ? accelerator : label) : label
  if (job || isActive(stage))
    return (
      <div className="job-status" role="status">
        <AudioLines size={17} />
        <span title={[label, "Whisper " + profile.model, device].filter(Boolean).join(" · ")}>
          {job?.stopping ? "正在取消" : progress}
        </span>
        {language && <span className="job-lang">{languages[language] ?? language}</span>}
        <span className="job-time">
          {clock(processedMs, 0)} / {clock(media.durationMs, 0)}
        </span>
        <Button icon={X} size={14} disabled={job?.stopping} onClick={() => void cancel()} title="取消任务">
          取消
        </Button>
        <i style={{ width: (100 * processedMs) / media.durationMs + "%" }} />
      </div>
    )
  if (stage === "complete") return null
  const error = stage === "failed" || stage === "silent"
  const canRetry = media.tracks.length > 0
  return (
    <div className="job-status incomplete" role="status">
      <CircleAlert size={16} />
      <div>
        <strong>
          {stage === "cancelled"
            ? "未完成 · 已取消"
            : stage === "waiting"
              ? "等待识别"
              : stage === "failed"
                ? "未完成"
                : "未检测到可识别的人声"}
          {processedMs > 0 && stage !== "silent" && " · " + clock(processedMs, 0)}
        </strong>
        {info.error && stage !== "silent" && <span>{info.error}</span>}
      </div>
      {canRetry ? (
        <Button
          icon={RefreshCcw}
          size={14}
          onClick={() => {
            if (stage === "waiting" && media.tracks.length === 1) void prepare()
            else dialog("track")
          }}
        >
          {error ? "重试" : "开始识别"}
        </Button>
      ) : (
        <Button onClick={() => dialog("import")}>更换影片</Button>
      )}
    </div>
  )
}

function Overlay() {
  const activeId = useClock((s) => s.activeId)
  const draft = useStudio((s) => s.draft)
  const cue = useStudio((s) => s.project?.cues.find((c) => c.id === activeId))
  const captions = useStudio((s) => s.captions)
  const mode = useStudio((s) => s.captionMode)
  const bottom = useStudio((s) => s.subtitleBottom)
  const size = useStudio((s) => s.subtitleSize)
  const showing = draft ?? cue
  if (!captions || !showing || (mode === "translation" && !showing.translation)) return null
  return (
    <div
      className="caption-overlay"
      style={{ bottom: bottom + "%", fontSize: (3.05 * size) / 100 + "cqw" }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        editCue(cue)
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {linesFor(showing, mode).map((text, i) => (
        <div key={i} lang={textLanguage(text)}>
          {text}
        </div>
      ))}
    </div>
  )
}

// The editor remounts for every project. Ignore old completions and release
// both an in-flight encode and a finished file when leaving the editor.
function useCompatiblePreview(projectId: string) {
  const job = useRef("")
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)

  function release() {
    const id = job.current
    job.current = ""
    if (id) void api.releasePreview(id).catch(fail)
  }
  useEffect(() => release, [])

  async function toggle() {
    if (job.current) {
      release()
      setBusy(false)
      return
    }
    player.pause()
    const id = crypto.randomUUID()
    job.current = id
    setBusy(true)
    try {
      const copy = await api.compatiblePreview(projectId, id)
      if (job.current !== id) return
      player.pause()
      useClock.setState({ error: "" })
      setUrl(copy)
      setBusy(false)
    } catch (error) {
      if (job.current !== id) return
      job.current = ""
      setBusy(false)
      fail(error)
    }
  }
  return { url, busy, toggle }
}

export function Preview() {
  const info = useStudio((s) => s.project!.info)
  const { media } = info
  const grid = useStudio((s) => s.grid)
  const expanded = useStudio((s) => s.expanded)
  const error = useClock((s) => s.error)
  const playerBox = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const size = useSize(playerBox)
  const [audioSrc, setAudio] = useState("")
  const [pending, pendingAudio] = useState(false)
  const aspect = media.width && media.height ? media.width / media.height : 16 / 9
  const width = Math.min(size.width, size.height * aspect)
  const original = source(info)
  const [sampleUrl, setSampleUrl] = useState("")
  const embedded = native && !!media.sample
  const copy = useCompatiblePreview(info.id)
  const src = embedded ? sampleUrl : copy.url || original
  const canConvert = native && isMac && !!media.path && !copy.url
  useEffect(() => {
    // For reliable seeking inside the Tauri HTML bundle, the two short
    // built-in samples need a local blob URL. External videos use byte ranges.
    if (!embedded) return
    let active = true,
      local = ""
    fetch(original)
      .then((response) => response.blob())
      .then((blob) => {
        if (active) {
          local = URL.createObjectURL(blob)
          setSampleUrl(local)
        }
      })
      .catch(() => {
        if (active) player.unavailable("无法加载样片")
      })
    return () => {
      active = false
      if (local) URL.revokeObjectURL(local)
    }
  }, [embedded, original])
  const alternate = media.tracks.length > 1 && info.track !== null && info.stage !== "waiting"
  useLayoutEffect(() => {
    player.attach(video.current, audio.current, alternate)
    return () => player.attach(null, null, false)
  }, [info.id, alternate])
  useEffect(() => {
    if (!alternate || info.track === null) {
      setAudio("")
      pendingAudio(false)
      return
    }
    let current = true
    player.pause()
    pendingAudio(true)
    setAudio("")
    api
      .audio(info.id, info.track)
      .then((url) => {
        if (current) setAudio(url)
      })
      .catch(() => {
        if (current) player.unavailable("所选音轨暂时无法预览，请重新选择音轨。")
      })
      .finally(() => {
        if (current) pendingAudio(false)
      })
    return () => {
      current = false
    }
  }, [alternate, info.id, info.track])
  useEffect(() => () => player.pause(), [])
  return (
    <section className="preview">
      <div className="player-space" ref={playerBox}>
        <div
          className="screen"
          style={{ width, height: width / aspect }}
          onClick={() => player.toggle(get().project?.cues.find((c) => c.id === get().selectedId))}
        >
          {original && (
            <video
              ref={video}
              src={src || undefined}
              poster={media.sample ? samples[media.sample].poster : undefined}
              preload="auto"
              playsInline
              onLoadedMetadata={(e) => player.ready(e.currentTarget)}
              onError={() =>
                player.unavailable(
                  canConvert
                    ? "系统无法直接播放此素材。兼容预览会占用临时空间，离开项目后自动清理。"
                    : "无法播放画面，请确认原片仍在原位置，或改用 H.264 / AAC 的 MP4。字幕仍可编辑导出。",
                )
              }
            />
          )}
          {alternate && (
            <audio
              ref={audio}
              src={audioSrc || undefined}
              onError={() => player.unavailable("所选音轨无法播放，请更换音轨或检查原片。")}
              onLoadedMetadata={(e) => player.ready(e.currentTarget)}
            />
          )}
          {(!original || !media.videoCodec || error) && (
            <div className="no-video">
              {copy.busy ? (
                <LoaderCircle className="spin" />
              ) : error ? (
                <CircleAlert />
              ) : src ? (
                <Headphones />
              ) : (
                <FileText />
              )}
              <span>
                {copy.busy ? "正在本机生成兼容预览，仍可校对字幕" : error || (src ? info.name : "字幕预览")}
              </span>
              {error && canConvert && (
                <Button
                  className="outline"
                  onClick={(e) => {
                    e.stopPropagation()
                    void copy.toggle()
                  }}
                >
                  {copy.busy ? "取消生成" : "生成兼容预览"}
                </Button>
              )}
            </div>
          )}
          {grid && <div className="grid-guides" />}
          <Overlay />
          {pending && (
            <div className="audio-busy">
              <LoaderCircle className="spin" size={14} />
              正在准备所选音轨
            </div>
          )}
        </div>
      </div>
      <Status info={info} />
      {!expanded && (
        <div className="angle-strip" aria-hidden>
          {[45, 30, 15, 0, -15, -30, -45].map((n) => (
            <span key={n}>{n}</span>
          ))}
        </div>
      )}
      {expanded && (
        <Button
          icon={Maximize}
          title="退出预览"
          className="exit-screen"
          onClick={() => useStudio.setState({ expanded: false })}
        />
      )}
    </section>
  )
}
