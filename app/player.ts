import { create } from "zustand"
import { atTime, clamp, type Cue } from "./domain"

type Clock = {
  ms: number
  activeId: string | null
  playing: boolean
  speed: number
  muted: boolean
  loop: boolean
  manualTimeline: boolean
  manualTranscript: boolean
  error: string
}
const following = { manualTimeline: false, manualTranscript: false }
export const useClock = create<Clock>(() => ({
  ms: 0,
  activeId: null,
  playing: false,
  speed: 1,
  muted: false,
  loop: false,
  ...following,
  error: "",
}))

// Only the transport readout, playhead and active subtitle subscribe to this
// clock. Recognition events never seek the video.
let media: HTMLVideoElement | null = null
let audio: HTMLAudioElement | null = null
let duration = 0
let cues: Cue[] = []
let replay: Cue | null = null
let frame = 0
let lastTick = 0
let playToken = 0
let alternate = false
let select: (id: string) => void = () => {}

const current = useClock.getState
const set = useClock.setState

// A user seek resumes following. Clock ticks, pausing and automatic loop
// seeks leave independently browsed views alone.
function followPlayhead() {
  if (current().manualTimeline || current().manualTranscript) set(following)
}

function update(ms: number, follow = true) {
  ms = clamp(Math.round(ms), 0, duration)
  const prev = current()
  const activeId = atTime(cues, ms)?.id ?? null
  if (ms !== prev.ms || activeId !== prev.activeId) set({ ms, activeId })
  if (follow && activeId && activeId !== prev.activeId) select(activeId)
}
function sync() {
  const { speed, muted } = current()
  if (media) {
    media.playbackRate = speed
    media.muted = muted || alternate
  }
  if (audio) {
    audio.playbackRate = speed
    audio.muted = muted
  }
}
function seek(ms: number, follow = true) {
  update(ms, follow)
  for (const item of [media, audio]) {
    if (item?.readyState && Number.isFinite(item.duration))
      item.currentTime = Math.min(current().ms / 1000, item.duration)
  }
  lastTick = performance.now()
}
function pause() {
  playToken++
  window.cancelAnimationFrame(frame)
  media?.pause()
  audio?.pause()
  if (current().playing) set({ playing: false })
}
function tick(now: number) {
  if (!current().playing) return
  const video = media?.getAttribute("src") && !media.error ? media : null
  const ms = video ? video.currentTime * 1000 : current().ms + (now - lastTick) * current().speed
  lastTick = now
  if (audio?.readyState && Math.abs(audio.currentTime * 1000 - ms) > 140 && !audio.seeking)
    audio.currentTime = ms / 1000
  if (replay && ms >= replay.endMs - 7) {
    if (current().loop) seek(replay.startMs)
    else {
      const end = replay.endMs
      pause()
      replay = null
      seek(end - 1)
      return
    }
  } else if (ms >= duration || video?.ended) {
    pause()
    update(duration)
    return
  } else update(ms)
  frame = window.requestAnimationFrame(tick)
}
async function play() {
  if (!duration || current().playing) return
  if (current().ms >= duration - 1) seek(0)
  const token = ++playToken
  sync()
  set({ playing: true })
  try {
    const players = []
    if (media?.getAttribute("src") && !media.error) players.push(media.play())
    if (audio?.getAttribute("src")) players.push(audio.play())
    await Promise.all(players)
    if (token !== playToken) return
    lastTick = performance.now()
    frame = window.requestAnimationFrame(tick)
  } catch {
    if (token === playToken) {
      pause()
      set({ error: "无法播放此编码，可继续校对和导出字幕。" })
    }
  }
}

export const player = {
  reset(end: number, items: Cue[], ms: number, onSelect: (id: string) => void) {
    pause()
    replay = null
    select = onSelect
    duration = end
    cues = items
    set({ error: "", loop: false, ...following })
    update(ms, false)
  },
  setCues(items: Cue[]) {
    cues = items
    update(current().ms, false)
    if (replay) replay = cues.find((c) => c.id === replay!.id) ?? null
  },
  attach(video: HTMLVideoElement | null, other: HTMLAudioElement | null, useAlternate: boolean) {
    media = video
    audio = other
    alternate = useAlternate
    sync()
  },
  ready(item: HTMLMediaElement) {
    if (Number.isFinite(item.duration)) item.currentTime = Math.min(current().ms / 1000, item.duration)
    sync()
    if (item === audio && current().playing)
      void item.play().catch(() => set({ error: "无法播放所选音轨，请重新选择。" }))
  },
  unavailable(message: string) {
    pause()
    set({ error: message })
  },
  browse(view: "manualTimeline" | "manualTranscript", manual: boolean) {
    if (current()[view] !== manual) set({ [view]: manual })
  },
  seek(ms: number, follow = true) {
    replay = null
    seek(ms, follow)
    followPlayhead()
  },
  toggle(cue?: Cue) {
    if (current().playing) return pause()
    replay = current().loop && cue ? cue : null
    if (replay && (current().ms < replay.startMs || current().ms >= replay.endMs - 10)) seek(replay.startMs)
    void play()
  },
  pause,
  listen(cue: Cue) {
    pause()
    replay = cue
    seek(cue.startMs)
    followPlayhead()
    void play()
  },
  loop(cue?: Cue) {
    const loop = !current().loop
    replay = loop && cue ? cue : null
    set({ loop })
    if (replay && (current().ms < replay.startMs || current().ms >= replay.endMs)) seek(replay.startMs)
  },
  mute() {
    set({ muted: !current().muted })
    sync()
  },
  speed(speed: number) {
    set({ speed })
    sync()
  },
  now: () => current().ms,
}
