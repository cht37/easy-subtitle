import type { ConverterFunction } from "opencc-js"
import type { Change, Cue } from "./domain"
import type { Target } from "./translation"

export const scripts = { cn: "简体中文", tw: "繁体中文（台湾）", hk: "繁体中文（香港）" }
export type Script = keyof typeof scripts
export type Source = "text" | "translation"

const converters = new Map<Script, ConverterFunction>()

async function converter(to: Script) {
  const known = converters.get(to)
  if (known) return known
  // Load the local dictionaries only when the user asks for a preview.
  const convert =
    to === "cn"
      ? (await import("opencc-js/t2cn")).Converter({ from: "t", to })
      : (await import("opencc-js/cn2t")).Converter({ from: "cn", to })
  converters.set(to, convert)
  return convert
}

// Apply local script dictionaries only to newly generated Chinese output.
// Japanese kanji, user-edited text and imported translations stay verbatim.
export async function localizeResults(results: Record<string, string>, target: Target) {
  if (target === "ja" || !Object.keys(results).length) return results
  const simplify = await converter("cn")
  const local = target === "zh" ? null : await converter(target)
  return Object.fromEntries(
    Object.entries(results).map(([id, text]) => {
      const cn = simplify(text)
      return [id, local ? local(cn) : cn]
    }),
  )
}

export async function scriptChange(cues: Cue[], source: Source, to: Script): Promise<Change> {
  const convert = await converter(to)
  const change: Change = { before: [], after: [] }
  for (const cue of cues) {
    if (cue.locked || !cue[source]) continue
    const text = convert(cue[source])
    if (text === cue[source]) continue
    change.before.push(cue)
    change.after.push({ ...cue, [source]: text })
  }
  return change
}
