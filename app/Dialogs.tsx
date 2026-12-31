import { literalInput, shortcut } from "./platform"
import * as Dialog from "@radix-ui/react-dialog"
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ArrowRight,
  Check,
  Clock3,
  Copy,
  Cpu,
  Download,
  FilePlus2,
  FolderOpen,
  HardDrive,
  Headphones,
  Languages,
  ChevronLeft,
  ChevronRight,
  ListMusic,
  ListVideo,
  Pause,
  Pencil,
  Plus,
  Search,
  X,
} from "lucide-react"
import { api, native } from "./api"
import { editRow, filename, useBatch } from "./batch"
import { Button } from "./controls"
import { scriptChange, scripts, type Script, type Source } from "./conversion"
import {
  captionModes,
  canRetry,
  needsNewDraft,
  textLanguage,
  clock,
  languages,
  recognitionModes,
  parseTime,
  trackName,
  type Cue,
  type Change,
  type CaptionMode,
  type ExportOptions,
  type Format,
  type Project,
  type ProjectInfo,
  type RecognitionMode,
} from "./domain"
import { ImportZone, Recognition, RecognitionSettings, Recent, SampleCard } from "./Home"
import { player } from "./player"
import {
  addCue,
  cancel,
  chooseRecognition,
  commit,
  copyAll,
  dialog,
  download,
  editCue,
  fail,
  get,
  models,
  notify,
  openBatch,
  openProject,
  prepare,
  refresh,
  selectCue,
  showTranslation,
  selected,
  set,
  startBatch,
  useStudio,
  type DialogName,
} from "./studio"
import { toggleFind } from "./Transcript"
import { targets, translationSource } from "./translation"

const TranslationDialog = lazy(async () => ({
  default: (await import("./TranslationPanel")).TranslationDialog,
}))

const titles: Record<DialogName, string> = {
  import: "导入素材",
  export: "导出字幕",
  edit: "编辑字幕",
  new: "新建文稿",
  search: "搜索命令、字幕或时间",
  prepare: "准备本机识别模型",
  batchTranslation: "准备本机翻译模型",
  track: "音轨与语音识别",
  batchTrack: "选择音轨",
  delete: "删除当前字幕？",
  shortcuts: "键盘快捷键",
  projects: "全部项目",
  offset: "整体平移时间码",
  script: "中文简繁转换",
  style: "预览样式",
  models: "本机识别模型",
  translate: "本机翻译",
}

function Footer({
  children,
  cancelText = "取消",
  onCancel = () => dialog(null),
}: {
  children: ReactNode
  cancelText?: string
  onCancel?: () => void
}) {
  return (
    <footer className="modal-footer">
      <Button className="outline" onClick={onCancel}>
        {cancelText}
      </Button>
      {children}
    </footer>
  )
}

function EditForm({ cue, project }: { cue: Cue; project: Project }) {
  const original = project.cues.find((c) => c.id === cue.id)
  const [text, setText] = useState(cue.text)
  const [translation, setTranslation] = useState(cue.translation)
  const [from, start] = useState(clock(cue.startMs, 3))
  const [to, end] = useState(clock(cue.endMs, 3))
  const [extra, more] = useState(!!cue.translation || get().translationPanel)
  const saving = useStudio((s) => s.saving)
  async function submit() {
    const a = parseTime(from),
      b = parseTime(to)
    if (a === null || b === null) {
      fail("请输入有效时间，如 01:02.350")
      return
    }
    const ok = await commit({
      before: original ? [original] : [],
      after: [{ ...cue, text, translation, startMs: a, endMs: b }],
    })
    if (ok) dialog(null)
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault()
          void submit()
        }
      }}
    >
      <div className="field-row">
        <label>
          开始时间
          <input
            aria-label="开始时间"
            value={from}
            onChange={(e) => start(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <ArrowRight size={15} />
        <label>
          结束时间
          <input
            aria-label="结束时间"
            value={to}
            onChange={(e) => end(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </label>
      </div>
      <label>
        原文
        <textarea
          {...literalInput}
          rows={3}
          aria-label="原文"
          lang={textLanguage(text)}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="输入这句字幕"
        />
      </label>
      {extra ? (
        <label>
          译文
          <textarea
            {...literalInput}
            rows={2}
            aria-label="译文"
            lang={textLanguage(translation)}
            value={translation}
            onChange={(e) => setTranslation(e.target.value)}
          />
        </label>
      ) : (
        <Button icon={Plus} onClick={() => more(true)}>
          添加译文
        </Button>
      )}
      <Footer>
        <Button className="solid" disabled={saving} type="submit" icon={Check}>
          保存修改
        </Button>
      </Footer>
    </form>
  )
}

function DeleteCue() {
  const cue = useStudio(selected)
  return (
    <>
      <p className="excerpt">{cue?.text}</p>
      <Footer>
        <Button
          className="danger-solid"
          onClick={async () => {
            if (cue && (await commit({ before: [cue], after: [] }))) dialog(null)
          }}
        >
          删除字幕
        </Button>
      </Footer>
    </>
  )
}
function Offset({ project }: { project: Project }) {
  const [amount, change] = useState("0")
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (!/^-?\d+$/.test(amount)) {
          fail("请输入整数毫秒")
          return
        }
        const before = project.cues.filter((c) => !c.locked)
        if (!before.length) {
          fail("没有未锁定的字幕")
          return
        }
        if (
          await commit({
            before,
            after: before.map((c) => ({
              ...c,
              startMs: c.startMs + Number(amount),
              endMs: c.endMs + Number(amount),
            })),
          })
        )
          dialog(null)
      }}
    >
      <label>
        平移毫秒数
        <input autoFocus type="number" step={1} value={amount} onChange={(e) => change(e.target.value)} />
      </label>
      <p className="hint">正数推迟，负数提前。锁定的字幕保持原位。</p>
      <Footer>
        <Button type="submit" className="solid">
          应用
        </Button>
      </Footer>
    </form>
  )
}

function Create() {
  const [name, setName] = useState("")
  const [text, setText] = useState("")
  const run = async () => {
    const p = await openProject(() => api.text(name.trim() || "未命名文稿", text))
    if (p && !p.cues.length) addCue()
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void run()
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault()
          void run()
        }
      }}
    >
      <label>
        项目名称
        <input
          {...literalInput}
          value={name}
          autoFocus
          maxLength={128}
          onChange={(e) => setName(e.target.value)}
          placeholder="未命名文稿"
        />
      </label>
      <label>
        文稿内容
        <textarea
          {...literalInput}
          placeholder="可留空，或粘贴文稿与已有字幕"
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="hint">SRT、VTT 保留原时间。纯文本按每行 3 秒暂排，可随后调整。</p>
      <Footer>
        <Button type="submit" className="solid" icon={Plus}>
          新建文稿
        </Button>
      </Footer>
    </form>
  )
}

function ModelDialog({ resume }: { resume: boolean }) {
  const queue = useBatch((s) => s.visible)
  const target = useBatch((s) => s.target)
  const translation = useStudio((s) => (s.modal === "batchTranslation" ? s.batchTranslation : null))
  const downloading = useStudio((s) => s.downloading)
  const speech = useStudio((s) => s.models)
  const status = translation?.status ?? speech
  const profile = useStudio((s) => recognitionModes[s.recognitionMode])
  useEffect(() => {
    if (!translation && !get().models) void models().catch(fail)
  }, [])
  const [bytes, total] = downloading ?? [0, status?.missingBytes ?? 0]
  const afterDownload = !queue
    ? "准备好后会自动继续当前影片。"
    : target
      ? "准备好后会单独检查翻译模型。"
      : "准备好后会自动开始批量识别。"
  return (
    <div className="models">
      <div className="engine">
        {translation ? <Languages size={26} /> : <Cpu size={26} />}
        <div>
          <strong>{translation ? "Hy-MT2-1.8B · Q4_K_M" : "Whisper " + profile.model}</strong>
          <span>{translation && target ? "字幕翻译 · " + targets[target] : "Silero VAD · 人声检测"}</span>
        </div>
        {!downloading && !translation && <Recognition />}
      </div>
      {downloading ? (
        <>
          <div className="progress-label">
            <span>{translation ? "正在下载并校验翻译模型" : "正在下载并校验"}</span>
            <span>
              {(bytes / 1048576).toFixed(1)} / {(total / 1048576).toFixed(1)} MiB
            </span>
          </div>
          <progress value={bytes} max={total || 1} />
        </>
      ) : translation ? (
        <>
          <p>
            首次使用需从 Hugging Face 下载腾讯翻译模型，约{" "}
            {(translation.status.missingBytes / 1073741824).toFixed(2)} GiB。校验后自动开始
            {translation.fillOnly ? "补译缺失字幕" : "批量识别和翻译"}。
          </p>
          <p className="hint">翻译在本机进行，影片、声音和文稿不会上传。暂不下载会保留队列。</p>
          <p className="model-path">{translation.status.directory}</p>
        </>
      ) : (
        <>
          <p>{profile.hint}</p>
          <p>
            {!status
              ? "正在检查模型"
              : status.missingBytes
                ? "首次使用需从 Hugging Face 下载约 " +
                  (status.missingBytes >= 1073741824
                    ? (status.missingBytes / 1073741824).toFixed(2) + " GiB"
                    : Math.ceil(status.missingBytes / 1048576) + " MiB") +
                  " 的模型文件，请预留足够的磁盘空间。" +
                  (resume ? afterDownload : "")
                : "模型已校验，可在断网时从影片原声生成字幕。"}
          </p>
          <p className="hint">语音识别只在本机进行。影片、声音和文稿不会上传。</p>
          {status && <p className="model-path">{status.directory}</p>}
        </>
      )}
      {downloading ? (
        <footer className="modal-footer">
          <Button className="outline" onClick={() => void cancel()}>
            取消下载
          </Button>
        </footer>
      ) : status?.missingBytes ? (
        <Footer cancelText="暂不下载">
          <Button icon={Download} className="solid" onClick={() => void download()}>
            同意并下载
          </Button>
        </Footer>
      ) : status && resume ? (
        <Footer>
          <Button className="solid" onClick={() => void (queue ? startBatch() : prepare())}>
            {queue ? "开始批量识别" : "开始识别"}
          </Button>
        </Footer>
      ) : (
        <footer className="modal-footer">
          <Button className="solid" onClick={() => dialog(null)}>
            完成
          </Button>
        </footer>
      )}
    </div>
  )
}

function TrackPicker({
  info,
  track,
  chooseTrack,
  startAt = 0,
}: {
  info: ProjectInfo
  track: number | null
  chooseTrack: (index: number) => void
  startAt?: number
}) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const generation = useRef(0)
  const [playing, setPlaying] = useState<number | null>(null)
  const [position, positionAt] = useState(Math.min(startAt, Math.max(0, info.media.durationMs - 500)))
  function stop() {
    generation.current++
    audio.current?.pause()
    audio.current = null
    setPlaying(null)
  }
  useEffect(
    () => () => {
      generation.current++
      audio.current?.pause()
    },
    [],
  )
  async function listen(id: number) {
    stop()
    if (playing === id) return
    const token = generation.current
    setPlaying(id)
    try {
      const url = await api.listen(info.id, id, position)
      if (token !== generation.current) return
      const el = new Audio(url)
      audio.current = el
      el.onended = stop
      await el.play()
    } catch (e) {
      if (token === generation.current) {
        stop()
        fail(e)
      }
    }
  }
  return (
    <>
      <p className="hint">请选择包含对白或旁白的音轨。可移动下方滑块，从指定位置试听 12 秒。</p>
      <div className="track-list">
        {info.media.tracks.map((t, i) => (
          <div key={t.index} className={track === t.index ? "chosen" : ""}>
            <button
              onClick={() => {
                stop()
                chooseTrack(t.index)
              }}
            >
              <i>{track === t.index && <Check size={13} />}</i>
              <div>
                <strong>
                  {trackName(t, i)} {t.isDefault && <small>默认</small>}
                </strong>
                <span>
                  {t.codec.toUpperCase()} · {t.channels} 声道 · 流 {t.index}
                </span>
              </div>
            </button>
            <Button icon={playing === t.index ? Pause : Headphones} onClick={() => void listen(t.index)}>
              {playing === t.index ? "停止" : "试听"}
            </Button>
          </div>
        ))}
      </div>
      <div className="audition-time">
        <span>{clock(position, 0)}</span>
        <input
          aria-label="试听位置"
          type="range"
          min={0}
          max={Math.max(0, info.media.durationMs - 500)}
          step={100}
          value={position}
          onChange={(e) => {
            stop()
            positionAt(+e.target.value)
          }}
        />
        <span>{clock(info.media.durationMs, 0)}</span>
      </div>
    </>
  )
}

function BatchTracks() {
  const row = useBatch((s) => s.rows.find((r) => r.id === s.trackRow))
  const [track, chooseTrack] = useState(row?.track ?? null)
  if (!row?.info) return <p>该文件已从队列移出。</p>
  return (
    <div className="track-form">
      <strong className="block truncate" title={row.path}>
        {filename(row.path)}
      </strong>
      <TrackPicker info={row.info} track={track} chooseTrack={chooseTrack} />
      <Footer>
        <Button
          className="solid"
          disabled={track === null || row.status !== "ready"}
          onClick={() => {
            if (track !== null) editRow(row.id, { track })
            dialog(null)
          }}
        >
          使用此音轨
        </Button>
      </Footer>
    </div>
  )
}

function Tracks({ project }: { project: Project }) {
  const [track, chooseTrack] = useState(() => get().track)
  const [language, chooseLanguage] = useState(() => get().language)
  const preferred = useStudio((s) => s.recognitionMode)
  const [selectedMode, chooseMode] = useState<RecognitionMode | null>(null)
  const mode = selectedMode ?? preferred
  const { info } = project
  return (
    <div className="track-form">
      <TrackPicker info={info} track={track} chooseTrack={chooseTrack} startAt={player.now()} />
      <RecognitionSettings language={language} onLanguage={chooseLanguage} mode={mode} onMode={chooseMode} />
      <p className="hint mode-tip">
        <strong>Whisper {recognitionModes[mode].model}</strong> · {recognitionModes[mode].hint}
        {language === "multi" && " 按对白停顿分段检测语种。"}
      </p>
      {(canRetry(project) || needsNewDraft(project)) && (
        <p className="hint">
          {info.recognitionDevice && (
            <span className="previous-device">
              上次使用 {recognitionModes[info.recognitionMode ?? "fast"].label} · {info.recognitionDevice}
            </span>
          )}
          {info.detectedLanguage &&
            "上次识别语种为" + (languages[info.detectedLanguage] ?? info.detectedLanguage) + "。"}
          {canRetry(project)
            ? "将从头识别并沿用当前项目。已有的识别结果可在「历史稿」中查看。"
            : "重新识别会另建一份稿件。当前字幕和手动修改将保留在项目列表中。"}
        </p>
      )}
      <Footer>
        <Button
          className="solid"
          onClick={() => {
            if (selectedMode) chooseRecognition(selectedMode, false)
            set({ track, language })
            void prepare()
          }}
        >
          开始识别
        </Button>
      </Footer>
    </div>
  )
}

function Export({ project }: { project: Project }) {
  const { info, cues } = project
  const hasTranslation = cues.some((c) => c.translation)
  const [format, changeFormat] = useState<Format>("srt")
  const [content, setContent] = useState<CaptionMode>(hasTranslation ? get().captionMode : "source")
  const [all, scope] = useState(true)
  const [from, start] = useState(1)
  const [to, end] = useState(cues.length)
  const [zeroStart, shift] = useState(false)
  const [name, rename] = useState(info.name.replace(/[\/\\:*?"<>|]/g, "_"))
  const [preview, show] = useState("")
  const [saving, block] = useState(false)
  const untranslated = useMemo(() => {
    if (content !== "both" && content !== "sourceFirst") return 0
    return (all ? cues : cues.slice(from - 1, to)).filter((c) => !c.translation).length
  }, [content, all, cues, from, to])
  const options = useMemo<ExportOptions>(
    () => ({ format, content, zeroStart: !all && zeroStart, ...(all ? {} : { first: from, last: to }) }),
    [format, all, content, zeroStart, from, to],
  )
  useEffect(() => {
    let current = true
    show("")
    set({ alert: "" })
    api
      .preview(project, options)
      .then((content) => {
        if (current) show(content)
      })
      .catch((e) => {
        if (current) fail(e)
      })
    return () => {
      current = false
    }
  }, [project, options])
  async function save() {
    if (saving || !preview || !name.trim()) return
    block(true)
    try {
      const file = await api.save(project, options, name)
      if (file) {
        dialog(null)
        notify(native ? "导出完成" : "已下载 " + file, native ? file : "")
      }
    } catch (e) {
      fail(e)
    } finally {
      block(false)
    }
  }
  return (
    <form
      className="export-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="segmented">
        {(["srt", "vtt", ...(native ? ["ass" as const] : []), "txt"] as Format[]).map((f) => (
          <Button key={f} active={f === format} onClick={() => changeFormat(f)}>
            {f === "vtt" ? "WebVTT" : f.toUpperCase()}
          </Button>
        ))}
      </div>
      <p className="hint">
        {info.stage !== "complete"
          ? "任务未完成，仅导出已生成的字幕。"
          : format === "txt"
            ? "纯文稿，不含时间码。"
            : format === "ass"
              ? "ASS 基础字幕，时间精确到厘秒。"
              : "带时间码的字幕，可用于播放器或剪辑软件。"}
      </p>
      <div className="field-row">
        <label>
          字幕内容
          <select value={content} onChange={(e) => setContent(e.target.value as CaptionMode)}>
            {Object.entries(captionModes).map(
              ([mode, label]) =>
                (hasTranslation || mode === "source") && (
                  <option value={mode} key={mode}>
                    {label}
                  </option>
                ),
            )}
          </select>
        </label>
        <label>
          导出范围
          <select value={all ? "all" : "range"} onChange={(e) => scope(e.target.value === "all")}>
            <option value="all">全部已出稿字幕</option>
            <option value="range">指定连续字幕</option>
          </select>
        </label>
      </div>
      {!all && (
        <div className="field-row range-fields">
          <input
            aria-label="起始句"
            type="number"
            min={1}
            max={cues.length}
            value={from || ""}
            onChange={(e) => start(+e.target.value)}
          />
          到
          <input
            aria-label="结束句"
            type="number"
            min={1}
            max={cues.length}
            value={to || ""}
            onChange={(e) => end(+e.target.value)}
          />
          <label>
            <input type="checkbox" checked={zeroStart} onChange={(e) => shift(e.target.checked)} />
            首句从零开始
          </label>
        </div>
      )}
      <div className="preview-heading">
        <b>文件预览</b>
        <span>{all ? cues.length : Math.max(0, to - from + 1)} 句 · UTF-8</span>
      </div>
      {untranslated > 0 && (
        <p className="hint">其中 {untranslated} 句尚未翻译，双语字幕中将仅保留这些句子的原文。</p>
      )}
      <pre className="export-preview">{preview}</pre>
      <label>
        文件名
        <div className="suffix">
          <input
            {...literalInput}
            aria-label="文件名"
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <span>.{format}</span>
        </div>
      </label>
      <Footer>
        <Button className="solid" icon={Download} type="submit" disabled={saving || !preview || !name.trim()}>
          {native ? "另存为…" : "下载字幕"}
        </Button>
      </Footer>
    </form>
  )
}

function ChineseScript({ project }: { project: Project }) {
  const { cues } = project
  const saving = useStudio((s) => s.saving)
  const [source, setSource] = useState<Source>(() =>
    (translationSource(project) === "ja" || !cues.some((c) => /\p{Script=Han}/u.test(c.text))) &&
    cues.some((c) => /\p{Script=Han}/u.test(c.translation))
      ? "translation"
      : "text",
  )
  const [to, setTarget] = useState<Script>("cn")
  const [change, setChange] = useState<Change | null>(null)
  const [index, move] = useState(0)
  const locked = cues.filter((c) => c.locked).length
  const count = change?.after.length ?? 0
  useEffect(() => {
    let active = true
    move(0)
    setChange(null)
    scriptChange(cues, source, to)
      .then((result) => {
        if (active) setChange(result)
      })
      .catch(() => {
        if (active) fail("无法加载本机字典，请重新打开转换预览。")
      })
    return () => {
      active = false
    }
  }, [cues, source, to])
  async function apply() {
    if (!change || !count || saving) return
    if (await commit(change)) {
      dialog(null)
      notify("已转换 " + count + " 句 · " + shortcut("Ctrl+Z") + " 撤销")
    }
  }
  return (
    <>
      <div className="field-row">
        <label>
          转换范围
          <select value={source} onChange={(e) => setSource(e.target.value as Source)} disabled={saving}>
            <option value="text">原文</option>
            {cues.some((c) => c.translation) && <option value="translation">译文</option>}
          </select>
        </label>
        <label>
          目标字形
          <select value={to} onChange={(e) => setTarget(e.target.value as Script)} disabled={saving}>
            {Object.entries(scripts).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="script-preview" aria-live="polite">
        {change && count > 0 ? (
          <>
            <div className="script-pagination">
              <span>预览 · {clock(change.before[index].startMs, 3)}</span>
              <div className="grow" />
              <Button
                icon={ChevronLeft}
                label="上一处改动"
                disabled={!index}
                onClick={() => move(index - 1)}
              />
              {index + 1} / {count}
              <Button
                icon={ChevronRight}
                label="下一处改动"
                disabled={index + 1 >= count}
                onClick={() => move(index + 1)}
              />
            </div>
            <p>{change.before[index][source]}</p>
            <p>{change.after[index][source]}</p>
          </>
        ) : (
          <span>{change ? "没有需要转换的未锁定字幕" : "正在加载本机字典…"}</span>
        )}
      </div>
      <p className="hint">
        {cues.some((c) => textLanguage(c[source])) && "所选内容含日语，转换可能会改变日文汉字。"}
        {locked ? "跳过已锁定的 " + locked + " 句。" : ""}只改文字，保留时间码。转换后可按{" "}
        {shortcut("Ctrl+Z")} 撤销。
      </p>
      <Footer>
        <Button className="solid" icon={Check} disabled={!count || saving} onClick={() => void apply()}>
          {count ? "转换 " + count + " 句" : "转换"}
        </Button>
      </Footer>
    </>
  )
}

function SearchCommands({ project }: { project: Project }) {
  const [query, update] = useState("")
  const [index, move] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()
  const at = parseTime(q)
  const actions = [
    { label: "导入素材", icon: FolderOpen, key: "Ctrl O", run: () => dialog("import") },
    { label: "批量识别", icon: ListVideo, key: "Ctrl Shift O", run: openBatch },
    { label: "新建文稿或粘贴字幕", icon: FilePlus2, key: "Ctrl N", run: () => dialog("new") },
    {
      label: "查找和替换字幕",
      icon: Search,
      key: "Ctrl F",
      run: () => {
        set({ find: false })
        toggleFind()
      },
    },
    {
      label: "字幕文稿",
      icon: ListMusic,
      key: "Ctrl B",
      run: () => set({ sidebar: true, translationPanel: false, precision: false, filter: "all" }),
    },
    {
      label: "精调时间码",
      icon: Clock3,
      key: "",
      run: () => set({ sidebar: true, translationPanel: false, precision: true }),
    },
    { label: "新建字幕", icon: Plus, key: "N", run: addCue },
    { label: "编辑当前字幕", icon: Pencil, key: "Enter", run: () => editCue() },
    { label: "复制全文", icon: Copy, key: "", run: copyAll },
    { label: "中日双向翻译", icon: Languages, key: "", run: () => showTranslation() },
    { label: "中文简繁转换", icon: Languages, key: "", run: () => dialog("script") },
    { label: "导出字幕", icon: Download, key: "Ctrl E", run: () => dialog("export") },
  ].filter((item) => item.label.includes(q))
  if (at !== null && at <= project.info.media.durationMs)
    actions.unshift({ label: "跳转到 " + clock(at, 3), icon: Clock3, key: "", run: () => player.seek(at) })
  if (q)
    for (const cue of project.cues) {
      if ((cue.text + "\n" + cue.translation).toLowerCase().includes(q)) {
        actions.push({
          label: [cue.translation, cue.text].filter(Boolean).join("  "),
          key: clock(cue.startMs, 3),
          icon: Headphones,
          run: () => {
            set({ filter: "all", query: "" })
            selectCue(cue)
          },
        })
        if (actions.length > 80) break
      }
    }
  function run(i: number) {
    if (!actions[i]) return
    dialog(null)
    void actions[i].run()
  }
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" })
  }, [index])
  return (
    <>
      <div className="command-query">
        <Search size={17} />
        <input
          autoFocus
          placeholder="查找命令、字幕，或输入 01:30.500"
          value={query}
          onChange={(e) => {
            update(e.target.value)
            move(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              move((index + (e.key === "ArrowUp" ? -1 : 1) + actions.length) % Math.max(1, actions.length))
            }
            if (e.key === "Enter") run(index)
          }}
        />
        <kbd>Esc</kbd>
      </div>
      <div className="command-list" ref={list}>
        {actions.map((action, i) => (
          <button
            key={i}
            type="button"
            className={index === i ? "chosen" : ""}
            onMouseMove={() => move(i)}
            onClick={() => run(i)}
          >
            <action.icon size={15} />
            <span className="grow truncate">{action.label}</span>
            <kbd>{shortcut(action.key)}</kbd>
          </button>
        ))}
        {!actions.length && <p className="hint">没有找到匹配的命令或字幕</p>}
      </div>
    </>
  )
}

function Style() {
  const size = useStudio((s) => s.subtitleSize)
  const bottom = useStudio((s) => s.subtitleBottom)
  return (
    <div className="style-form">
      <label>
        字幕大小 · {size}%
        <input
          type="range"
          min="60"
          max="160"
          value={size}
          onChange={(e) => set({ subtitleSize: +e.target.value })}
        />
      </label>
      <label>
        距画面底部 · {bottom}%
        <input
          type="range"
          min="2"
          max="48"
          value={bottom}
          onChange={(e) => set({ subtitleBottom: +e.target.value })}
        />
      </label>
      <p className="hint">仅调整工作台预览。SRT 保存所选字幕和时间码，字体由播放器控制。</p>
      <Footer cancelText="恢复默认" onCancel={() => set({ subtitleSize: 100, subtitleBottom: 7 })}>
        <Button className="solid" onClick={() => dialog(null)}>
          完成
        </Button>
      </Footer>
    </div>
  )
}

function Shortcuts() {
  return (
    <div className="shortcuts">
      {[
        ["播放或暂停", "Space"],
        ["回听、循环本句", "R / L"],
        ["上一句、下一句", "↑ / ↓"],
        ["前后跳转 2 秒", "← / →"],
        ["编辑、新增字幕", "Enter / N"],
        ["拆分、合并下一句", "S / M"],
        ["撤销、重做", "Ctrl Z / Y"],
        ["切换文稿栏", "Ctrl B"],
        ["切换时间线、辅助线", "T / G"],
        ["全屏预览", "F"],
        ["查命令或跳转时间", "Ctrl K / G"],
        ["查找和替换", "Ctrl F"],
        ["新建、导入", "Ctrl N / O"],
        ["批量识别", "Ctrl Shift O"],
        ["导出字幕", "Ctrl E"],
        ["缩放时间线", "Ctrl + 滚轮"],
        ["取消调整或编辑", "Esc"],
      ].map(([label, key]) => (
        <div key={label}>
          <span>{label}</span>
          <kbd>{shortcut(key)}</kbd>
        </div>
      ))}
    </div>
  )
}

export function Modals() {
  const modal = useStudio((s) => s.modal)
  const project = useStudio((s) => s.project)
  const recent = useStudio((s) => s.recent)
  const alert = useStudio((s) => s.alert)
  const editing = useStudio((s) => s.editing)
  const busy = useStudio((s) => !!s.downloading || s.translationBusy)
  useEffect(() => {
    if (modal === "projects") void refresh()
  }, [modal])
  if (!modal) return null
  const title =
    modal === "edit" && !project?.cues.some((c) => c.id === editing?.id) ? "添加字幕" : titles[modal]
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) dialog(null)
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={"backdrop modal-" + modal} />
        <Dialog.Content
          aria-describedby={undefined}
          className={"dialog modal-" + modal}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            if (busy) e.preventDefault()
          }}
        >
          <header className="modal-head">
            <Dialog.Title>{title}</Dialog.Title>
            {!busy && (
              <Dialog.Close asChild>
                <Button icon={X} label="关闭对话框" />
              </Dialog.Close>
            )}
          </header>
          {alert && (
            <div role="alert" className="form-error">
              {alert}
            </div>
          )}
          {modal === "import" && (
            <>
              <ImportZone small />
              <Button className="outline batch-import" icon={ListVideo} onClick={openBatch}>
                批量识别
                <kbd>{shortcut("Ctrl Shift O")}</kbd>
              </Button>
              <SampleCard compact />
              <p className="hint storage-note">
                <HardDrive size={16} />
                文件保存在本机。样片使用预置文稿，导入影片将按原声转写。
              </p>
            </>
          )}
          {modal === "new" && <Create />}
          {modal === "batchTrack" && <BatchTracks />}
          {modal === "projects" && (
            <>
              <Recent items={recent} />
              <div className="other-sample">
                <Button icon={ListMusic} onClick={() => void openProject(() => api.sample("iceland"))}>
                  打开样片《冰岛南岸》
                </Button>
              </div>
            </>
          )}
          {(modal === "prepare" || modal === "models" || modal === "batchTranslation") && (
            <ModelDialog resume={modal === "prepare"} />
          )}
          {modal === "shortcuts" && <Shortcuts />}
          {modal === "style" && <Style />}
          {project && (
            <>
              {modal === "export" && <Export project={project} />}
              {modal === "search" && <SearchCommands project={project} />}
              {modal === "track" && <Tracks project={project} />}
              {modal === "offset" && <Offset project={project} />}
              {modal === "script" && <ChineseScript project={project} />}
              {modal === "translate" && (
                <Suspense fallback={<p>正在打开翻译…</p>}>
                  <TranslationDialog project={project} />
                </Suspense>
              )}
              {modal === "edit" && editing && <EditForm cue={editing} project={project} />}
              {modal === "delete" && <DeleteCue />}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
