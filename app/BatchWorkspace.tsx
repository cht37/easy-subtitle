import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ArrowLeft,
  ArrowUpToLine,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CircleSlash,
  Cpu,
  Crosshair,
  Ellipsis,
  FileVideo2,
  FolderOpen,
  FolderPlus,
  Headphones,
  Languages,
  ListVideo,
  LoaderCircle,
  Pause,
  PenLine,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import { native } from "./api"
import {
  canTranslate,
  configure,
  editRow,
  exportRows,
  filename,
  finished,
  moveFirst,
  needsAttention,
  processing,
  removeRows,
  requeue,
  retryable,
  setBatch,
  stopBatch,
  summary,
  useBatch,
  type BatchRow,
} from "./batch"
import { Button, Menu, Shot } from "./controls"
import { captionModes, clock, languages, recognitionModes, trackName } from "./domain"
import { Language, Recognition } from "./Home"
import { shortcut } from "./platform"
import { chooseBatch, dialog, leaveBatch, notify, reopen, startBatch, useStudio } from "./studio"
import { targets } from "./translation"

const filters = {
  all: "全部",
  pending: "待出稿",
  done: "已出稿",
  skipped: "已跳过",
  issues: "需检查",
}
type Filter = keyof typeof filters

function useConfirmation() {
  const [open, change] = useState(false)
  useEffect(() => {
    if (!open) return
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || useStudio.getState().modal) return
      if ((event.target as HTMLElement).closest("[role=menu]")) return
      event.preventDefault()
      change(false)
    }
    document.addEventListener("keydown", dismiss, true)
    return () => document.removeEventListener("keydown", dismiss, true)
  }, [open])
  return [open, change] as const
}

async function saveFiles(rows: BatchRow[]) {
  const result = await exportRows(rows)
  if (!result) return
  const { path, count, failed } = result
  notify(
    "已导出 " + count + " 份 SRT" + (failed ? "，" + failed + " 项未保存" : ""),
    path.slice(0, -filename(path).length),
  )
}

function EmptyQueue() {
  return (
    <div className="batch-empty">
      <button className="drop-target" onClick={() => void chooseBatch()}>
        <div className="folder-illustration">
          <FolderOpen size={44} strokeWidth={1.45} />
          <Plus className="folder-plus" size={15} strokeWidth={2.5} />
        </div>
        <strong>{native ? "拖入多个音视频文件" : "用两部样片体验批量流程"}</strong>
        <span>
          {native ? "也可拖入文件夹，仅添加当前层的音视频" : "网页使用预置文稿，本机语音识别需使用桌面版"}
        </span>
        <span className="pick-button">
          <Plus size={15} />
          {native ? "选择文件" : "添加样片"}
          <kbd>{shortcut("Ctrl O")}</kbd>
        </span>
      </button>
    </div>
  )
}

function FileSettings({ row, language, locked }: { row: BatchRow; language: string; locked: boolean }) {
  const { info, track } = row
  if (!info) return null
  const tracks = info.media.tracks
  const index = tracks.findIndex((t) => t.index === track)
  const current = tracks[index]
  if (row.sample) return <span>样片 · 预置双语文稿</span>
  const selected = row.language ?? language
  const options = [
    {
      label: "跟随整批 · " + languages[language],
      checked: !row.language,
      action: () => editRow(row.id, { language: undefined }),
    },
    null,
    ...Object.entries(languages).map(([key, label]) => ({
      label: key === "multi" ? "多语种 · 分段检测" : label,
      checked: row.language === key,
      action: () => editRow(row.id, { language: key }),
    })),
  ]
  return (
    <>
      <Menu
        trigger={
          <Button
            className={"file-setting" + (row.language ? " custom" : "")}
            disabled={locked}
            title={(row.language ? "单独设置" : "跟随整批") + " · " + languages[selected]}
            label={"设置 " + filename(row.path) + " 的语种"}
          >
            {languages[selected]}
            <ChevronDown size={12} />
          </Button>
        }
        items={options}
      />
      {current && (
        <>
          <span className="file-separator">·</span>
          {tracks.length > 1 ? (
            <Button
              className="file-setting batch-track"
              icon={Headphones}
              size={13}
              disabled={locked}
              title={trackName(current, index) + " · 选择或试听音轨"}
              onClick={() => {
                setBatch({ trackRow: row.id })
                dialog("batchTrack")
              }}
            >
              <span className="truncate">{trackName(current, index)}</span>
              <ChevronDown size={12} />
            </Button>
          ) : (
            <span className="truncate">
              {current.codec.toUpperCase()} · {current.channels} 声道
            </span>
          )}
        </>
      )}
      {row.newDraft && <span className="batch-fork">另建稿件</span>}
    </>
  )
}

function FileStatus({ row, stopping }: { row: BatchRow; stopping: boolean }) {
  const { status, count, processed, info } = row
  if (status === "translating") {
    const { done, total } = row.translation!
    return (
      <div className="batch-state working">
        <span>
          <Languages size={15} />
          {stopping ? "正在停止" : "翻译中 " + Math.floor((100 * done) / (total || 1)) + "%"}
        </span>
        <progress value={done} max={total || 1} aria-label="本片翻译进度" />
      </div>
    )
  }
  if (status === "running") {
    const progress = Math.min(99, Math.floor((100 * (processed ?? 0)) / (info?.media.durationMs || 1)))
    return (
      <div className="batch-state working">
        <span>
          <AudioLines size={15} />
          {stopping
            ? "正在停止"
            : row.stage === "waiting"
              ? "准备中"
              : row.stage === "reading"
                ? "读取音轨"
                : row.stage === "composing"
                  ? "整理字幕"
                  : "识别中 " + progress + "%"}
        </span>
        <progress value={progress} max={100} aria-label="本片识别进度" />
      </div>
    )
  }
  const [Icon, text] = {
    ready: [CircleDashed, "等待中"],
    skipped: [SkipForward, "已跳过"],
    queuedTranslation: [CircleDashed, "等待补译"],
    checking: [LoaderCircle, "检查中"],
    writing: [LoaderCircle, "保存中"],
    failed: [CircleAlert, "失败"],
    silent: [CircleAlert, "无人声"],
    cancelled: [CircleSlash, "已取消"],
    existing: [CheckCircle2, "已有稿件"],
    done: row.translationError
      ? [CircleAlert, "待补译"]
      : [CheckCircle2, row.translated ? (row.translated === count ? "已翻译" : "部分已译") : "已出稿"],
  }[status] as [typeof CircleAlert, string]
  return (
    <div className={"batch-state " + status + (finished(row) && row.translationError ? " incomplete" : "")}>
      <span>
        <Icon size={15} className={Icon === LoaderCircle ? "spin" : ""} />
        {text}
      </span>
      {status === "ready" && row.subtitles && (
        <small>{row.subtitles === "embedded" ? "内封字幕" : "外挂字幕"}</small>
      )}
      {!!count && (
        <small>
          {row.translated && row.translated < count ? row.translated + "/" : ""}
          {count} 句
        </small>
      )}
    </div>
  )
}

const FileRow = memo(function FileRow({
  row,
  language,
  locked,
  first,
  stopping,
  saving,
  exportKind,
  translationEnabled,
}: {
  row: BatchRow
  language: string
  locked: boolean
  first: boolean
  stopping: boolean
  saving: boolean
  exportKind: string
  translationEnabled: boolean
}) {
  const { id, info, status } = row
  const name = filename(row.path)
  const active = processing(row)
  // The translator skips locked cues. Explain why a partial draft can be
  // finished even when there are no more lines eligible for a fill.
  const lockedUntranslated =
    translationEnabled && finished(row) && row.count && row.missing !== undefined
      ? row.count - (row.translated ?? 0) - row.missing
      : 0
  const previous = row.previous?.status
  const hasSaved =
    previous === "existing" ||
    previous === "done" ||
    previous === "writing" ||
    previous === "translating" ||
    previous === "queuedTranslation"
  const open = () => row.projectId && void reopen(row.projectId)
  const remove = () => removeRows((r) => r.id === id)
  const error =
    active || status === "queuedTranslation"
      ? undefined
      : row.exportError
        ? "字幕保存失败 · " + row.exportError
        : row.translationError || row.error
  return (
    <div className={"batch-row" + (active ? " current" : "")} data-status={status}>
      {info ? (
        <Shot
          info={info}
          at={Math.min(8000, Math.floor(info.media.durationMs * 0.25))}
          className="batch-thumb"
        >
          <time>{clock(info.media.durationMs, 0)}</time>
        </Shot>
      ) : (
        <div className="batch-thumb placeholder">
          <FileVideo2 size={20} />
        </div>
      )}
      <div className="batch-file">
        <strong title={row.path} className="truncate">
          {name}
        </strong>
        <div className={"file-detail" + (error ? " problem" : "")} title={error || row.output || row.path}>
          {status === "translating" ? (
            <span className="truncate">
              {saving ? "正在保存译文" : "译为" + targets[row.translation!.target]} · {row.translation!.done}{" "}
              / {row.translation!.total} 句
            </span>
          ) : status === "queuedTranslation" ? (
            "保留原文和已有译文"
          ) : error ? (
            <span className="truncate">
              {row.exportError ? error : error.split(" · ")[0]}
              {!row.exportError &&
                row.translationError &&
                (row.translated ? " · 已保留 " + row.translated + " 句译文" : " · 已保留原文")}
            </span>
          ) : status === "ready" ? (
            <FileSettings row={row} language={language} locked={locked} />
          ) : status === "skipped" ? (
            row.subtitles === "embedded" ? (
              "检测到内封字幕轨"
            ) : (
              "检测到同名外挂字幕"
            )
          ) : status === "checking" ? (
            "正在读取媒体信息"
          ) : status === "running" ? (
            <span className="truncate">
              {clock(row.processed ?? 0, 0)} / {clock(info?.media.durationMs ?? 0, 0)} · {row.count ?? 0} 句
            </span>
          ) : lockedUntranslated > 0 ? (
            <span className="truncate">
              {lockedUntranslated} 句锁定未译 ·{" "}
              {row.output ? "已保存 " + filename(row.output) : "打开稿件可解锁"}
            </span>
          ) : row.output ? (
            <span className="truncate">已保存 {filename(row.output)}</span>
          ) : status === "existing" ? (
            "保留已有字幕和修改"
          ) : status === "cancelled" ? (
            row.count ? (
              "已保留部分字幕"
            ) : (
              "可重新加入队列"
            )
          ) : status === "silent" ? (
            "请检查音轨或更换识别模式"
          ) : row.sample ? (
            "样片 · 预置双语文稿"
          ) : (
            "已保存在本机项目中"
          )}
        </div>
      </div>
      <FileStatus row={row} stopping={stopping} />
      <div className="batch-row-actions">
        {status === "running" || status === "translating" ? (
          <Button
            icon={Square}
            size={13}
            label={(status === "translating" ? "取消翻译 " : "取消识别 ") + name}
            title={status === "translating" ? "保留已译句子，继续下一项" : "取消此项，继续下一项"}
            disabled={stopping || saving}
            onClick={() => void stopBatch(false)}
          >
            取消
          </Button>
        ) : finished(row) ? (
          <Button icon={PenLine} size={14} onClick={open} label={"打开 " + name}>
            打开
          </Button>
        ) : (
          retryable(row) && (
            <Button
              icon={RotateCcw}
              size={14}
              title="重新加入队列"
              label={"重新排队 " + name}
              disabled={locked}
              onClick={() => requeue([row])}
            >
              重新排队
            </Button>
          )
        )}
        {!active && (
          <Menu
            align="end"
            trigger={
              <Button icon={Ellipsis} label={name + " 的更多操作"} disabled={locked && status !== "ready"} />
            }
            items={[
              status === "ready" && {
                label: "优先识别",
                icon: ArrowUpToLine,
                disabled: first,
                action: () => moveFirst(id),
              },
              !locked &&
                status === "ready" &&
                !!row.language && {
                  label: "跟随整批语种",
                  icon: RotateCcw,
                  action: () => editRow(id, { language: undefined }),
                },
              !finished(row) &&
                (hasSaved || !!row.count) &&
                !!row.projectId && {
                  label: hasSaved ? "打开已存稿件" : "打开部分稿件",
                  icon: PenLine,
                  action: open,
                },
              native &&
                finished(row) && {
                  label: "另建稿件重新识别",
                  icon: RotateCcw,
                  action: () => requeue([row], true),
                },
              native &&
                finished(row) && {
                  label: "导出" + exportKind + " SRT",
                  icon: Upload,
                  action: () => void saveFiles([row]),
                },
              { label: "移出队列", icon: X, action: remove },
            ]}
          />
        )}
      </div>
    </div>
  )
})

function BatchChoice<T extends string>({
  label,
  value,
  options,
  busy,
  onChange,
}: {
  label: string
  value: T
  options: Record<T, string>
  busy: boolean
  onChange: (value: T) => void
}) {
  return (
    <div className="batch-option batch-choice">
      <span>{label}</span>
      {busy ? (
        <strong>{options[value]}</strong>
      ) : (
        <Menu
          align="end"
          restoreFocus
          trigger={
            <Button title={label} label={label + " · " + options[value]}>
              {options[value]}
              <ChevronDown size={13} />
            </Button>
          }
          items={(Object.keys(options) as T[]).map((key) => ({
            label: options[key],
            checked: value === key,
            action: () => onChange(key),
          }))}
        />
      )}
    </div>
  )
}

function Inspector() {
  const { rows, phase, language, skipSubtitled, sidecars, target, content, exporting, paused } = useBatch()
  const { ready, checking, skipped, completed, current, issues } = summary(rows)
  const mode = useStudio((s) => s.recognitionMode)
  const models = useStudio((s) => s.models)
  const busy = phase !== "idle" || exporting
  const active = phase === "running" || phase === "pausing" || phase === "stopping"
  const retry = rows.filter(retryable)
  const canRetry = !active && !checking && !ready && retry.length > 0
  const canExport = !active && !checking && !ready && completed > 0 && native
  const fill = !active && !checking && target ? rows.filter(canTranslate).length : 0
  const hasTranslations = rows.some((r) => finished(r) && r.translated)
  const showContent = target || hasTranslations || content !== "source"
  const incomplete = rows.some((r) => finished(r) && (r.count ?? 0) > (r.translated ?? 0))
  const demo = !native && !ready && !active ? rows.find(finished) : undefined
  const [confirmStop, confirm] = useConfirmation()
  useEffect(() => {
    if (!active) confirm(false)
  }, [active])
  const profile = recognitionModes[mode]
  const defaultTarget = language === "zh" ? "ja" : "zh"
  const readyLabel = !native ? "打开预置文稿" : (paused ? "继续识别" : "开始识别") + (target ? "并翻译" : "")
  return (
    <aside className="batch-inspector" aria-label="批量识别设置">
      <div className="batch-options">
        <h2>识别设置</h2>
        <div className="batch-option">
          <span>原声语种</span>
          {busy || !native ? (
            <strong>{native ? languages[language] : "英语"}</strong>
          ) : (
            <Language value={language} onChange={(language) => configure({ language })} />
          )}
        </div>
        <p>
          {!native
            ? "样片自带中英双语字幕。"
            : language === "multi"
              ? "同一音轨里交替使用不同语言时，按停顿分段检测。"
              : language === "auto"
                ? "逐个文件判断语种，也可以在列表里单独指定。"
                : "应用到所有跟随整批设置的文件。"}
        </p>
        {native && (
          <>
            <div className="batch-option">
              <span>识别模式</span>
              {busy ? <strong>{profile.label}</strong> : <Recognition />}
            </div>
            <p>{profile.hint}</p>
            <Button
              icon={Cpu}
              size={14}
              className="batch-model"
              disabled={busy}
              onClick={() => dialog("models")}
            >
              Whisper {profile.model} · {!models ? "检查中" : models.missingBytes ? "需下载" : "本机就绪"}
              {!busy && <ChevronRight size={13} />}
            </Button>
            <label
              className="batch-check batch-skip"
              title="检查内封字幕轨和同目录的同名外挂字幕，不检测画面中的硬字幕"
            >
              <input
                type="checkbox"
                checked={skipSubtitled}
                disabled={busy}
                onChange={(e) => configure({ skipSubtitled: e.target.checked })}
              />
              <span>
                <Check size={12} />
              </span>
              跳过已有字幕的影片
            </label>
          </>
        )}
        <h2>字幕与保存</h2>
        <div className="batch-save">
          <CheckCircle2 size={16} />
          {target ? "每个项目保留原文和译文" : "每个文件单独保存为项目"}
        </div>
        {native ? (
          <>
            <label className="batch-check batch-translate">
              <input
                type="checkbox"
                checked={!!target}
                disabled={busy}
                onChange={(e) => configure({ target: e.target.checked ? defaultTarget : undefined })}
              />
              <span>
                <Check size={12} />
              </span>
              识别后翻译字幕
            </label>
            {target && (
              <BatchChoice
                label="目标语言"
                value={target}
                options={targets}
                busy={busy}
                onChange={(target) => configure({ target })}
              />
            )}
            {showContent && (
              <BatchChoice
                label="SRT 内容"
                value={content}
                options={captionModes}
                busy={busy}
                onChange={(content) => configure({ content })}
              />
            )}
            <label className="batch-check batch-sidecar">
              <input
                type="checkbox"
                checked={sidecars}
                disabled={busy}
                onChange={(e) => configure({ sidecars: e.target.checked })}
              />
              <span>
                <Check size={12} />
              </span>
              同时在原片旁保存 SRT
            </label>
            <p>
              {content === "translation"
                ? "缺译的文件不会导出。"
                : content !== "source" && incomplete
                  ? "缺译的句子只显示原文。"
                  : sidecars
                    ? "重名时自动编号，保留已有字幕。"
                    : "可先校对，再统一导出字幕。"}
            </p>
          </>
        ) : (
          <p>此处仅演示队列和校对流程。自动识别、翻译和批量导出请使用桌面版。</p>
        )}
      </div>
      <div className="batch-controls">
        {active ? (
          <>
            {confirmStop ? (
              <>
                <p>
                  {target
                    ? "停止当前批次？将保留原文、已译句子和等待中的文件。"
                    : "停止当前识别？已生成的字幕和等待中的文件都会保留。"}
                </p>
                <div className="batch-stop">
                  <Button className="outline" onClick={() => confirm(false)}>
                    继续处理
                  </Button>
                  <Button
                    className="danger-solid"
                    onClick={() => {
                      confirm(false)
                      void stopBatch(true)
                    }}
                  >
                    {target ? "确认停止" : "停止识别"}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Button
                  className="solid"
                  icon={phase === "pausing" ? Play : Pause}
                  disabled={phase === "stopping" || (!ready && !checking && phase !== "pausing")}
                  onClick={() => setBatch({ phase: phase === "pausing" ? "running" : "pausing" })}
                >
                  {phase === "stopping" ? "正在停止" : phase === "pausing" ? "取消暂停" : "本片后暂停"}
                </Button>
                <Button
                  icon={Square}
                  size={13}
                  disabled={phase === "stopping" || current?.status === "writing"}
                  onClick={() => confirm(true)}
                >
                  停止批次
                </Button>
              </>
            )}
          </>
        ) : demo ? (
          <Button
            icon={PenLine}
            className="solid"
            onClick={() => demo.projectId && void reopen(demo.projectId)}
          >
            打开第一份稿件
          </Button>
        ) : skipped > 0 && skipped === rows.length ? (
          <p>如需识别这些影片，请取消勾选「跳过已有字幕的影片」。</p>
        ) : canRetry || canExport ? null : (
          <Button
            icon={phase === "checking" || checking ? LoaderCircle : Play}
            className={"solid batch-start" + (checking || phase === "checking" ? " waiting" : "")}
            disabled={!ready || !!checking || busy}
            onClick={() => void startBatch()}
          >
            {phase === "checking"
              ? "正在检查模型"
              : checking
                ? "正在检查文件"
                : readyLabel + (ready ? " · " + ready : "")}
          </Button>
        )}
        {!!fill && (
          <Button
            icon={Languages}
            className={(ready ? "outline" : "solid") + " batch-fill"}
            disabled={busy}
            onClick={() => void startBatch(true)}
          >
            {phase === "checking" && !ready ? "正在检查模型" : "补译缺失字幕 · " + fill + " 份"}
          </Button>
        )}
        {canExport && (
          <Button
            icon={Upload}
            className={fill ? "outline" : "solid"}
            disabled={busy}
            onClick={() => void saveFiles(rows.filter(finished))}
          >
            {exporting ? "正在导出" : "批量导出 SRT · " + completed}
          </Button>
        )}
        {!active && !fill && !!ready && (!!issues || !!completed) && <small>仅处理等待中的文件</small>}
        {!!fill && <small>只补译已出稿项目，跳过锁定句和已有译文</small>}
        {canExport && !canRetry && !fill && <small>选择一个文件夹，重名时自动编号</small>}
        {canRetry && (
          <Button
            icon={RotateCcw}
            className={canExport ? "" : "solid"}
            disabled={busy}
            onClick={() => requeue(retry)}
          >
            重新排队 · {retry.length} 项未完成
          </Button>
        )}
      </div>
    </aside>
  )
}

// Return from proofreading at the same place in a long queue. The view
// position is ephemeral, unlike the resumable file list.
let position: { filter: Filter; offset: number } = { filter: "all", offset: 0 }

export function BatchWorkspace() {
  const { rows, phase, language, paused, job, notice, exporting, content, target } = useBatch()
  const exportKind = content === "source" ? "原文" : content === "translation" ? "译文" : "双语"
  const returnTo = useStudio((s) => (s.project ? "返回编辑器" : "返回首页"))
  const { duration, checking, completed, ready, pending, skipped, issues, progress, current } = summary(rows)
  const [filter, changeFilter] = useState<Filter>(rows.length ? position.filter : "all")
  const [clearing, confirmClear] = useConfirmation()
  const back = useRef<HTMLButtonElement>(null)
  const locked = phase !== "idle" || exporting
  const list = useRef<HTMLDivElement>(null)
  const previousLength = useRef(rows.length)
  useEffect(() => {
    back.current?.focus({ preventScroll: true })
    return () => {
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>(".batch-entry")?.focus({ preventScroll: true }),
      )
    }
  }, [])
  useEffect(() => {
    if (previousLength.current < rows.length || !rows.length) {
      changeFilter("all")
      confirmClear(false)
    }
    previousLength.current = rows.length
  }, [rows.length])
  useEffect(() => {
    if (locked) confirmClear(false)
  }, [locked])
  const counts = { all: rows.length, pending, done: completed, skipped, issues }
  const tabs = (Object.keys(filters) as Filter[]).filter((key) => key !== "skipped" || skipped > 0)
  const selected = counts[filter] ? filter : "all"
  useEffect(() => {
    if (selected !== filter) changeFilter(selected)
  }, [filter, selected])
  const visible = rows.filter(
    (row) =>
      selected === "all" ||
      (selected === "done" && finished(row)) ||
      (selected === "skipped" && row.status === "skipped") ||
      (selected === "issues" && needsAttention(row)) ||
      (selected === "pending" && !finished(row) && !retryable(row) && row.status !== "skipped"),
  )
  // Only request thumbnails for the viewport and a small look-ahead.
  const files = useVirtualizer({
    count: visible.length,
    getScrollElement: () => list.current,
    getItemKey: (i) => visible[i].id,
    estimateSize: () => 87,
    overscan: 4,
    initialOffset: rows.length ? position.offset : 0,
  })
  useLayoutEffect(() => {
    const element = list.current
    return () => {
      position = { filter: selected, offset: element?.scrollTop ?? 0 }
    }
  }, [selected, !!rows.length])
  function locate() {
    if (!current) return
    const hidden = !visible.includes(current)
    if (hidden) changeFilter("all")
    const index = (hidden ? rows : visible).indexOf(current)
    requestAnimationFrame(() => files.scrollToIndex(index, { align: "center" }))
  }
  const first = rows.find((r) => r.status === "ready")
  const done = rows.length > 0 && !pending
  const allSkipped = rows.length > 0 && skipped === rows.length
  const resultText = allSkipped ? "全部已跳过" : issues || skipped ? "处理结束" : "全部出稿"
  const stateText =
    phase === "stopping"
      ? "正在停止"
      : phase === "pausing"
        ? "当前文件完成后暂停"
        : phase === "checking"
          ? "检查本机模型"
          : current
            ? "正在处理第 " + (rows.indexOf(current) + 1) + " 个文件"
            : paused && pending
              ? "已暂停"
              : checking
                ? "正在检查文件"
                : done
                  ? resultText
                  : ready + " 个待识别"
  return (
    <main className="batch-main">
      <div className="batch-frame">
        <div className="batch-heading">
          <button
            type="button"
            ref={back}
            className="tool icon"
            title={returnTo + "  Esc"}
            aria-label={returnTo}
            onClick={leaveBatch}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>批量识别</h1>
          {!!rows.length && (
            <span className="batch-total">
              {rows.length} 个文件{duration ? " · " + clock(duration, 0) : ""}
            </span>
          )}
          <div className="grow" />
          {native && (
            <Button icon={FolderPlus} onClick={() => void chooseBatch(true)} title="添加文件夹">
              添加文件夹
            </Button>
          )}
          {!!rows.length && (native || rows.length < 2) && (
            <Button icon={Plus} className="outline" onClick={() => void chooseBatch()}>
              {native ? "添加文件" : "添加样片"}
            </Button>
          )}
        </div>
        <div className="batch-board">
          <section className="batch-queue" aria-label="文件队列">
            <div className="batch-toolbar">
              {!rows.length ? (
                <h2>
                  <ListVideo size={18} />
                  文件队列
                </h2>
              ) : (
                tabs.map((key) => (
                  <button
                    key={key}
                    className="batch-filter"
                    aria-pressed={selected === key}
                    disabled={!counts[key]}
                    onClick={() => {
                      changeFilter(key)
                      list.current?.scrollTo({ top: 0 })
                    }}
                  >
                    {filters[key]}
                    <span>{counts[key]}</span>
                  </button>
                ))
              )}
              <div className="grow" />
              {!!rows.length && (
                <Button
                  className="clear-batch"
                  icon={Trash2}
                  size={14}
                  disabled={locked}
                  onClick={() => confirmClear(true)}
                  title="清空队列"
                >
                  清空
                </Button>
              )}
            </div>
            {clearing ? (
              <div className="batch-note" role="alert">
                <span>清空队列？原片和已保存的项目都会保留。</span>
                <Button onClick={() => confirmClear(false)}>取消</Button>
                <Button
                  className="danger"
                  onClick={() => {
                    removeRows(() => true)
                    confirmClear(false)
                  }}
                >
                  确定清空
                </Button>
              </div>
            ) : (
              notice && (
                <div className="batch-note" role="status">
                  <span>{notice}</span>
                  <Button icon={X} size={14} label="关闭队列提示" onClick={() => setBatch({ notice: "" })} />
                </div>
              )
            )}
            {!rows.length ? (
              <EmptyQueue />
            ) : (
              <div className="batch-files" ref={list}>
                <ul aria-label="批量识别文件" style={{ height: files.getTotalSize() }}>
                  {files.getVirtualItems().map(({ index, start }) => {
                    const row = visible[index]
                    return (
                      <li
                        key={row.id}
                        ref={files.measureElement}
                        data-index={index}
                        aria-posinset={index + 1}
                        aria-setsize={visible.length}
                        style={{ transform: "translateY(" + start + "px)" }}
                      >
                        <FileRow
                          row={row}
                          language={language}
                          locked={locked}
                          first={row.id === first?.id}
                          stopping={!!job?.cancelling && job.row === row.id}
                          saving={row.status === "translating" && !job}
                          exportKind={exportKind}
                          translationEnabled={!!target}
                        />
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {!!rows.length && (
              <footer className="batch-progress">
                <div>
                  <span role="status">
                    {current ? (
                      <Button
                        icon={Crosshair}
                        size={14}
                        className="batch-locate"
                        title="定位到当前文件"
                        onClick={locate}
                      >
                        {stateText}
                      </Button>
                    ) : (
                      stateText
                    )}
                  </span>
                  {!allSkipped && (
                    <span className="batch-tally">
                      已出稿 {completed} / {rows.length - skipped}
                      {!!issues && " · " + issues + " 项需检查"}
                    </span>
                  )}
                  <div className="grow" />
                  {native && !!completed && !done && !locked && (
                    <Button
                      icon={Upload}
                      title={"选择文件夹导出已完成的" + exportKind + " SRT"}
                      onClick={() => void saveFiles(rows.filter(finished))}
                    >
                      导出已完成项
                    </Button>
                  )}
                </div>
                {!allSkipped && <progress max={1} value={progress} aria-label="队列处理进度" />}
              </footer>
            )}
          </section>
          <Inspector />
        </div>
      </div>
    </main>
  )
}
