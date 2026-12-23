import { readFile, readdir, writeFile, copyFile } from "node:fs/promises"
import { join } from "node:path"
import { compile, usingTemp } from "../src/compiler.mjs"
import { fileURLToPath } from "node:url"
import { strict as assert } from "node:assert"

process.chdir(fileURLToPath(new URL("..", import.meta.url)))

async function fixture(path, output) {
  const { wasm } = await compile(path)
  if (process.argv.includes("--check")) {
    assert.ok(wasm.equals(await readFile(output)), `${output} differs. Run npm run fixtures to regenerate it.`)
  } else await writeFile(output, wasm)
  console.log(`${output} · ${wasm.length} bytes`)
}

await fixture("test/fixtures/boundary", "test/fixtures/boundary.wasm")
await fixture("examples/starter", "test/fixtures/starter.wasm")
await fixture("examples/arena", "examples/arena.wasm")
await usingTemp(async dir => {
  for (const file of await readdir("examples/arena")) {
    if (file.endsWith(".blood") && file !== ".blood") await copyFile(join("examples/arena", file), join(dir, file))
  }
  const path = join(dir, "lib.blood")
  const source = await readFile(path, "utf8")
  const faster = source.replace("else { 6.3 }", "else { 12.6 }")
  assert.notEqual(faster, source)
  await writeFile(path, faster)
  await fixture(dir, "examples/arena-fast.wasm")
})
