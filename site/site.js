// The desktop prototype and this player share the timed script, shots and
// audio peaks in src/color.js. A local file URL needs no fetch or web server.
function preview() {
  const player = document.querySelector(".player")
  const video = player.querySelector("video")
  const play = player.querySelector(".play")
  const sound = player.querySelector(".sound")
  const controls = player.querySelector(".controls")
  const timeline = player.querySelector(".timeline")
  const range = timeline.querySelector("input")
  const clock = player.querySelector("#position")
  const languages = player.querySelectorAll("[data-language]")
  const [zh, en] = player.querySelectorAll(".captions span")
  const failure = player.querySelector(".failure")
  const primary = document.querySelector(".ts-button")
  const editorUrl = primary.getAttribute("href")
  // The desktop prototype requires at least 960 × 580. Keep narrower
  // screens in this player instead of opening a clipped workspace.
  const compact = matchMedia("(max-width: 959px), (max-height: 579px)")
  const duration = Number(range.max)
  let time = range.valueAsNumber
  let mode = "both"

  // Browsers may navigate to the SRT instead of downloading it from file://.
  // Use the same cues as the player so offline downloads work without fetch.
  if (location.protocol === "file:") {
    const stamp = seconds => "00:00:" + seconds.toFixed(3).padStart(6, "0").replace(".", ",")
    const srt = colorOriginal.map(([start, end, en, zh], i) =>
      [i + 1, stamp(start) + " --> " + stamp(end), zh, en].join("\r\n")
    ).join("\r\n\r\n") + "\r\n"
    document.querySelector("#demo a[download]").href =
      "data:application/x-subrip;charset=utf-8," + encodeURIComponent(srt)
  }

  const frames = colorCuts.map(([start, index], i) => {
    const shot = document.createElement("i")
    const end = colorCuts[i + 1]?.[0] ?? duration
    shot.style.flex = end - start
    shot.style.backgroundPosition = (index * 25) + "% center"
    timeline.querySelector(".frames").append(shot)
    return shot
  })

  const wave = timeline.querySelector("canvas")
  function drawWave() {
    const width = wave.clientWidth
    const height = wave.clientHeight
    if (!width || !height) return
    const scale = Math.min(3, window.devicePixelRatio || 1)
    wave.width = Math.round(width * scale)
    wave.height = Math.round(height * scale)
    const ctx = wave.getContext("2d")
    ctx.scale(scale, scale)
    ctx.fillStyle = "#b8b2b5"
    const stride = 2.35
    const samples = colorPeaks.length / width
    for (let x = 0; x < width; x += stride) {
      const peaks = colorPeaks.slice(Math.floor(x * samples), Math.ceil((x + stride) * samples))
      const h = Math.max(1.4, Math.max(...peaks) / 255 * height)
      ctx.fillRect(x, (height - h) / 2, 1.45, h)
    }
  }

  function updateCaption() {
    const cue = colorOriginal.find(([start, end]) => time >= start && time < end)
    zh.textContent = cue && mode !== "en" ? cue[3] : ""
    en.textContent = cue && mode !== "zh" ? cue[2] : ""
  }

  function paint(seconds) {
    time = seconds
    const stamp = seconds.toFixed(2).padStart(5, "0")
    clock.textContent = "00:" + stamp
    range.value = stamp
    range.setAttribute("aria-valuetext", stamp + " 秒，共 38 秒")
    timeline.style.setProperty("--playhead", (time / duration * 100) + "%")
    const shot = colorCuts.findLastIndex(([start]) => time >= start)
    frames.forEach((frame, i) => frame.classList.toggle("current", i === shot))
    updateCaption()
  }

  function label(button, text) {
    button.setAttribute("aria-label", text)
    button.title = text
  }
  function primaryAction() {
    primary.href = compact.matches ? "#demo" : editorUrl
    primary.querySelector("span").textContent = compact.matches
      ? (video.paused ? "播放样片" : "暂停样片")
      : "试用编辑器"
    primary.classList.toggle("playing", compact.matches && !video.paused)
  }
  function playbackChanged() {
    player.classList.toggle("playing", !video.paused)
    label(play, video.paused ? "播放样片" : "暂停样片")
    primaryAction()
  }
  async function toggle() {
    if (!video.paused) return video.pause()
    if (video.ended || time >= duration) video.currentTime = 0
    try {
      await video.play()
    } catch (error) {
      if (error.name !== "AbortError") failure.hidden = false
    }
  }
  play.addEventListener("click", toggle)
  compact.addEventListener("change", primaryAction)
  primary.addEventListener("click", (event) => {
    if (!compact.matches) return
    event.preventDefault()
    if (video.paused) player.scrollIntoView({ block: "nearest" })
    toggle()
  })
  video.addEventListener("click", toggle)
  video.addEventListener("play", playbackChanged)
  video.addEventListener("pause", playbackChanged)
  video.addEventListener("playing", () => { failure.hidden = true })
  video.addEventListener("error", () => { failure.hidden = false })
  video.addEventListener("timeupdate", () => paint(video.currentTime))
  video.addEventListener("seeked", () => paint(video.currentTime))
  range.addEventListener("input", () => {
    video.currentTime = range.valueAsNumber
    paint(range.valueAsNumber)
  })
  sound.addEventListener("click", () => {
    video.muted = !video.muted
    player.classList.toggle("muted", video.muted)
    label(sound, video.muted ? "恢复声音" : "静音")
  })
  for (const button of languages) {
    button.addEventListener("click", () => {
      mode = button.dataset.language
      for (const item of languages) item.setAttribute("aria-pressed", String(item === button))
      updateCaption()
    })
  }

  video.controls = false
  video.parentElement.classList.add("live")
  controls.hidden = timeline.hidden = false
  video.currentTime = time
  video.preload = "metadata"
  primaryAction()
  paint(time)
  new ResizeObserver(drawWave).observe(wave)
}

const views = Array.from(document.querySelectorAll(".views details"))
const screens = document.querySelectorAll(".screens a")
views.forEach((view, index) => {
  view.addEventListener("toggle", () => {
    if (!view.open) return
    screens.forEach((screen, i) => { screen.hidden = i !== index })
  })
})

const copy = document.querySelector(".copy")
const code = document.querySelector(".commands code")
if (navigator.platform.startsWith("Win")) code.textContent = code.textContent.replace(/^npm /gm, "npm.cmd ")
const copyStatus = document.querySelector(".copy-status")
let reset
copy.hidden = false
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(code.textContent)
    copy.textContent = "已复制"
    copyStatus.textContent = "命令已复制"
    copyStatus.classList.add("sr-only")
  } catch {
    const selection = window.getSelection()
    selection.selectAllChildren(code)
    copyStatus.classList.remove("sr-only")
    copyStatus.textContent = "已选中命令，按 Ctrl+C 或 ⌘C 复制。"
  }
  clearTimeout(reset)
  reset = setTimeout(() => {
    copy.textContent = "复制"
    copyStatus.textContent = ""
  }, 3500)
})

preview()
