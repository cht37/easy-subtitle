import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { Check, CircleAlert, FolderOpen, LoaderCircle, X } from "lucide-react"
import { api, native, windows } from "./api"
import { batch, useBatch } from "./batch"
import { Button, useResize } from "./controls"
import { focusPreview, TitleBar, toggleSidebar, Tools } from "./Bars"
import { Modals } from "./Dialogs"
import { Home } from "./Home"
import { Preview } from "./Preview"
import { Timeline } from "./Timeline"
import { findNext, toggleFind, Transcript } from "./Transcript"
import { player } from "./player"
import { isMac } from "./platform"
import { listenToMac } from "./macos"
import {
  addCue,
  chooseBatch,
  dialog,
  editCue,
  fail,
  get,
  importNative,
  importWeb,
  leaveBatch,
  merge,
  models,
  notify,
  openBatch,
  redo,
  refresh,
  selected,
  set,
  split,
  undo,
  useStudio,
} from "./studio"
import { clamp } from "./domain"
import "../assets/type.css"
import "./style.css"
import "./dialogs.css"
import "./batch.css"
const BatchWorkspace = lazy(async () => ({
  default: (await import("./BatchWorkspace")).BatchWorkspace,
}))
const TranslationPanel = lazy(async () => ({
  default: (await import("./TranslationPanel")).TranslationPanel,
}))

function keyboard(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.altKey) return
  const target = e.target as HTMLElement
  const key = isMac && e.key === "Backspace" ? "delete" : e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey
  const state = get()
  if (
    state.modal ||
    state.loading ||
    target.closest(
      "input:not(.batch-sidecar input),textarea,select,[contenteditable],[role=menu],[role=menuitem]",
    )
  )
    return
  if (key === "enter" && target.closest("button") && target.matches(":focus-visible")) return
  if (batch().visible) {
    if (key === "escape") leaveBatch()
    else if (mod && key === "o") void chooseBatch()
    else if (mod && key === "n") dialog("new")
    else if (key === "?") dialog("shortcuts")
    else return
    e.preventDefault()
    return
  }
  const cue = selected()
  const commands: Record<string, () => unknown> = mod
    ? {
        o: () => {
          if (state.job) return
          if (e.shiftKey) return openBatch()
          return isMac && native ? importNative() : dialog("import")
        },
        n: () => !state.job && dialog("new"),
      }
    : { "?": () => dialog("shortcuts") }
  if (state.project)
    Object.assign(
      commands,
      mod
        ? {
            b: toggleSidebar,
            e: () => dialog("export"),
            k: () => dialog("search"),
            g: () => dialog("search"),
            f: toggleFind,
            z: e.shiftKey ? redo : undo,
            y: redo,
            s: () => notify(state.saving ? "正在保存" : "已保存在本机"),
          }
        : {
            " ": () => player.toggle(cue),
            r: () => cue && player.listen(cue),
            l: () => cue && player.loop(cue),
            arrowleft: () => player.seek(player.now() - 2000),
            arrowright: () => player.seek(player.now() + 2000),
            ",": () => player.seek(player.now() - 100),
            ".": () => player.seek(player.now() + 100),
            arrowup: () => findNext(-1),
            arrowdown: () => findNext(1),
            enter: () => editCue(),
            n: addCue,
            m: merge,
            s: split,
            delete: () => cue && !cue.locked && dialog("delete"),
            t: () => set({ timeline: !state.timeline }),
            f: focusPreview,
            g: () => set({ grid: !state.grid }),
            escape: () =>
              state.expanded ? focusPreview() : state.find ? toggleFind() : set({ alert: "", toast: "" }),
          },
    )
  if (Object.hasOwn(commands, key)) {
    e.preventDefault()
    if (!e.repeat || key.startsWith("arrow") || key === "." || key === ",") commands[key]()
  }
}

function Editor() {
  const sidebar = useStudio((s) => s.sidebar)
  const translationPanel = useStudio((s) => s.translationPanel)
  const expanded = useStudio((s) => s.expanded)
  const sample = useStudio((s) => s.project!.info.media.sample)
  const [width, change] = useState<number | null>(null)
  const resize = useResize("x", width ?? Math.min(window.innerWidth * 0.368, 610), (n) =>
    change(clamp(n, 330, window.innerWidth * 0.56)),
  )
  return (
    <div
      className={"editor " + (sample ?? "") + " " + (expanded ? "expanded" : "")}
      style={width ? ({ "--sidebar-width": width + "px" } as React.CSSProperties) : undefined}
    >
      {!expanded && <Tools />}
      <div className={"workspace " + (sidebar && !expanded ? "with-script" : "")}>
        {sidebar && !expanded && (
          <>
            {translationPanel ? (
              <Suspense fallback={<aside className="transcript" aria-busy="true" />}>
                <TranslationPanel />
              </Suspense>
            ) : (
              <Transcript />
            )}
            <div className="resize-side" onPointerDown={resize} onDoubleClick={() => change(null)} />
          </>
        )}
        <Preview />
      </div>
      <Timeline />
    </div>
  )
}

function Notices() {
  const alert = useStudio((s) => s.alert)
  const modal = useStudio((s) => s.modal)
  const toast = useStudio((s) => s.toast)
  const path = useStudio((s) => s.path)
  const loading = useStudio((s) => s.loading)
  return (
    <>
      {loading && (
        <div className="busy-screen">
          <div>
            <LoaderCircle className="spin" size={18} />
            {loading}
          </div>
        </div>
      )}
      {alert && !modal ? (
        <div className="notice error" role="alert">
          <CircleAlert size={18} />
          <span>{alert}</span>
          <Button icon={X} title="关闭提示" onClick={() => set({ alert: "" })} />
        </div>
      ) : (
        toast &&
        !modal && (
          <div className="notice" role="status">
            <Check size={18} />
            <div>
              {toast}
              {path && <span>{path}</span>}
            </div>
            {path && (
              <Button icon={FolderOpen} onClick={() => void api.reveal().catch(fail)}>
                {isMac ? "在访达中显示" : "打开所在文件夹"}
              </Button>
            )}
            <Button icon={X} title="关闭提示" onClick={() => set({ toast: "", path: "" })} />
          </div>
        )
      )}
    </>
  )
}

function App() {
  const id = useStudio((s) => s.project?.info.id)
  const inBatch = useBatch((s) => s.visible)
  const expanded = useStudio((s) => s.expanded)
  const [drop, highlight] = useState(false)
  const webFiles = useRef<HTMLInputElement>(null)
  useEffect(() => {
    void refresh()
    void models().catch(fail)
    document.addEventListener("keydown", keyboard)
    const stopMacListeners = listenToMac()
    const events = windows?.onDragDropEvent((event) => {
      const data = event.payload
      highlight(data.type === "enter" || data.type === "over")
      if (data.type === "drop") void importNative(data.paths)
    })
    return () => {
      stopMacListeners?.()
      document.removeEventListener("keydown", keyboard)
      void events?.then((unlisten) => unlisten())
    }
  }, [])
  return (
    <div
      className={"application" + (id && !inBatch ? " has-project" : "") + (isMac && native ? " macos" : "")}
      onDragOver={(e) => {
        if (!native) {
          e.preventDefault()
          highlight(true)
        }
      }}
      onDragLeave={(e) => {
        if (!native && !e.relatedTarget) highlight(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        highlight(false)
        if (!native) {
          if (inBatch) fail("批量识别本机文件需要桌面版，网页可使用内置样片。")
          else void importWeb(e.dataTransfer.files[0])
        }
      }}
    >
      {(!expanded || !id || inBatch) && <TitleBar />}
      {inBatch ? (
        <Suspense fallback={<div className="batch-main" />}>
          <BatchWorkspace />
        </Suspense>
      ) : id ? (
        <Editor key={id} />
      ) : (
        <Home />
      )}
      <Modals />
      <Notices />
      {!native && (
        <input
          type="file"
          id="web-files"
          hidden
          ref={webFiles}
          accept=".srt,.vtt,.txt"
          onChange={(e) => {
            void importWeb(e.target.files?.[0])
            e.target.value = ""
          }}
        />
      )}
      {drop && (
        <div className="drop-shade">
          <FolderOpen size={44} />
          <strong>
            {inBatch
              ? native
                ? "松开以加入识别队列"
                : "批量识别请使用桌面版"
              : "松开以导入" + (native ? "素材" : "文稿")}
          </strong>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById("root")!).render(<App />)
