import { defineConfig } from "vite"
import bloodwire from "bloodwire/vite"
import { fileURLToPath } from "node:url"

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [bloodwire({ profile: true, inline: true })],
  build: { target: "es2022", cssMinify: false, cssCodeSplit: false },
})
