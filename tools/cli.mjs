// Keep the native process's stdin, JSON stdout, progress stream and exit code.
import { spawnSync } from "node:child_process"
import { join } from "node:path"

const args = process.argv.slice(2)
const project = join(import.meta.dirname, "..", "src-tauri")
const run = (program, options) => spawnSync(program, options, { stdio: "inherit" })

function launch() {
  if (process.env.EZ_CLI) return run(process.env.EZ_CLI, args)
  const source = run("cargo", [
    "run",
    "--quiet",
    "--locked",
    "--manifest-path",
    join(project, "Cargo.toml"),
    "--no-default-features",
    "--features",
    "agent-cli",
    "--bin",
    "ez-subtitle-cli",
    "--",
    ...args,
  ])
  // A shell without the Rust toolchain can still use a local release build.
  // Never retry a failed command or hide a compiler error behind an older build.
  if (source.error?.code !== "ENOENT") return source
  const target = process.env.CARGO_TARGET_DIR || join(project, "target")
  const bin = process.platform === "win32" ? "ez-subtitle-cli.exe" : "ez-subtitle-cli"
  return run(join(target, "release", bin), args)
}

const result = launch()
if (result.error) {
  console.log(
    JSON.stringify({
      schemaVersion: 1,
      command: null,
      ok: false,
      error: {
        code: "cli_unavailable",
        message: "无法启动 CLI，请检查 Rust 工具链或设置 EZ_CLI 指向可执行文件。",
        details: result.error.message,
      },
    }),
  )
}
process.exitCode = result.status ?? (result.signal === "SIGINT" ? 130 : 1)
