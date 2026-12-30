import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"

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
    target: "chrome110",
  },
})
