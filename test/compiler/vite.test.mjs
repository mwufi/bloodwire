import { test } from "node:test"
import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { setTimeout as delay } from "node:timers/promises"
import { WebSocket } from "ws"
import { build, createServer, createRunnableDevEnvironment } from "vite"
import bloodwire from "../../src/vite.mjs"
import { usingTemp } from "../../src/compiler.mjs"

const project = fileURLToPath(new URL("../../", import.meta.url))
const rootOptions = { configFile: false, logLevel: "silent", optimizeDeps: { noDiscovery: true, include: [] } }

async function example(root) {
  const pkg = join(root, "motion")
  await mkdir(pkg)
  const source = await readFile(join(project, "examples/starter/lib.blood"), "utf8")
  const manifest = await readFile(join(project, "examples/starter/package.blood"), "utf8")
  await writeFile(join(pkg, "package.blood"), manifest)
  await writeFile(join(pkg, "lib.blood"), source.replace("* dt", "* dt * speed()"))
  const motion = join(pkg, "speed.blood")
  await writeFile(motion, 'namespace motion\npriv fn speed() -> f32 { 1.0 }\n')
  const entry = join(root, "entry.mjs")
  await writeFile(entry, `import sim, { step } from "./motion/lib.blood"
export const b = sim.buffer.f32(2)
b.view.set([5, 30])
export const tick = () => { step(b, 0.5); return b.view[0] }
export { sim }`)
  return { entry, motion, pkg }
}

async function until(ok) {
  const limit = Date.now() + 50000
  while (!ok()) {
    if (Date.now() > limit) throw new Error("Timed out waiting for Vite hot update")
    await delay(50)
  }
}

test("Vite emits a portable asset, TS declarations and named and default imports", () => usingTemp(async root => {
  const { entry, pkg } = await example(root)
  await build({ ...rootOptions, root, plugins: [bloodwire()], base: "/nested/app/",
    build: { lib: { entry, formats: ["es"], fileName: () => "chunks/app.mjs" } } })
  const path = join(root, "dist")
  assert.ok((await readdir(path)).some(name => name.endsWith(".wasm")))
  const app = await import(pathToFileURL(join(path, "chunks/app.mjs")))
  assert.equal(app.tick(), 20)
  assert.equal(app.sim.stats().allocations, 1)
  app.sim.dispose()
  const types = await readFile(join(pkg, "lib.d.blood.ts"), "utf8")
  assert.match(types, /export default api/)
  assert.match(types, /export \{ \$step as step \}/)
}))

test("Vite's dev server sends real HMR events and preserves state on sibling edits", () => usingTemp(async root => {
  const { motion } = await example(root)
  const server = await createServer({
    ...rootOptions, root, plugins: [bloodwire()],
    environments: { ssr: { dev: { createEnvironment: (name, config) => createRunnableDevEnvironment(name, config) } } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [root, project] } },
  })
  let socket
  try {
    await server.listen()
    const { port } = server.httpServer.address()
    socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${server.config.webSocketToken}`, "vite-hmr")
    const events = []
    socket.on("message", msg => events.push(JSON.parse(msg)))
    await once(socket, "open")
    const client = await server.transformRequest("/motion/lib.blood")
    assert.match(client.code, /import.meta.hot.accept\(\)/)
    const app = await server.environments.ssr.runner.import("/entry.mjs")
    const saved = app.b.view
    assert.equal(app.tick(), 20)
    await writeFile(motion, 'namespace motion\npriv fn speed() -> f32 { 2.0 }\n')
    await until(() => app.sim.stats().swaps === 1)
    await until(() => events.some(e => e.type === "update" && e.updates.some(u => u.path === "/motion/lib.blood")))
    assert.equal(events.some(e => e.type === "full-reload"), false)
    assert.notEqual(app.b.view.buffer, saved.buffer)
    assert.equal(app.b.view[0], 20)
    assert.equal(app.tick(), 50)
    assert.equal(app.sim.stats().migratedBytes, 8)
    app.sim.dispose()
  } finally {
    socket?.terminate()
    await server.close()
  }
}))

test("Vite never compiles a package outside its configured roots by default", () => usingTemp(async root => {
  const { pkg } = await example(root)
  const plugin = bloodwire()
  await plugin.configResolved({ root: project })
  await assert.rejects(plugin.load(join(pkg, "lib.blood")), /outside the Vite root/)
}))
