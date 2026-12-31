import { describe, expect, it } from "vitest"
import { shortcut } from "./platform"

describe("platform shortcut hints", () => {
  it("keeps Windows labels intact", () => {
    for (const label of ["Ctrl Z / Y", "Ctrl+E", "Alt 暂停吸附", "Enter / N", "Delete"]) {
      expect(shortcut(label, false)).toBe(label)
    }
  })

  it("matches the native Mac undo and redo menu", () => {
    expect(shortcut("Ctrl Z / Y", true)).toBe("⌘Z / ⇧⌘Z")
    expect(shortcut("重做  Ctrl+Y", true)).toBe("重做  ⇧⌘Z")
  })

  it("shows the batch shortcut with the correct platform modifiers", () => {
    expect(shortcut("Ctrl Shift O", false)).toBe("Ctrl Shift O")
    expect(shortcut("Ctrl Shift O", true)).toBe("⇧⌘O")
    expect(shortcut("Ctrl+Shift+O", true)).toBe("⇧⌘O")
  })

  it("formats paired keys, pointer modifiers and text shortcuts", () => {
    expect(shortcut("Ctrl N / O", true)).toBe("⌘N / ⌘O")
    expect(shortcut("Ctrl + 滚轮", true)).toBe("⌘ + 滚轮")
    expect(shortcut("Alt 暂停吸附", true)).toBe("⌥ Option 暂停吸附")
    expect(shortcut("删除本句  Delete", true)).toBe("删除本句  ⌫")
    expect(shortcut("Enter / N", true)).toBe("Return / N")
  })
})
