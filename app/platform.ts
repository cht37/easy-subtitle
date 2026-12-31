// WKWebView reports MacIntel on Apple Silicon too. Architecture is irrelevant
// to key labels, and browser previews should show the host's shortcuts.
export const isMac = typeof navigator !== "undefined" && navigator.platform?.startsWith("Mac") === true

// WKWebView can silently change casing and punctuation as text is entered.
// Preserve the exact text of captions, replacements and filenames.
export const literalInput = isMac ? { autoCapitalize: "off", autoCorrect: "off", spellCheck: false } : {}

export function shortcut(label: string, mac = isMac) {
  if (!mac) return label
  return label
    .replace("Ctrl + 滚轮", "⌘ + 滚轮")
    .replace(/Ctrl[+ ]Shift[+ ]([A-Z])/g, "⇧⌘$1")
    .replace(/Ctrl[+ ]([A-Z])(?: \/ ([A-Z]))?/g, (_, first, second) => {
      const key = (letter: string) => (letter === "Y" ? "⇧⌘Z" : "⌘" + letter)
      return second ? key(first) + " / " + key(second) : key(first)
    })
    .replace("Alt ", "⌥ Option ")
    .replace("Delete", "⌫")
    .replace("Enter", "Return")
}
