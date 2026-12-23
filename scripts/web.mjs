import { build } from "vite"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { join } from "node:path"

const root = fileURLToPath(new URL("..", import.meta.url))
const [result] = [].concat(await build({
  configFile: join(root, "examples/web/vite.config.mjs"),
  build: { write: false, modulePreload: false },
}))
const chunks = result.output.filter(o => o.type === "chunk")
const style = result.output.find(o => o.fileName.endsWith(".css"))
const index = result.output.find(o => o.fileName.endsWith(".html"))
if (chunks.length !== 1 || !index || !style) throw new Error("Expected a self-contained demo")
const credits = await Promise.all([
  "NOTICE", "LICENSE", "licenses/blood/LICENSE", "licenses/blood/THIRD-PARTY-NOTICES.md",
  "licenses/blood/UNICODE-LICENSE.txt", "node_modules/three/LICENSE",
].map(file => readFile(join(root, file), "utf8")))
const script = chunks[0].code.replace(/<\/script/gi, "<\\/script")
const html = String(index.source)
  .replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/, "")
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/, () => "<style>" + style.source + "</style>")
  .replace("</body>", () => `<script type="text/plain" id="credits">${credits.join("\n")}</script>
<script type="module">${script}</script>\n</body>`)
if (/<script[^>]+src=|<link[^>]+stylesheet/.test(html)) throw new Error("Demo still needs external assets")
await mkdir(join(root, "dist"), { recursive: true })
await writeFile(join(root, "dist/Bloodwire.html"), html)
console.log("Open dist/Bloodwire.html to explore the three attractors offline.")
