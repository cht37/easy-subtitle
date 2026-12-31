// Build from the versions on disk and the two lockfiles. No model or user data.
import { execFileSync } from "node:child_process"
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const runtime = join(root, "src-tauri", "runtime")
const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim()
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[sc]e|notice|copying|unlicense)/i.test(f.name))
    .map((f) => join(dir, f.name))
    .sort()
const local = (name) => join(root, "tools", "licenses", name + "-LICENSE.txt")
const notice = new Map()
const packages = []
function include(name, source, license, paths) {
  if (!paths.length) throw new Error("Missing license notice for " + name)
  const ids = new Set()
  for (const path of paths) {
    const content = text(path)
    if (!content) throw new Error("Empty license notice for " + name)
    if (!notice.has(content)) notice.set(content, notice.size + 1)
    ids.add(notice.get(content))
  }
  packages.push([name, license, source, "Text " + Array.from(ids).join(", ")].join("  |  "))
}

const lock = JSON.parse(text(join(root, "package-lock.json")))
for (const [dest, entry] of Object.entries(lock.packages)) {
  if (!dest || entry.dev) continue
  const name = dest.split("node_modules/").at(-1)
  include(
    name + "@" + entry.version,
    "https://www.npmjs.com/package/" + name + "/v/" + entry.version,
    entry.license,
    [
      ...files(join(root, dest)),
      ...(name === "opencc-js" ? [join(root, dest, "THIRD_PARTY_LICENSES.md")] : []),
    ],
  )
}

const host = execFileSync("rustc", ["-vV"], { encoding: "utf8", windowsHide: true }).match(
  /^host: (\S+)/m,
)?.[1]
if (!host) throw new Error("Cannot determine Rust host")
const metadata = JSON.parse(
  execFileSync(
    "cargo",
    [
      "metadata",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--format-version",
      "1",
      "--filter-platform",
      host,
      "--locked",
      "--features",
      "custom-protocol,agent-cli",
    ],
    { cwd: root, maxBuffer: 24 * 1024 * 1024, encoding: "utf8", windowsHide: true },
  ),
)
for (const crate of metadata.packages) {
  if (!crate.source) continue
  const paths = files(dirname(crate.manifest_path))
  if (!paths.length) {
    // These crates omit their repository's top-level text from the .crate.
    if (crate.name === "alloc-stdlib") paths.push(local("alloc-stdlib"))
    if (crate.name.startsWith("webview2-com")) paths.push(local("webview2-rs"))
    if (crate.repository === "https://github.com/madsmtm/objc2") paths.push(local("objc2"))
    if (crate.name === "selectors" && crate.license === "MPL-2.0") {
      const mpl = metadata.packages.find((p) => p.name === "cssparser" && p.license === crate.license)
      paths.push(join(dirname(mpl.manifest_path), "LICENSE"))
    }
  }
  include(
    crate.name + " " + crate.version,
    "https://crates.io/crates/" + crate.name + "/" + crate.version,
    crate.license,
    paths,
  )
}

const output = [
  "EZ Subtitle — dependency sources and notices",
  "Includes transitive and build dependencies. See THIRD_PARTY.md for external programs, fonts and models.",
  packages.sort().join("\n"),
  ...Array.from(notice, ([contents, id]) => "===== Text " + id + " =====\n\n" + contents),
]
copyFileSync(join(root, "LICENSE"), join(runtime, "EZ-Subtitle-LICENSE.txt"))
writeFileSync(join(runtime, "THIRD-PARTY-NOTICES.txt"), output.join("\n\n") + "\n")
console.log("Included notices for " + packages.length + " JavaScript and Rust packages")
