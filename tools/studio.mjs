// npm entry points shared by Tauri's build hooks and local releases.
import { spawnSync } from "node:child_process"

const task = { runtime: "prepare-runtime", release: "package-studio" }[process.argv[2]]
if (!task) throw new Error("Expected runtime or release")
const args = process.argv.slice(3)
const commands = {
  win32: ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", `tools/${task}.ps1`],
  darwin: ["/bin/bash", `tools/macos/${task}.sh`],
}
if (!commands[process.platform]) throw new Error("Desktop builds require Windows or macOS.")
const [command, ...options] = commands[process.platform]
const env = { ...process.env }
if (process.platform === "win32") {
  // npm can inherit PowerShell 7's modules. Let Windows PowerShell 5.1 find
  // its own built-in cmdlets (including Get-FileHash) in both build hooks.
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "psmodulepath") delete env[key]
  }
}
const result = spawnSync(command, [...options, ...args], { stdio: "inherit", env })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
