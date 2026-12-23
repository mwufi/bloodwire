// Install the exact archives a user would get, outside this repository. Neither
// install may fetch a dependency or rely on lifecycle hooks.
import assert from "node:assert/strict"
import { mkdir, writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { run, usingTemp } from "../src/compiler.mjs"

const root = fileURLToPath(new URL("..", import.meta.url))
const install = async (cwd, archive) => {
  await mkdir(cwd)
  await writeFile(join(cwd, "package.json"), '{"private":true,"type":"module"}\n')
  await run("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", archive], cwd)
}

await usingTemp(async dir => {
  const [cli] = JSON.parse(await run("npm", ["pack", "--ignore-scripts", "--pack-destination", dir, "--json"], root))
  assert.ok(cli.files.some(f => f.path === "LICENSE"))
  assert.ok(cli.files.every(f => !f.path.includes("node_modules/") && !f.path.startsWith("test/")))
  const dev = join(dir, "developer")
  await install(dev, join(dir, cli.filename))
  const exe = join(dev, "node_modules/.bin/bloodwire")
  console.log("Installed " + cli.filename)
  await run(exe, ["init", "sim"], dev)
  await run(exe, ["pack", "sim", "--name", "@test/motion", "--version", "0.1.0",
    "--license", "Apache-2.0", "--license-file", join(root, "LICENSE")], dev)
  const app = join(dir, "consumer")
  await install(app, join(dev, "test-motion-0.1.0.tgz"))
  const pkg = join(app, "node_modules/@test/motion")
  const spec = JSON.parse(await readFile(join(pkg, "package.json")))
  assert.equal(spec.license, "Apache-2.0")
  assert.equal(spec.dependencies, undefined)
  for (const name of ["LICENSE", "NOTICE", "licenses/blood/LICENSE", "README.md", "module.wasm", "index.d.mts"]) {
    assert.ok((await readFile(join(pkg, name))).length > 0)
  }
  const body = `import { load, worker } from "@test/motion"
import assert from "node:assert/strict"
const app = await load()
const buffer = app.buffer.f32(2)
buffer.view.set([3, 10])
app.step(buffer, 0.5)
assert.equal(buffer.view[0], 8)
app.dispose()
const thread = await worker()
try {
  const n = await thread.sum_bytes(Uint8Array.of(1, 255))
  assert.equal(n, 256n)
} finally { await thread.terminate() }`
  await writeFile(join(app, "consumer.mjs"), body)
  await writeFile(join(app, "consumer.mts"), body)
  await run(process.execPath, ["consumer.mjs"], app)
  await run(join(root, "node_modules/.bin/tsc"), [
    "--noEmit", "--strict", "--module", "nodenext", "--target", "es2022",
    "--typeRoots", join(root, "node_modules/@types"), "--types", "node", "consumer.mts",
  ], app)
  console.log("Installed @test/motion offline. Strict TypeScript, local calls and a worker all passed.")
})
