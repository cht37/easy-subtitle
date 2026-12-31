import { isMac, shortcut } from "./platform"
import {
  AudioLines,
  BetweenHorizontalStart,
  Captions,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Copy,
  Ellipsis,
  FastForward,
  FilePlus2,
  FolderOpen,
  Frame,
  Headphones,
  History,
  House,
  Keyboard,
  Languages,
  Layers3,
  ListChecks,
  ListVideo,
  LoaderCircle,
  Lock,
  LockOpen,
  Magnet,
  Maximize,
  Merge,
  Minus,
  MousePointer2,
  Palette,
  PanelBottom,
  Pause,
  Pencil,
  Play,
  Plus,
  RectangleHorizontal,
  Redo2,
  Repeat,
  Rewind,
  Scan,
  Scissors,
  Search,
  Shrink,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react"
import { native, windows } from "./api"
import { useBatch } from "./batch"
import { BatchEntry } from "./Home"
import { Button, Menu } from "./controls"
import { captionModes, clock, cueIssue, type CaptionMode } from "./domain"
import { player, useClock } from "./player"
import {
  addCue,
  chooseBatch,
  copyAll,
  dialog,
  editCue,
  get,
  home,
  merge,
  openBatch,
  redo,
  selected,
  showTranslation,
  set,
  split,
  toggleLock,
  undo,
  useStudio,
} from "./studio"
import { findNext, toggleFind } from "./Transcript"
import mark from "../assets/favicon.svg"

function ClockText({ duration }: { duration: number }) {
  const ms = useClock((s) => s.ms)
  return (
    <button className="clock-readout" title={shortcut("跳转到时间  Ctrl+G")} onClick={() => dialog("search")}>
      <strong>{clock(ms)}</strong>
      <span>/</span>
      {clock(duration)}
    </button>
  )
}

export function TitleBar() {
  const inBatch = useBatch((s) => s.visible)
  const project = useStudio((s) => s.project)
  const p = inBatch ? null : project
  const saving = useStudio((s) => s.saving)
  const job = useStudio((s) => s.job)
  const n = p?.cues.length ?? 0
  const macDesktop = native && isMac
  const homeButton = (
    <Button icon={House} title="返回首页" className="home-button" disabled={!!job} onClick={home} />
  )
  return (
    <header className="titlebar" data-tauri-drag-region>
      {(!macDesktop || !p) && (
        <Menu
          trigger={
            <button className="brand" title="EZ Subtitle 主菜单" aria-label="主菜单">
              {!macDesktop && <img src={mark} alt="" />}
              {!p && <strong>EZ Subtitle</strong>}
              <ChevronDown size={12} />
            </button>
          }
          items={[
            {
              label: inBatch ? "添加文件" : "导入素材",
              icon: FolderOpen,
              key: "Ctrl O",
              disabled: !!job,
              action: () => (inBatch ? chooseBatch() : dialog("import")),
            },
            !inBatch && {
              label: "批量识别",
              icon: ListVideo,
              key: "Ctrl Shift O",
              disabled: !!job,
              action: openBatch,
            },
            {
              label: "新建文稿",
              icon: FilePlus2,
              key: "Ctrl N",
              disabled: !!job,
              action: () => dialog("new"),
            },
            { label: "全部项目", icon: History, disabled: !!job, action: () => dialog("projects") },
            null,
            native && { label: "本机识别模型", icon: AudioLines, action: () => dialog("models") },
            { label: "键盘快捷键", icon: Keyboard, key: "?", action: () => dialog("shortcuts") },
          ]}
        />
      )}
      {p && (
        <>
          {!macDesktop && homeButton}
          <button
            className="project-tab"
            disabled={!!job}
            onClick={() => dialog("projects")}
            title={p.info.name + " · 切换项目"}
          >
            {!macDesktop && p.info.media.sample && <span className="sample-tag">样片</span>}
            <strong className="truncate">{p.info.name}</strong>
            {macDesktop && p.info.media.sample && <span className="sample-tag">样片</span>}
            <ChevronDown size={13} />
          </button>
          {macDesktop && homeButton}
          <Menu
            trigger={
              <Button className="new-project" icon={Plus} size={15} disabled={!!job}>
                新建项目
              </Button>
            }
            items={[
              { label: "导入素材", icon: FolderOpen, action: () => dialog("import") },
              { label: "批量识别", icon: ListVideo, action: openBatch },
              { label: "空白或粘贴文稿", icon: FilePlus2, action: () => dialog("new") },
            ]}
          />
        </>
      )}
      <div className="grow h-full" data-tauri-drag-region />
      <div className="title-actions">
        {p ? (
          <>
            <span className="save-state">
              {saving ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}
              {saving ? "保存中" : "已保存"}
            </span>
            <BatchEntry compact />
            <Button icon={Search} title={shortcut("查命令或字幕  Ctrl+K")} onClick={() => dialog("search")} />
            <Button icon={History} title="全部项目" disabled={!!job} onClick={() => dialog("projects")} />
            <Button
              className="solid export"
              icon={Upload}
              size={15}
              disabled={!n || !!job || saving}
              onClick={() => dialog("export")}
            >
              导出字幕{n > 0 && <span>{n}</span>}
            </Button>
            <span className="divider" />
            <Menu
              align="end"
              trigger={<Button icon={Ellipsis} label="更多选项" />}
              items={[
                { label: "复制全文", icon: Copy, disabled: !n, action: copyAll },
                { label: "查找和替换", icon: Search, key: "Ctrl F", action: toggleFind },
                {
                  label: "中文简繁转换",
                  icon: Languages,
                  disabled: !n || !!job || saving,
                  action: () => dialog("script"),
                },
                { label: "键盘快捷键", icon: Keyboard, key: "?", action: () => dialog("shortcuts") },
                native && { label: "识别模型", icon: AudioLines, action: () => dialog("models") },
              ]}
            />
          </>
        ) : (
          <Button icon={CircleHelp} title="键盘快捷键" onClick={() => dialog("shortcuts")}>
            快捷键
          </Button>
        )}
      </div>
      {windows && !isMac && (
        <div className="window-buttons">
          <Button icon={Minus} size={14} label="最小化" onClick={() => void windows?.minimize()} />
          <Button
            icon={Square}
            size={12}
            label="最大化或还原"
            onClick={() => void windows?.toggleMaximize()}
          />
          <Button icon={X} size={15} label="关闭窗口" onClick={() => void windows?.close()} />
        </div>
      )}
    </header>
  )
}

export function toggleSidebar() {
  const { sidebar, translationPanel } = get()
  if (translationPanel) return showTranslation(false)
  set({ sidebar: !sidebar, grid: sidebar })
}
export function focusPreview() {
  set({ expanded: !get().expanded })
}

export function Tools() {
  const p = useStudio((s) => s.project)!
  const cue = useStudio(selected)
  const job = useStudio((s) => s.job)
  const sidebar = useStudio((s) => s.sidebar)
  const translating = useStudio((s) => s.translationPanel)
  const grid = useStudio((s) => s.grid)
  const timeline = useStudio((s) => s.timeline)
  const precision = useStudio((s) => s.precision)
  const reviewing = useStudio((s) => s.filter === "issues")
  const issues = p.cues.filter(cueIssue).length
  const canEdit = cue && !cue.locked
  const hasAudio = p.info.media.tracks.length > 0
  return (
    <nav className="editbar">
      <Button className="import-btn" disabled={!!job} onClick={() => dialog("import")}>
        <span>
          <Plus size={16} />
        </span>
        导入素材
      </Button>
      <Button
        icon={Layers3}
        size={18}
        active={sidebar && !translating}
        title={shortcut("切换文稿栏  Ctrl+B")}
        onClick={toggleSidebar}
      >
        文稿
      </Button>
      <span className="divider" />
      <Menu
        trigger={
          <Button className="select-tool" icon={MousePointer2} title="编辑工具">
            <ChevronDown size={12} />
          </Button>
        }
        items={[
          { label: "新建字幕", key: "N", icon: Type, action: addCue },
          { label: "编辑当前字幕", disabled: !canEdit, key: "Enter", icon: Pencil, action: () => editCue() },
          { label: "拆分当前字幕", disabled: !canEdit, key: "S", icon: Scissors, action: split },
          { label: "合并下一句", disabled: !canEdit, key: "M", icon: Merge, action: merge },
        ]}
      />
      <Button icon={Frame} label="构图辅助线  G" active={grid} onClick={() => set({ grid: !grid })} />
      <Button icon={Type} label="新建字幕  N" onClick={addCue} />
      <Button icon={Scissors} label="在播放头拆分  S" disabled={!canEdit} onClick={split} />
      <Button
        icon={Merge}
        label="合并下一句  M"
        disabled={!canEdit || cue === p.cues.at(-1)}
        onClick={merge}
      />
      <Button
        icon={Clock3}
        label="精调时间码"
        active={precision}
        onClick={() => set({ precision: !precision, sidebar: true, translationPanel: false })}
      />
      <Button
        icon={cue?.locked ? Lock : LockOpen}
        label={cue?.locked ? "解锁本句" : "锁定本句"}
        active={cue?.locked}
        disabled={!cue}
        onClick={() => toggleLock()}
      />
      <div className="grow" />
      {hasAudio && (
        <Button icon={AudioLines} disabled={!!job} title="切换音轨或重新识别" onClick={() => dialog("track")}>
          识别
        </Button>
      )}
      <Button
        icon={ListChecks}
        active={reviewing}
        onClick={() => {
          set({ sidebar: true, translationPanel: false, filter: reviewing ? "all" : "issues", query: "" })
          if (!reviewing && issues) findNext(1)
        }}
      >
        校对{issues > 0 && <span className="count">{issues}</span>}
      </Button>
      <Button
        icon={Languages}
        active={translating && sidebar}
        disabled={!!job || !p.cues.length}
        onClick={() => showTranslation(!(translating && sidebar))}
      >
        翻译
      </Button>
      <Button icon={Palette} onClick={() => dialog("style")}>
        样式
      </Button>
      <span className="divider" />
      <Menu
        align="end"
        trigger={
          <Button icon={RectangleHorizontal} title="工作区布局" className="layout-selector">
            {precision ? "精调" : sidebar ? "原始" : "画面"}
            <ChevronDown size={12} />
          </Button>
        }
        items={[
          {
            label: "画面剪辑",
            checked: !sidebar,
            action: () => set({ sidebar: false, translationPanel: false, precision: false, grid: true }),
          },
          {
            label: "字幕文稿",
            checked: sidebar && !precision,
            action: () => set({ sidebar: true, translationPanel: false, precision: false, grid: false }),
          },
          {
            label: "精调时间码",
            checked: sidebar && precision,
            action: () => set({ sidebar: true, translationPanel: false, precision: true, grid: false }),
          },
        ]}
      />
      <Button icon={PanelBottom} label="切换时间线  T" onClick={() => set({ timeline: !timeline })} />
    </nav>
  )
}

export function Transport({ zoom, change }: { zoom: number; change: (value: number) => void }) {
  const duration = useStudio((s) => s.project!.info.media.durationMs)
  const cue = useStudio(selected)
  const history = useStudio((s) => s.history.length)
  const future = useStudio((s) => s.future.length)
  const captions = useStudio((s) => s.captions)
  const captionMode = useStudio((s) => s.captionMode)
  const translations = useStudio((s) => s.project!.cues.some((c) => c.translation))
  const expanded = useStudio((s) => s.expanded)
  const timeline = useStudio((s) => s.timeline)
  const snap = useStudio((s) => s.snap)
  const playing = useClock((s) => s.playing)
  const muted = useClock((s) => s.muted)
  const speed = useClock((s) => s.speed)
  const loop = useClock((s) => s.loop)
  return (
    <div className="transport">
      <div className="history-tools">
        <Button icon={Undo2} label={shortcut("撤销  Ctrl+Z")} disabled={!history} onClick={undo} />
        <Button icon={Redo2} label={shortcut("重做  Ctrl+Y")} disabled={!future} onClick={redo} />
        <Button
          icon={Trash2}
          label={shortcut("删除本句  Delete")}
          disabled={!cue || cue.locked}
          onClick={() => dialog("delete")}
        />
        <span className="divider" />
        <Button
          icon={Magnet}
          label={shortcut("吸附边界  Alt 暂停吸附")}
          active={snap}
          onClick={() => set({ snap: !snap })}
        />
        <Button
          icon={Repeat}
          label="循环本句  L"
          active={loop}
          disabled={!cue}
          onClick={() => player.loop(cue)}
        />
        <Button
          className="offset"
          icon={BetweenHorizontalStart}
          label="整体平移时间码"
          onClick={() => dialog("offset")}
        />
        <Button
          icon={Headphones}
          label="回听本句  R"
          disabled={!cue}
          onClick={() => cue && player.listen(cue)}
        />
        <Button
          className="quick-edit"
          icon={Pencil}
          label={shortcut("编辑当前字幕  Enter")}
          disabled={!cue || cue.locked}
          onClick={() => editCue()}
        />
        {timeline && (
          <div className="zoom-tools">
            <Button icon={Minus} label="缩小时间线" onClick={() => change(zoom - 7)} />
            <input
              type="range"
              aria-label="时间线缩放"
              min={0}
              max={100}
              value={Math.round(zoom)}
              onChange={(e) => change(+e.target.value)}
            />
            <Button icon={Plus} label="放大时间线" onClick={() => change(zoom + 7)} />
            <Button icon={Scan} label="适配整部影片" onClick={() => change(0)} />
          </div>
        )}
      </div>
      <div className="play-controls">
        <Button icon={Rewind} label="后退两秒" onClick={() => player.seek(player.now() - 2000)} />
        <Button icon={SkipBack} label="上一句" onClick={() => findNext(-1)} />
        <Button
          className="play"
          icon={playing ? Pause : Play}
          size={17}
          label={playing ? "暂停" : "播放"}
          onClick={() => player.toggle(cue)}
        />
        <Button icon={SkipForward} label="下一句" onClick={() => findNext(1)} />
        <Button icon={FastForward} label="前进两秒" onClick={() => player.seek(player.now() + 2000)} />
      </div>
      <div className="play-options">
        <ClockText duration={duration} />
        <Menu
          align="end"
          trigger={
            <Button className="speed" title="播放速度">
              {speed.toFixed(speed % 0.5 ? 2 : 1)}×
            </Button>
          }
          items={[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => ({
            label: v + "×",
            checked: speed === v,
            action: () => player.speed(v),
          }))}
        />
        <Button icon={muted ? VolumeX : Volume2} label={muted ? "取消静音" : "静音"} onClick={player.mute} />
        <Menu
          align="end"
          trigger={<Button icon={Captions} className={captions ? "" : "dim"} label="字幕显示" />}
          items={[
            ...(Object.keys(captionModes) as CaptionMode[])
              .filter((mode) => translations || mode === "source")
              .map((mode) => ({
                label: captionModes[mode],
                checked: captions && mode === (translations ? captionMode : "source"),
                action: () => set({ captions: true, captionMode: mode }),
              })),
            { label: "关闭字幕", checked: !captions, action: () => set({ captions: false }) },
          ]}
        />
        <Button icon={expanded ? Shrink : Maximize} label="全屏预览  F" onClick={focusPreview} />
      </div>
    </div>
  )
}
