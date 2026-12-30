import { literalInput, shortcut } from "./platform"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { defaultRangeExtractor, elementScroll, useVirtualizer } from "@tanstack/react-virtual"
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Copy,
  Crosshair,
  Ellipsis,
  Headphones,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Replace,
  Search,
  Timer,
  Trash2,
  X,
} from "lucide-react"
import { Button, Menu, Shot, useSize } from "./controls"
import { clock, cueIssue, isActive, textLanguage, type Cue, type ProjectInfo } from "./domain"
import {
  addCue,
  commit,
  copyAll,
  dialog,
  editCue,
  get,
  selectCue,
  selected,
  set,
  toggleLock,
  useStudio,
  type Filter,
} from "./studio"
import { player, useClock } from "./player"

const filters: Record<Filter, string> = {
  all: "全部字幕",
  edited: "已修改",
  locked: "已锁定",
  issues: "待校对",
}
function filterCues(cues: Cue[], filter: Filter, query: string) {
  const q = query.trim().toLowerCase()
  return cues.filter(
    (c) =>
      (filter === "all" ||
        (filter === "edited" && c.edited) ||
        (filter === "locked" && c.locked) ||
        (filter === "issues" && cueIssue(c))) &&
      (!q || c.text.toLowerCase().includes(q) || c.translation.toLowerCase().includes(q)),
  )
}
export function findNext(direction: 1 | -1) {
  const { project, selectedId, filter, query } = get()
  if (!project) return
  const list = filterCues(project.cues, filter, query)
  if (!list.length) return
  const current = list.findIndex((c) => c.id === selectedId)
  const i =
    current === -1
      ? direction === 1
        ? 0
        : list.length - 1
      : (current + direction + list.length) % list.length
  selectCue(list[i])
}
export function toggleFind() {
  const find = !get().find
  set({ find, query: "", sidebar: true, translationPanel: false, filter: "all" })
  if (find) player.pause()
}
function SearchBar({ cues }: { cues: Cue[] }) {
  const query = useStudio((s) => s.query)
  const [replacement, setReplacement] = useState("")
  const [confirm, ask] = useState(false)
  const [replace, show] = useState(false)
  const candidates = cues.filter(
    (c) => !c.locked && query.trim() && (c.text.includes(query) || c.translation.includes(query)),
  )
  function replaceAll() {
    if (!confirm) {
      ask(true)
      return
    }
    const update = (t: string) => t.split(query).join(replacement)
    void commit({
      before: candidates,
      after: candidates.map((c) => ({ ...c, text: update(c.text), translation: update(c.translation) })),
    })
    ask(false)
  }
  return (
    <div
      className="find-bar"
      onKeyDown={(e) => {
        if (e.key === "Escape") toggleFind()
        if (e.key === "Enter" && !e.nativeEvent.isComposing) findNext(e.shiftKey ? -1 : 1)
      }}
    >
      <div>
        <input
          {...literalInput}
          autoFocus
          placeholder="查找字幕"
          value={query}
          onChange={(e) => {
            set({ query: e.target.value })
            ask(false)
          }}
        />
        <span className="dim">{cues.length}</span>
        <Button icon={ChevronUp} label="上一处" onClick={() => findNext(-1)} />
        <Button icon={ChevronDown} label="下一处" onClick={() => findNext(1)} />
        <Button icon={Replace} label="显示替换" active={replace} onClick={() => show(!replace)} />
        <Button icon={X} label="关闭查找" onClick={toggleFind} />
      </div>
      {replace && (
        <div>
          <input
            {...literalInput}
            placeholder="替换为"
            value={replacement}
            onChange={(e) => {
              setReplacement(e.target.value)
              ask(false)
            }}
          />
          <Button disabled={!candidates.length} onClick={replaceAll}>
            {confirm ? "确认替换 " + candidates.length + " 句" : "全部替换"}
          </Button>
        </div>
      )}
    </div>
  )
}

function CueRow({
  info,
  cue,
  number,
  active,
  precision,
  review,
}: {
  info: ProjectInfo
  cue: Cue
  number: number
  active: boolean
  precision: boolean
  review: boolean
}) {
  const [field, edit] = useState<"text" | "translation" | null>(null)
  const provisional = useStudio((s) => (s.draft?.id === cue.id ? s.draft : null))
  const shown = provisional ?? cue
  const issue = cueIssue(cue)
  const input = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)

  useLayoutEffect(() => {
    if (field) {
      input.current?.focus()
      input.current?.select()
    }
  }, [field])
  useEffect(
    () => () => {
      if (get().draft?.id === cue.id && field) set({ draft: null })
    },
    [cue.id, field],
  )

  function startEdit(target: "text" | "translation") {
    if (cue.locked) return
    selectCue(cue)
    done.current = false
    edit(target)
    set({ draft: { ...cue } })
  }
  function finish(save: boolean) {
    if (done.current) return
    done.current = true
    const draft = get().draft
    edit(null)
    set({ draft: null })
    if (save && field && draft && draft.id === cue.id && draft[field] !== cue[field])
      void commit({ before: [cue], after: [draft] })
  }
  const line = (key: "text" | "translation") => {
    const main = key === "translation" || !cue.translation
    if (field === key)
      return (
        <textarea
          {...literalInput}
          key={key}
          lang={textLanguage(shown[key])}
          aria-label={key === "text" ? "编辑原文" : "编辑译文"}
          className="inline-editor"
          rows={1}
          ref={input}
          value={shown[key]}
          onChange={(e) => set({ draft: { ...shown, [key]: e.target.value } })}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === "Escape") {
              e.preventDefault()
              finish(false)
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              finish(true)
            }
          }}
        />
      )
    return (
      <div
        key={key}
        lang={textLanguage(shown[key])}
        className={main ? "cue-main" : "cue-sub"}
        title={shown[key]}
        onDoubleClick={(e) => {
          e.stopPropagation()
          startEdit(key)
        }}
      >
        {shown[key]}
      </div>
    )
  }
  const menu = [
    { label: "回听本句", icon: Headphones, key: "R", action: () => selectCue(cue, true) },
    { label: "编辑文字与时间", icon: Pencil, key: "Enter", disabled: cue.locked, action: () => editCue(cue) },
    {
      label: cue.locked ? "解锁" : "锁定",
      icon: cue.locked ? LockOpen : Lock,
      action: () => toggleLock(cue),
    },
    {
      label: "删除此句",
      icon: Trash2,
      danger: true,
      disabled: cue.locked,
      action: () => {
        selectCue(cue)
        dialog("delete")
      },
    },
  ]
  return (
    <div
      className={"cue-row" + (active ? " active" : "") + (field ? " editing" : "")}
      data-cue={cue.id}
      onClick={() => selectCue(cue)}
      onDoubleClick={() => startEdit("text")}
      onContextMenu={(e) => {
        e.preventDefault()
        selectCue(cue)
        editCue(cue)
      }}
      aria-current={active || undefined}
    >
      {precision ? (
        <button
          className="time-pair"
          onClick={(e) => {
            e.stopPropagation()
            selectCue(cue)
            editCue(cue)
          }}
        >
          <span>{String(number).padStart(2, "0")}</span>
          <div>{clock(shown.startMs, 3)}</div>
          <div>{clock(shown.endMs, 3)}</div>
        </button>
      ) : (
        <Shot info={info} at={(cue.startMs + cue.endMs) / 2} className="cue-picture">
          <span>{String(number).padStart(2, "0")}</span>
        </Shot>
      )}
      <div className="cue-copy">
        {cue.translation && line("translation")}
        {line("text")}
        {!cue.translation && (
          <div className="cue-meta">
            {review ? (
              issue
            ) : (
              <>
                {clock(shown.startMs, 3)} <ArrowRight size={10} /> {clock(shown.endMs, 3)}
              </>
            )}
          </div>
        )}
      </div>
      <div
        className="row-actions"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {!precision && <time>{clock(shown.startMs, 0)}</time>}
        {cue.locked ? (
          <Button icon={Lock} size={13} label="解锁本句" onClick={() => toggleLock(cue)} />
        ) : (
          issue && (
            <span className="issue" title={issue}>
              <CircleAlert size={13} />
            </span>
          )
        )}
        <Menu
          align="end"
          trigger={
            <Button className="row-more" icon={Ellipsis} size={15} label={"第 " + number + " 句操作"} />
          }
          items={menu}
        />
      </div>
    </div>
  )
}

export function Transcript() {
  const project = useStudio((s) => s.project)!
  const cue = useStudio(selected)
  const filter = useStudio((s) => s.filter)
  const query = useStudio((s) => s.query)
  const find = useStudio((s) => s.find)
  const precision = useStudio((s) => s.precision)
  const { info, cues } = project
  const list = useMemo(() => filterCues(cues, filter, query), [cues, filter, query])
  const indexes = useMemo(() => new Map(cues.map((c, i) => [c.id, i + 1])), [cues])
  const container = useRef<HTMLDivElement>(null)
  const manual = useClock((s) => s.manualTranscript)
  const expectedTop = useRef(0)
  useEffect(() => () => player.browse("manualTranscript", false), [])
  const { height } = useSize(container)
  const draftId = useStudio((s) => s.draft?.id)
  const draftIndex = draftId ? list.findIndex((c) => c.id === draftId) : -1
  const activeIndex = list.findIndex((c) => c.id === cue?.id)
  const rows = useVirtualizer({
    count: list.length,
    getScrollElement: () => container.current,
    scrollToFn(offset, options, instance) {
      // Remember the actual, possibly clamped offset. Programmatic moves
      // emit the same scroll events as a wheel or a scrollbar drag.
      elementScroll(offset, options, instance)
      expectedTop.current = container.current?.scrollTop ?? 0
    },
    estimateSize: () => 53,
    getItemKey: (i) => list[i].id,
    overscan: 4,
    // Keep an unfinished inline edit mounted while scrolling through a long draft.
    rangeExtractor: (range) => {
      const visible = defaultRangeExtractor(range)
      if (draftIndex >= 0 && !visible.includes(draftIndex)) visible.push(draftIndex)
      return visible
    },
  })
  function locate() {
    player.browse("manualTranscript", false)
    if (activeIndex >= 0) rows.scrollToIndex(activeIndex, { align: "auto" })
    else if (cue) set({ query: "", filter: "all" })
  }
  useLayoutEffect(() => {
    if (!manual && activeIndex >= 0) rows.scrollToIndex(activeIndex, { align: "auto" })
  }, [activeIndex, manual, precision, rows, height])
  return (
    <aside className="transcript">
      <header>
        <Menu
          trigger={
            <Button>
              {filters[filter]}
              <span className="dim">{list.length}</span>
              <ChevronDown size={13} />
            </Button>
          }
          items={Object.entries(filters).map(([value, label]) => ({
            label,
            checked: filter === value,
            action: () => set({ filter: value as Filter, query: "" }),
          }))}
        />
        <div className="grow" />
        <Button
          icon={Timer}
          label="显示详细时间码"
          active={precision}
          onClick={() => set({ precision: !precision })}
        />
        <Button
          icon={Crosshair}
          label="定位选中字幕"
          title={manual ? "定位选中字幕并恢复跟随" : undefined}
          className={manual ? "resume-transcript" : ""}
          onClick={locate}
        />
        <Button icon={Search} label={shortcut("查找和替换  Ctrl+F")} active={find} onClick={toggleFind} />
        <Button icon={Plus} label="添加字幕  N" onClick={addCue} />
        <Button icon={Copy} label="复制全文" disabled={!cues.length} onClick={() => void copyAll()} />
        <Button icon={X} label="收起文稿" onClick={() => set({ sidebar: false })} />
      </header>
      {find && <SearchBar cues={list} />}
      <div
        className="row-scroller"
        ref={container}
        onScroll={(event) => {
          const el = event.currentTarget
          const end = el.scrollHeight - el.clientHeight
          const clamped = expectedTop.current > end && Math.abs(el.scrollTop - end) < 1
          if (!clamped && el.scrollTop !== expectedTop.current) player.browse("manualTranscript", true)
          expectedTop.current = el.scrollTop
        }}
      >
        {list.length ? (
          <div style={{ height: rows.getTotalSize(), position: "relative" }}>
            {rows.getVirtualItems().map((v) => {
              const row = list[v.index]
              return (
                <div
                  key={v.key}
                  className="virtual-row"
                  style={{ height: v.size, transform: "translateY(" + v.start + "px)" }}
                >
                  <CueRow
                    info={info}
                    cue={row}
                    number={indexes.get(row.id)!}
                    active={cue?.id === row.id}
                    precision={precision}
                    review={filter === "issues"}
                  />
                </div>
              )
            })}
          </div>
        ) : (
          <div className="empty-list">
            {isActive(info.stage)
              ? "识别出的字幕会逐段显示在这里"
              : filter === "issues"
                ? "没有待校对项"
                : cues.length
                  ? "没有匹配的字幕"
                  : "暂无字幕"}
            {!cues.length && !isActive(info.stage) && (
              <Button className="outline" icon={Plus} onClick={addCue}>
                添加第一句
              </Button>
            )}
            {filter !== "all" && <Button onClick={() => set({ filter: "all" })}>返回全部字幕</Button>}
          </div>
        )}
      </div>
      <footer>
        {cue ? (
          <>
            <button className="cue-time" disabled={cue.locked} onClick={() => editCue(cue)}>
              {clock(cue.startMs, 3)} <ArrowRight size={13} /> {clock(cue.endMs, 3)}
            </button>
            <span className="dim duration">{((cue.endMs - cue.startMs) / 1000).toFixed(2)} s</span>
            <div className="grow" />
            <Button icon={Headphones} label="回听本句" onClick={() => player.listen(cue)} />
            <Button icon={Pencil} disabled={cue.locked} label="编辑文字和时间" onClick={() => editCue(cue)} />
            <Button
              icon={cue.locked ? Lock : LockOpen}
              label={cue.locked ? "解锁" : "锁定"}
              onClick={() => toggleLock(cue)}
            />
          </>
        ) : (
          <span className="dim">{info.media.tracks.length ? "原声转写" : "本机文稿"}</span>
        )}
      </footer>
    </aside>
  )
}
