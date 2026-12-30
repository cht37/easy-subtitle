import { realpathSync } from "node:fs"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"

// Vite's /@fs middleware on Windows strips the drive from imported media.
// Make its server root use the same drive when started through a junction.
if (process.platform === "win32") {
  const physical = realpathSync.native(process.cwd())
  if (physical.slice(0, 2) !== process.cwd().slice(0, 2)) process.chdir(physical)
}

export default defineConfig({
  root: "app",
  plugins: [react(), tailwind()],
  clearScreen: false,
  // Discover both lazy dictionaries before the first edit. A late Vite
  // dependency crawl would otherwise reload the editor during preview.
  optimizeDeps: { include: ["opencc-js/t2cn", "opencc-js/cn2t"] },
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    fs: { allow: ["app", "assets", "node_modules"] },
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    target: ["chrome110", "safari17"],
  },
})
