import { shortcut } from "./platform"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  FileUp,
  Headphones,
  Languages,
  ListMusic,
  Lock,
  Pencil,
  RefreshCcw,
  X,
} from "lucide-react"
import { api, native } from "./api"
import { Button } from "./controls"
import { localizeResults } from "./conversion"
import { clock, textLanguage, type Change, type Cue, type ModelStatus, type Project } from "./domain"
import { player } from "./player"
import "./translation.css"
import {
  commit,
  dialog,
  editCue,
  fail,
  get,
  notify,
  selectCue,
  set,
  showTranslation,
  useStudio,
} from "./studio"
import {
  direction,
  targets,
  matchTranslations,
  parseTimed,
  translationChange,
  translationSource,
  type Target,
  type TranslationProgress,
} from "./translation"

async function saveTranslations(change: Change) {
  if (!change.after.length) return true
  if (!(await commit(change))) return false
  set({ captionMode: "both", captions: true })
  return true
}

function Phrases({ source, translation }: { source: string; translation: string }) {
  return (
    <div className="translation-pair">
      <span>原文</span>
      <p lang={textLanguage(source)}>{source}</p>
      <span>译文</span>
      <p lang={textLanguage(translation)} className={translation ? "translated" : "dim"}>
        {translation || "尚未翻译"}
      </p>
    </div>
  )
}

function ImportPreview({ incoming, close }: { incoming: { name: string; cues: Cue[] }; close: () => void }) {
  const cues = useStudio((s) => s.project!.cues)
  const saving = useStudio((s) => s.saving)
  const [page, select] = useState(0)
  const change = useMemo(() => matchTranslations(cues, incoming.cues), [cues, incoming.cues])
  const count = change.after.length
  const index = Math.min(page, count - 1)
  const current = change.after[index]
  async function apply() {
    if (await saveTranslations(change)) {
      close()
      notify("已导入 " + count + " 句译文，可用 " + shortcut("Ctrl+Z") + " 撤销")
    }
  }
  return (
    <section className="mt-import">
      <div className="mt-heading">
        <strong>匹配预览</strong>
        <Button icon={X} label="取消导入译文" onClick={close} />
      </div>
      <p className="mt-filename">{incoming.name}</p>
      <p className="mt-hint">
        匹配到 {count} / {incoming.cues.length} 句。仅补入起点相差不超过 0.35
        秒且时段重叠的空白译文，跳过锁定句。
      </p>
      {current && (
        <>
          <div className="mt-heading">
            <span>
              {index + 1} / {count} · {clock(current.startMs)}
            </span>
            <div className="mt-actions">
              <Button
                icon={ChevronLeft}
                label="上一个匹配"
                disabled={!index}
                onClick={() => select(index - 1)}
              />
              <Button
                icon={ChevronRight}
                label="下一个匹配"
                disabled={index + 1 === count}
                onClick={() => select(index + 1)}
              />
            </div>
          </div>
          <Phrases source={current.text} translation={current.translation} />
        </>
      )}
      <div className="mt-actions">
        <Button className="solid" icon={Check} disabled={!count || saving} onClick={() => void apply()}>
          确认导入 {count} 句
        </Button>
        <Button onClick={close}>取消</Button>
      </div>
    </section>
  )
}

export function TranslationPanel() {
  const project = useStudio((s) => s.project)!
  const { cues } = project
  const selected = useStudio((s) => s.selectedId)
  const saving = useStudio((s) => s.saving)
  const source = useMemo(() => translationSource(project), [project])
  const target = useStudio((s) => s.translationTarget) ?? (source === "zh" ? "ja" : "zh")
  const [incoming, preview] = useState<{ name: string; cues: Cue[] } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const index = Math.max(
    0,
    cues.findIndex((c) => c.id === selected),
  )
  const current = cues[index]
  const missing = useMemo(() => cues.filter((c) => !c.translation && !c.locked), [cues])
  const done = cues.filter((c) => c.translation).length
  const locked = cues.length - missing.length - done
  function launch(onlyId?: string) {
    if (!native || get().saving || get().job) return
    set({ translationRequest: { target, onlyId } })
    dialog("translate")
  }
  async function read(file: File) {
    try {
      if (file.size > 16 * 1024 * 1024) throw Error("译文字幕超过 16 MiB，请检查文件")
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())
      preview({ name: file.name, cues: parseTimed(text) })
      set({ alert: "" })
    } catch (e) {
      fail(e instanceof TypeError ? "无法读取译文，请使用 UTF-8 编码的 SRT 或 VTT 字幕。" : e)
    }
  }
  return (
    <aside className="transcript mt-panel" aria-label="翻译">
      <header>
        <strong>翻译</strong>
        <div className="grow" />
        <Button icon={X} label="返回文稿" onClick={() => showTranslation(false)} />
      </header>
      <div className="mt-scroll">
        {incoming ? (
          <ImportPreview incoming={incoming} close={() => preview(null)} />
        ) : (
          <>
            <section>
              <div className="mt-heading">
                <strong>译文进度</strong>
                <b>
                  {done} / {cues.length} 句
                </b>
              </div>
              <progress aria-label="译文进度" value={done} max={cues.length || 1} />
              <label className="mt-direction">
                翻译方向
                <select
                  aria-label="翻译方向"
                  value={target}
                  onChange={(e) => set({ translationTarget: e.target.value as Target })}
                >
                  {(Object.keys(targets) as Target[]).map((t) => (
                    <option key={t} value={t}>
                      {direction(source, t)}
                    </option>
                  ))}
                </select>
              </label>
              {missing.length ? (
                <div className="mt-actions">
                  <Button
                    className="solid"
                    icon={Languages}
                    disabled={!native || saving}
                    onClick={() => launch()}
                  >
                    {(done || locked ? "补译缺失的 " : "翻译全部 ") + missing.length + " 句"}
                  </Button>
                  <Button
                    className="outline"
                    icon={FileUp}
                    disabled={saving}
                    onClick={() => file.current?.click()}
                  >
                    导入译文
                  </Button>
                  <input
                    type="file"
                    ref={file}
                    hidden
                    accept=".srt,.vtt"
                    aria-label="选择译文字幕"
                    onChange={(e) => {
                      const chosen = e.target.files?.[0]
                      if (chosen) void read(chosen)
                      e.target.value = ""
                    }}
                  />
                </div>
              ) : (
                <div className="mt-actions">
                  <Button
                    className="solid"
                    icon={Download}
                    disabled={!cues.length || saving}
                    onClick={() => dialog("export")}
                  >
                    预览并导出
                  </Button>
                  <Button className="outline" icon={ListMusic} onClick={() => showTranslation(false)}>
                    查看文稿
                  </Button>
                </div>
              )}
              <p className="mt-hint">
                {done === cues.length && done > 0
                  ? "已补齐全部译文。可逐句校对，或直接导出。"
                  : native
                    ? "本机翻译，保留已有译文和锁定句。"
                    : "自动翻译请使用 Mac 或 Windows 桌面版。可导入 SRT 或 VTT 译文。"}
                {locked > 0 && "还有 " + locked + " 句未译且已锁定。"}
                {project.info.jobId && source === "ja" && "日语人名、地名和同音词建议先回听校对。"}
              </p>
            </section>
            {current && (
              <section>
                <div className="mt-heading">
                  <strong>
                    当前第 {index + 1} 句 {current.locked && <Lock size={13} />}
                  </strong>
                  <div className="mt-actions">
                    <Button
                      icon={ChevronLeft}
                      label="上一句"
                      disabled={!index}
                      onClick={() => selectCue(cues[index - 1])}
                    />
                    <Button
                      icon={Headphones}
                      label="回听本句"
                      disabled={!project.info.media.sample && !project.info.media.path}
                      onClick={() => player.listen(current)}
                    />
                    <Button
                      icon={ChevronRight}
                      label="下一句"
                      disabled={index + 1 === cues.length}
                      onClick={() => selectCue(cues[index + 1])}
                    />
                  </div>
                </div>
                <Phrases source={current.text} translation={current.translation} />
                <div className="mt-actions">
                  <Button
                    className="outline"
                    icon={Pencil}
                    disabled={current.locked || saving}
                    onClick={() => editCue(current)}
                  >
                    编辑此句
                  </Button>
                  <Button
                    className="outline"
                    icon={current.translation ? RefreshCcw : Languages}
                    disabled={!native || current.locked || saving}
                    onClick={() => launch(current.id)}
                  >
                    {current.translation ? "重新翻译" : "翻译此句"}
                  </Button>
                </div>
              </section>
            )}
            {missing.length > 0 && (
              <section className="mt-pending">
                <div className="mt-heading">
                  <strong>待补译</strong>
                  <span>{missing.length} 句</span>
                </div>
                {missing.slice(0, 40).map((c) => (
                  <button key={c.id} className={current === c ? "current" : ""} onClick={() => selectCue(c)}>
                    <time>{clock(c.startMs, 1)}</time>
                    <span lang={textLanguage(c.text)}>{c.text}</span>
                  </button>
                ))}
                {missing.length > 40 && (
                  <p className="mt-hint">显示前 40 句，翻译时将处理所有未锁定的空白译文。</p>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  )
}

type Phase = "checking" | "ready" | "downloading" | "translating" | "saving" | "failed"
export function TranslationDialog({ project }: { project: Project }) {
  const request = useStudio((s) => s.translationRequest)!
  const [phase, setPhase] = useState<Phase>("checking")
  const [status, setStatus] = useState<ModelStatus | null>(null)
  const [bytes, update] = useState<[number, number]>([0, 0])
  const [event, show] = useState<TranslationProgress | null>(null)
  const [stopping, stop] = useState(false)
  const id = useRef("")
  const current = project.cues.find((c) => c.id === request.onlyId)
  const count = current ? 1 : project.cues.filter((c) => !c.locked && !c.translation).length
  const downloading = phase === "downloading"
  const running = phase === "translating" || phase === "saving"
  const needsModel = !!status?.missingBytes

  useEffect(() => {
    let active = true
    api
      .models("translation")
      .then((model) => {
        if (!active) return
        setStatus(model)
        setPhase("ready")
        if (!model.missingBytes && !current?.translation) void start(false)
      })
      .catch((e) => {
        if (!active) return
        setPhase("failed")
        fail(e)
      })
    return () => {
      active = false
    }
  }, [])

  async function cancelTask() {
    stop(true)
    try {
      if (!(await api.stop(id.current))) stop(false)
    } catch (e) {
      fail(e)
      stop(false)
    }
  }

  async function start(download: boolean) {
    if (get().translationBusy) return
    set({ translationBusy: true, alert: "" })
    let close = false
    let message = ""
    let failure = ""
    try {
      if (download) {
        id.current = "models"
        setPhase("downloading")
        update([0, status!.missingBytes])
        const ok = await api.download(update, "translation")
        if (!ok) {
          setPhase("ready")
          return
        }
        setStatus({ ...status!, missingBytes: 0 })
      }
      id.current = crypto.randomUUID()
      setPhase("translating")
      stop(false)
      const report = await api.translate(project, id.current, request, show)
      const live = get().project
      if (live?.info.id !== project.info.id || live.info.revision !== project.info.revision)
        throw Error("文稿已变更，本次译文没有写入。请重新翻译。")
      setPhase("saving")
      const results = await localizeResults(report.translations, request.target)
      const change = translationChange(project.cues, results, request.onlyId)
      if (!(await saveTranslations(change))) {
        setPhase("failed")
        return
      }
      close = true
      const saved = change.after.length
      message = report.stopped
        ? "已停止，保留 " + saved + " 句译文"
        : saved
          ? "已翻译 " + saved + " 句，可用 " + shortcut("Ctrl+Z") + " 撤销"
          : report.skipped
            ? "未生成完整译文"
            : "译文与原有内容一致"
      if (report.skipped) message += " · 跳过 " + report.skipped + " 句，请单独重试"
      if (report.error) failure = report.error + " 已保留 " + saved + " 句译文。"
    } catch (e) {
      setPhase("failed")
      fail(e)
    } finally {
      set({ translationBusy: false })
      stop(false)
      if (close) {
        dialog(null)
        if (failure) fail(failure)
        else notify(message)
      }
    }
  }

  return (
    <div className="models mt-task">
      <div className="engine">
        <Cpu size={26} />
        <div>
          <strong>
            {direction(translationSource(project), request.target)} · {count} 句
          </strong>
          <span>Hy-MT2-1.8B · Q4_K_M</span>
        </div>
      </div>
      {downloading ? (
        <>
          <div className="progress-label">
            <span>正在下载并校验翻译模型</span>
            <span>
              {(bytes[0] / 1048576).toFixed(1)} / {(bytes[1] / 1048576).toFixed(1)} MiB
            </span>
          </div>
          <progress value={bytes[0]} max={bytes[1] || 1} />
        </>
      ) : running ? (
        <>
          <div className="progress-label" role="status">
            <span>{phase === "saving" ? "正在保存译文" : event ? "正在翻译" : "正在校验并加载本机模型"}</span>
            <span>
              {event?.done ?? 0} / {event?.total ?? count} 句
            </span>
          </div>
          <progress value={event?.done ?? 0} max={event?.total ?? count} />
          {event && <Phrases source={event.source} translation={event.translation} />}
        </>
      ) : (
        <>
          {phase === "checking" && <p>正在检查翻译模型…</p>}
          {needsModel && (
            <>
              <p>
                首次使用需从 Hugging Face 下载腾讯翻译模型，约{" "}
                {(status!.missingBytes / 1073741824).toFixed(2)} GiB。下载并校验后会继续本次翻译。
              </p>
              <p className="hint">影片、声音和文稿留在本机。下载完成后即可离线进行中日双向翻译。</p>
              <p className="model-path">{status!.directory}</p>
            </>
          )}
          {current?.translation && (
            <>
              <p>重新翻译将替换本句已有译文，原文和时间码保持不变。可用 {shortcut("Ctrl+Z")} 撤销。</p>
              <Phrases source={current.text} translation={current.translation} />
            </>
          )}
        </>
      )}
      <footer className="modal-footer">
        {downloading || running ? (
          <Button
            className="outline"
            disabled={stopping || phase === "saving"}
            onClick={() => void cancelTask()}
          >
            {stopping ? "正在停止…" : downloading ? "取消下载" : "停止并保留已译"}
          </Button>
        ) : (
          <>
            <Button onClick={() => dialog(null)}>{needsModel ? "暂不下载" : "关闭"}</Button>
            {status && (
              <Button className="solid" icon={Languages} onClick={() => void start(needsModel)}>
                {needsModel ? "同意并下载" : current?.translation ? "确认重新翻译" : "重试翻译"}
              </Button>
            )}
          </>
        )}
      </footer>
    </div>
  )
}
