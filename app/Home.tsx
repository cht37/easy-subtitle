import { useRef, useState } from "react"
import {
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  FilePlus2,
  FolderOpen,
  HardDrive,
  ListMusic,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react"
import { api, native, samples } from "./api"
import { Button, Menu, Shot } from "./controls"
import { clock, languages, recognitionModes, type ProjectInfo, type RecognitionMode } from "./domain"
import {
  chooseRecognition,
  dialog,
  fail,
  importNative,
  openSample,
  refresh,
  reopen,
  set,
  useStudio,
} from "./studio"

export function choose() {
  if (native) void importNative()
  else document.getElementById("web-files")?.click()
}

export function Language({ value, onChange }: { value?: string; onChange?: (language: string) => void }) {
  const stored = useStudio((s) => s.language)
  const language = value ?? stored
  return (
    <Menu
      trigger={
        <Button title="识别语种" className="language">
          {languages[language] ?? language}
          <ChevronDown size={13} />
        </Button>
      }
      items={Object.entries(languages).map(([value, label]) => ({
        label: value === "multi" ? "多语种 · 分段检测" : label,
        checked: language === value,
        action: () => (onChange ? onChange(value) : set({ language: value })),
      }))}
    />
  )
}

export function Recognition({
  value,
  onChange,
}: {
  value?: RecognitionMode
  onChange?: (mode: RecognitionMode) => void
}) {
  const stored = useStudio((s) => s.recognitionMode)
  const busy = useStudio((s) => !!(s.downloading || s.job || s.loading))
  const mode = value ?? stored
  return (
    <Menu
      align="end"
      trigger={
        <Button title="识别模式" className="recognition" disabled={busy}>
          {recognitionModes[mode].label}
          <ChevronDown size={13} />
        </Button>
      }
      items={(Object.keys(recognitionModes) as RecognitionMode[]).map((id) => ({
        label: recognitionModes[id].label + " · " + recognitionModes[id].model,
        checked: id === mode,
        action: () => (onChange ? onChange(id) : chooseRecognition(id)),
      }))}
    />
  )
}

export function RecognitionSettings({
  language,
  onLanguage,
  mode,
  onMode,
}: {
  language?: string
  onLanguage?: (language: string) => void
  mode?: RecognitionMode
  onMode?: (mode: RecognitionMode) => void
}) {
  return (
    <div className="drop-footer">
      <div>
        <span>原声语种</span>
        <Language value={language} onChange={onLanguage} />
      </div>
      <div>
        <span>识别模式</span>
        <Recognition value={mode} onChange={onMode} />
      </div>
    </div>
  )
}

export function Recent({ items }: { items: ProjectInfo[] }) {
  const [removing, remove] = useState("")
  const current = useStudio((s) => s.project?.info.id)
  const pending = useStudio((s) => s.job)
  async function confirm(id: string) {
    try {
      await api.remove(id)
      if (current === id) set({ project: null, modal: null })
      remove("")
      await refresh()
    } catch (e) {
      fail(e)
    }
  }
  return (
    <div className="recent-list">
      {items.map((p) => (
        <div className="recent-item" key={p.id}>
          <button className="open-recent" onClick={() => void reopen(p.id)} disabled={!!pending}>
            <Shot info={p} at={p.media.sample === "color" ? 8000 : 0} className="recent-shot" />
            <div className="min-w-0 grow">
              <strong className="truncate">{p.name}</strong>
              <span>
                {p.media.sample ? "样片 · " : ""}
                {clock(p.media.durationMs, 0)} ·{" "}
                {p.stage === "complete" ? "已保存" : p.stage === "waiting" ? "待识别" : "未完成"}
                {p.jobId && " · " + recognitionModes[p.recognitionMode ?? "fast"].label}
              </span>
            </div>
            {removing !== p.id && (
              <time>
                {new Date(p.updatedAt).toLocaleString("zh-CN", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })}
              </time>
            )}
          </button>
          {removing === p.id ? (
            <div className="flex items-center gap-1">
              <span className="quiet">仅移除稿件？</span>
              <Button
                className="danger"
                icon={Check}
                title="确定移除稿件"
                onClick={() => void confirm(p.id)}
              />
              <Button icon={X} title="取消移除" onClick={() => remove("")} />
            </div>
          ) : (
            <Button
              icon={Trash2}
              label={"移除 " + p.name}
              className="remove-item"
              disabled={!!pending}
              onClick={() => remove(p.id)}
            />
          )}
        </div>
      ))}
      {!items.length && <p className="quiet empty-recent">还没有保存的稿件</p>}
    </div>
  )
}

export function ImportZone({ small = false }: { small?: boolean }) {
  return (
    <div className={"drop-choices " + (small ? "small" : "")}>
      <button className="drop-target" onClick={choose}>
        <div className="folder-illustration">
          <FolderOpen size={small ? 32 : 43} strokeWidth={1.45} />
          <Plus className="folder-plus" size={14} strokeWidth={2.5} />
        </div>
        <strong>{native ? "拖入影片，自动生成字幕" : "打开字幕文稿"}</strong>
        <span>{native ? "也可同时导入同名字幕，直接校对" : "SRT、VTT 或 TXT · 自动转写请使用桌面版"}</span>
        {!small && (
          <span className="pick-button">
            <ArrowUpFromLine size={15} />
            {native ? "选择影片" : "选择文件"}
            <kbd>Ctrl O</kbd>
          </span>
        )}
      </button>
      {native && <RecognitionSettings />}
    </div>
  )
}

export function SampleCard({ compact = false }: { compact?: boolean }) {
  return (
    <button className={"sample-card " + (compact ? "compact" : "")} onClick={() => void openSample("color")}>
      <div className="sample-picture">
        <img src={samples.color.poster} alt="光影练习样片画面" />
        <span className="sample-play">
          <Play fill="currentColor" size={compact ? 13 : 17} />
        </span>
        {!compact && <span className="sample-length">00:38</span>}
      </div>
      <div className="sample-label">
        <div>
          <strong>{compact ? "打开样片" : samples.color.title}</strong>
          <span>{compact ? "光影练习 · 38 秒 · " : "样片 · "}预置双语文稿</span>
        </div>
        <ChevronRight size={16} />
      </div>
    </button>
  )
}

export function Home() {
  const recent = useStudio((s) => s.recent)
  const models = useStudio((s) => s.models)
  const profile = useStudio((s) => recognitionModes[s.recognitionMode])
  const scroller = useRef<HTMLDivElement>(null)
  return (
    <main className="home" ref={scroller}>
      <div className="home-inner">
        <div className="home-heading">
          <h1>开始制作</h1>
          <Button icon={FilePlus2} onClick={() => dialog("new")}>
            新建文稿
          </Button>
        </div>
        <div className="start-grid">
          <ImportZone />
          <SampleCard />
        </div>
        {recent.length > 0 && (
          <section className="recent">
            <div className="home-heading">
              <h2>最近项目</h2>
              <Button icon={ListMusic} onClick={() => dialog("projects")}>
                全部项目 <span className="num">{recent.length}</span>
              </Button>
            </div>
            <Recent items={recent.slice(0, 3)} />
          </section>
        )}
      </div>
      <footer className="home-footer">
        <span>
          <HardDrive size={15} />
          影片与文稿只留在本机
        </span>
        {native && (
          <Button icon={Cpu} onClick={() => dialog("models")}>
            {!models
              ? "正在检查模型"
              : models.missingBytes
                ? "准备识别模型"
                : "Whisper " + profile.model + " · 本机就绪"}
            <ChevronRight size={13} />
          </Button>
        )}
      </footer>
    </main>
  )
}
