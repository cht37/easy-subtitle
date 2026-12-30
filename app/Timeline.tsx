import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { AudioLines, Captions, Crosshair, Film, ListVideo, Lock, Rows2 } from "lucide-react"
import { api, source } from "./api"
import { Transport } from "./Bars"
import { Button, Shot, useResize, useSize } from "./controls"
import {
  clamp,
  clock,
  defaultZoom,
  dragTiming,
  linesFor,
  textLanguage,
  timelineScale,
  visibleCues,
  type Cue,
  type DragMode,
  type ProjectInfo,
} from "./domain"
import { player, useClock } from "./player"
import { commit, editCue, get, selectCue, set, useStudio } from "./studio"

function useWave(info: ProjectInfo) {
  const [peaks, change] = useState<Uint8Array>()
  const { id, media } = info
  const track = media.tracks.length > 1 && info.stage === "waiting" ? null : info.track
  useEffect(() => {
    change(undefined)
    let active = true
    async function load() {
      if (media.sample) {
        // Bound to the two small local fixtures. User media is decoded only in Rust.
        const ctx = new OfflineAudioContext(1, 1, 16000)
        const audio = await ctx.decodeAudioData(await (await fetch(source(info))).arrayBuffer())
        const data = audio.getChannelData(0)
        const result = new Uint8Array(Math.ceil(data.length / 400))
        for (let i = 0; i < data.length; i++) {
          const bin = Math.floor(i / 400)
          result[bin] = Math.max(result[bin], Math.min(255, Math.abs(data[i]) * 255))
        }
        return result
      }
      if (track !== null) return api.waveform(id, track)
    }
    load()
      .then((values) => {
        if (active) change(values)
      })
      .catch(() => {
        if (active) change(undefined)
      })
    return () => {
      active = false
    }
  }, [id, track, media.sample])
  return peaks
}

function TimeCanvas({
  kind,
  scale,
  scroll,
  peaks,
}: {
  kind: "ruler" | "wave"
  scale: number
  scroll: number
  peaks?: Uint8Array
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { width: w, height: h } = useSize(canvas)
  useLayoutEffect(() => {
    if (!w || !h) return
    const el = canvas.current!,
      ctx = el.getContext("2d")!
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(w * dpr)
    el.height = Math.round(h * dpr)
    ctx.scale(dpr, dpr)
    if (kind === "ruler") {
      const steps = [
        250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 900000, 1800000,
        3600000,
      ]
      const step = steps.find((value) => value * scale >= 93) ?? 3600000
      const subdivisions = step * scale < 110 ? 5 : 10
      const tick = step / subdivisions
      ctx.font = '460 11px "Geist",sans-serif'
      for (let i = Math.floor(scroll / (scale * tick)); i * tick * scale <= w + scroll; i++) {
        const x = Math.round(i * tick * scale - scroll)
        const major = i % subdivisions === 0
        ctx.fillStyle = major ? "#ffffff50" : "#ffffff1c"
        ctx.fillRect(x, h - 10, 1, major ? 9 : 6)
        if (major) {
          ctx.fillStyle = "#c9c4c4"
          ctx.fillText(clock(Math.round(i * tick), step < 1000 ? 2 : 0), x, 13)
        }
      }
    } else {
      ctx.fillStyle = "#ffffff24"
      ctx.fillRect(0, Math.floor(h / 2), w, 1)
      if (!peaks) return
      ctx.fillStyle = "#cac0bcaa"
      for (let x = 0; x < w; x += 2) {
        const start = Math.floor((x + scroll) / scale / 25)
        const end = Math.min(peaks.length, Math.ceil((x + scroll + 2) / scale / 25))
        let peak = 0
        for (let i = start; i < end; i++) peak = Math.max(peak, peaks[i] ?? 0)
        const height = Math.max(1, Math.round(Math.sqrt(peak / 255) * (h - 5)))
        ctx.fillRect(x, Math.round((h - height) / 2), 1, height)
      }
    }
  }, [kind, w, h, scale, scroll, peaks])
  return <canvas ref={canvas} className={kind + "-canvas"} aria-hidden />
}

// At fit-to-window zoom a long project may show thousands of cues. Leave
// only the selection in the DOM and draw the rest on one viewport-sized canvas.
function Overview({
  cues,
  scale,
  scroll,
  selected,
}: {
  cues: Cue[]
  scale: number
  scroll: number
  selected: string | null
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { width, height } = useSize(canvas)
  useLayoutEffect(() => {
    if (!width || !height) return
    const el = canvas.current!,
      ctx = el.getContext("2d")!
    const ratio = window.devicePixelRatio || 1
    el.width = Math.round(width * ratio)
    el.height = Math.round(height * ratio)
    ctx.scale(ratio, ratio)
    for (const cue of cues) {
      if (cue.id === selected) continue
      const x = cue.startMs * scale - scroll
      const w = Math.max(1, (cue.endMs - cue.startMs) * scale - 1)
      ctx.fillStyle = cue.locked ? "#b2ac9060" : "#ffffff24"
      ctx.fillRect(x, 0, w, height)
    }
  }, [cues, scale, scroll, selected, width, height])
  return <canvas className="overview-cues" ref={canvas} aria-hidden />
}

function playheadPosition(ms: number, scale: number, scroll: number) {
  return Math.round(ms * scale - scroll)
}
function Playhead({ scale, scroll, width }: { scale: number; scroll: number; width: number }) {
  const ms = useClock((s) => s.ms)
  const x = playheadPosition(ms, scale, scroll)
  if (x < 0 || x > width) return null
  const label = clock(ms)
  const inset = 12 + label.length * 4
  return (
    <div className="playhead" style={{ transform: "translateX(" + x + "px)" }}>
      <span style={{ left: clamp(x, inset, width - inset) - x }}>{label}</span>
      <i />
      <b />
    </div>
  )
}

function FilmStrip({
  info,
  cue,
  width,
  height,
}: {
  info: ProjectInfo
  cue: Cue
  width: number
  height: number
}) {
  if (!info.media.videoCodec)
    return (
      <div className="sound-strip">
        <AudioLines size={17} />
      </div>
    )
  const count = clamp(Math.round(width / (Math.max(32, height) * 1.65)), 1, 24)
  return (
    <div className="film-strip">
      {Array.from({ length: count }, (_, i) => (
        <Shot key={i} info={info} at={cue.startMs + ((i + 0.5) * (cue.endMs - cue.startMs)) / count} />
      ))}
    </div>
  )
}

function TrackArea({ zoom, onZoom }: { zoom: number; onZoom: (v: number) => void }) {
  const project = useStudio((s) => s.project)!
  const selected = useStudio((s) => s.selectedId)
  const draft = useStudio((s) => s.draft)
  const precise = useStudio((s) => s.precision)
  const mode = useStudio((s) => s.captionMode)
  const { info, cues } = project
  const duration = info.media.durationMs
  const [scroll, scrollTo] = useState(0)
  const viewport = useRef<HTMLDivElement>(null)
  const { width, height } = useSize(viewport)
  const peaks = useWave(info)
  const scale = timelineScale(duration, width, zoom)
  const pixels = Math.max(width, Math.ceil(duration * scale))
  const visible = useMemo(
    () => visibleCues(cues, (scroll - 15) / scale, (scroll + width + 15) / scale),
    [cues, scroll, scale, width],
  )
  const dense = visible.length > 150
  const parallel = precise && (mode === "both" || mode === "sourceFirst") && cues.some((c) => c.translation)
  const previousScale = useRef(0)
  const manual = useClock((s) => s.manualTimeline)
  const expectedLeft = useRef(0)
  const dragging = useRef(false)
  const cleanup = useRef<() => void>(() => {})
  const zoomAnchor = useRef<{ x: number; ms: number } | null>(null)
  useEffect(
    () => () => {
      cleanup.current()
      player.browse("manualTimeline", false)
    },
    [],
  )

  useLayoutEffect(() => {
    const el = viewport.current
    if (!el || !width) return
    const old = previousScale.current
    const t = player.now()
    const browsing = useClock.getState().manualTimeline
    if (old && old !== scale) {
      const anchor = zoomAnchor.current
      const x = anchor?.x ?? (browsing ? width / 2 : clamp(t * old - el.scrollLeft, 0, width))
      const ms = anchor?.ms ?? (browsing ? (expectedLeft.current + x) / old : t)
      el.scrollLeft = ms * scale - x
      zoomAnchor.current = null
    } else if (!browsing && (t * scale > el.scrollLeft + width || t * scale < el.scrollLeft))
      el.scrollLeft = t * scale - width * 0.35
    previousScale.current = scale
    expectedLeft.current = el.scrollLeft
    scrollTo(el.scrollLeft)
    return useClock.subscribe((s, prev) => {
      if (dragging.current || s.manualTimeline || (s.ms === prev.ms && !prev.manualTimeline)) return
      const px = s.ms * scale
      if (px < el.scrollLeft || px > el.scrollLeft + width - 3) {
        el.scrollLeft = px - width * (s.playing ? 0.12 : 0.35)
        expectedLeft.current = el.scrollLeft
      }
    })
  }, [scale, width])
  useEffect(() => {
    const el = viewport.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        const x = e.clientX - el.getBoundingClientRect().left
        zoomAnchor.current = { x, ms: (x + el.scrollLeft) / scale }
        onZoom(zoom - Math.sign(e.deltaY) * 6)
      } else {
        const previous = el.scrollLeft
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1
        el.scrollLeft += (e.deltaX || e.deltaY) * unit
        // scroll events can arrive after the next animation frame.
        if (el.scrollLeft !== previous) player.browse("manualTimeline", true)
      }
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [zoom, onZoom, scale])

  function begin(e: ReactPointerEvent, cue?: Cue, mode: DragMode = "move") {
    if (e.button !== 0 || dragging.current) return
    e.preventDefault()
    e.stopPropagation()
    if (cue?.locked) {
      selectCue(cue)
      return
    }
    const el = viewport.current!
    const initial = player.now()
    const beforeId = get().selectedId
    const start = e.clientX
    const left = el.getBoundingClientRect().left
    const originalScroll = el.scrollLeft
    const index = cue ? cues.indexOf(cue) : -1
    const min = cues[index - 1]?.endMs ?? 0
    const max = cues[index + 1]?.startMs ?? duration
    let next: Cue | undefined
    let moved = false
    dragging.current = true
    player.pause()
    const seek = (x: number) => player.seek((x - left + el.scrollLeft) / scale)
    if (cue) set({ selectedId: cue.id })
    else seek(start)
    function move(ev: PointerEvent) {
      if (!cue) {
        seek(ev.clientX)
        return
      }
      if (!moved && Math.abs(ev.clientX - start) < 3) return
      moved = true
      if (ev.clientX < left + 6) el.scrollLeft -= 12
      if (ev.clientX > left + width - 6) el.scrollLeft += 12
      expectedLeft.current = el.scrollLeft
      const delta = (ev.clientX - start + el.scrollLeft - originalScroll) / scale
      next = dragTiming(cue, mode, delta, min, max, get().snap && !ev.altKey, Math.min(160, 6 / scale))
      set({ draft: next })
      player.seek(mode === "end" ? next.endMs - 1 : next.startMs, false)
    }
    const teardown = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", cancel)
      window.removeEventListener("keydown", escape, true)
      window.removeEventListener("blur", cancel)
      document.body.style.cursor = ""
      cleanup.current = () => {}
      dragging.current = false
    }
    function finish() {
      teardown()
      if (next && cue && (cue.startMs !== next.startMs || cue.endMs !== next.endMs)) {
        void commit({ before: [cue], after: [next] }).then((ok) => {
          if (!ok) {
            set({ draft: null })
            player.seek(initial)
          }
        })
      } else if (cue) {
        set({ draft: null })
        selectCue(cue)
      }
    }
    function cancel() {
      teardown()
      el.scrollLeft = originalScroll
      expectedLeft.current = el.scrollLeft
      set({ draft: null, selectedId: beforeId })
      player.seek(initial, false)
    }
    function escape(key: KeyboardEvent) {
      if (key.key === "Escape") {
        key.preventDefault()
        key.stopPropagation()
        cancel()
      }
    }
    document.body.style.cursor = cue ? (mode === "move" ? "grabbing" : "ew-resize") : "col-resize"
    cleanup.current = cancel
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", finish)
    window.addEventListener("pointercancel", cancel)
    window.addEventListener("blur", cancel)
    window.addEventListener("keydown", escape, true)
  }

  function clip(c: Cue) {
    const d = draft?.id === c.id ? draft : c
    const w = Math.max((d.endMs - d.startMs) * scale - 1, 2)
    const active = c.id === selected
    const handles = active && !c.locked && w >= 18 && (
      <>
        <b data-edge="start" onPointerDown={(e) => begin(e, c, "start")} />
        <b data-edge="end" onPointerDown={(e) => begin(e, c, "end")} />
      </>
    )
    const [primary, secondary] = linesFor(d, mode)
    return (
      <div
        className={"clip" + (active ? " selected" : "") + (c.locked ? " locked" : "")}
        key={c.id}
        style={{ left: d.startMs * scale, width: w }}
        onPointerDown={(e) => begin(e, c)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          editCue(c)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          selectCue(c)
          editCue(c)
        }}
      >
        <div className="clip-text" title={d.text}>
          {c.locked && <Lock size={11} />}
          <span lang={textLanguage(primary ?? "")}>{primary || "尚未翻译"}</span>
          {handles}
        </div>
        {parallel && (
          <div className="clip-text parallel">
            <span lang={textLanguage(secondary ?? "")}>{secondary}</span>
          </div>
        )}
        <div className="film-piece">
          {!dense && w >= 10 && (
            <FilmStrip info={info} cue={c} width={w} height={height - (parallel ? 134 : 116)} />
          )}
          {handles}
        </div>
      </div>
    )
  }

  return (
    <div className={"timeline" + (parallel ? " split" : "")}>
      <div className="lane-icons">
        <button title="切换精调时间码" onClick={() => set({ precision: !precise })}>
          <ListVideo size={15} />
        </button>
        <button title="切换字幕轨道" onClick={() => set({ precision: !precise })}>
          {parallel ? <Rows2 size={15} /> : <Captions size={16} />}
        </button>
        <span>
          <Film size={15} />
        </span>
        <span>
          <AudioLines size={16} />
        </span>
      </div>
      <div
        className="track-view"
        ref={viewport}
        onScroll={(e) => {
          const left = e.currentTarget.scrollLeft
          if (!dragging.current && left !== expectedLeft.current) player.browse("manualTimeline", true)
          expectedLeft.current = left
          scrollTo(left)
        }}
        onPointerDown={(e) => begin(e)}
      >
        <div className="track-body" style={{ width: pixels }}>
          <div className="paint" style={{ width, left: scroll }}>
            <TimeCanvas kind="ruler" scale={scale} scroll={scroll} />
            {dense && <Overview cues={visible} scale={scale} scroll={scroll} selected={selected} />}
            {(!cues.length || dense) && info.media.videoCodec && (
              <div className="overview-strip">
                {Array.from({ length: Math.ceil(width / 126) }, (_, i) => (
                  <Shot key={i} info={info} at={Math.round((scroll + 126 * i + 63) / scale)} />
                ))}
              </div>
            )}
            <TimeCanvas kind="wave" scale={scale} scroll={scroll} peaks={peaks} />
            <Playhead scale={scale} scroll={scroll} width={width} />
          </div>
          {dense ? visible.filter((c) => c.id === selected).map(clip) : visible.map(clip)}
        </div>
      </div>
      {manual && (
        <Button
          className="follow-playhead"
          icon={Crosshair}
          size={14}
          onClick={() => player.browse("manualTimeline", false)}
        >
          回到播放头
        </Button>
      )}
    </div>
  )
}

export function Timeline() {
  const open = useStudio((s) => s.timeline)
  const expanded = useStudio((s) => s.expanded)
  const [height, setHeight] = useState<number | null>(null)
  const duration = useStudio((s) => s.project!.info.media.durationMs)
  const [zoom, zoomTo] = useState(() => defaultZoom(duration, window.innerWidth - 56))
  const resize = useResize("y", height ?? clamp(window.innerHeight * 0.3, 184, 380), (n) =>
    setHeight(clamp(n, 184, window.innerHeight * 0.6)),
  )
  const change = (n: number) => zoomTo(clamp(n, 0, 100))
  return (
    <section
      className={"tracks" + (!open || expanded ? " hidden-lanes" : "")}
      style={height && open && !expanded ? { height } : undefined}
    >
      {open && !expanded && (
        <div className="resize-time" onPointerDown={resize} onDoubleClick={() => setHeight(null)} />
      )}
      <Transport zoom={zoom} change={change} />
      {open && !expanded && <TrackArea zoom={zoom} onZoom={change} />}
    </section>
  )
}
