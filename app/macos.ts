import { invoke } from "@tauri-apps/api/core"
import { windows } from "./api"
import { batch } from "./batch"
import { toggleSidebar } from "./Bars"
import { isMac } from "./platform"
import { chooseBatch, dialog, fail, get, importNative, openBatch, redo, undo } from "./studio"
import { toggleFind } from "./Transcript"

function menuAction(action: string) {
  // AppKit handles menu shortcuts before DOM keydown. Keep text field undo
  // separate from the project's saved cue history.
  const textField = document.activeElement?.matches("input,textarea,[contenteditable]")
  if ((action === "undo" || action === "redo") && textField) {
    document.execCommand(action)
    return
  }
  const { modal, loading, job, project, saving } = get()
  if (modal || loading || saving) return
  if (action === "shortcuts" || action === "models") return dialog(action)
  if (!job) {
    if (batch().visible && (action === "open" || action === "batch")) return void chooseBatch()
    if (action === "batch") return openBatch()
    if (action === "open") return void importNative()
    if (action === "new" || action === "projects") return dialog(action)
  }
  if (!project || batch().visible) return
  if (action === "export" || action === "search") dialog(action)
  if (action === "find") toggleFind()
  if (action === "sidebar") toggleSidebar()
  if (action === "undo") undo()
  if (action === "redo") redo()
}

async function openFromFinder() {
  for (const paths of await invoke<string[][]>("take_finder_requests")) {
    const { modal } = get()
    if (modal && modal !== "import") {
      fail("请先完成当前操作，再从访达打开文件。")
      return
    }
    await importNative(paths)
  }
}

export function listenToMac() {
  if (!isMac || !windows) return
  const menu = windows.listen<string>("studio-menu", (e) => menuAction(e.payload))
  const finder = windows.listen("finder-open", () => void openFromFinder().catch(fail))
  // Drain cold-launch events only after subscribing to live ones.
  void finder.then(openFromFinder).catch(fail)
  return () => {
    void menu.then((dispose) => dispose())
    void finder.then((dispose) => dispose())
  }
}
