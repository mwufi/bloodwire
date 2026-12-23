import assert from "node:assert/strict"
import { test } from "node:test"
import { Worker as Thread } from "node:worker_threads"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "vite"
import { usingTemp } from "../src/compiler.mjs"
import { render, emit } from "../src/output.mjs"
import { inspectWasm } from "../src/wasm.mjs"
import { readABI } from "../runtime/index.mjs"
import { fixture, moduleFor, untag } from "./helpers.mjs"

class WebPort {
  constructor(url, { type } = {}) {
    assert.ok(type === "module" || type === "classic" || type === undefined)
    assert.equal(url.protocol, "file:")
    this.thread = new Thread(new URL("./web-port.mjs", import.meta.url), { workerData: url.href })
  }
  addEventListener(event, callback) {
    this.thread.on(event, data => callback(event === "message" ? { data } : data))
  }
  postMessage(message, transfer) {
    this.thread.postMessage(message, transfer)
  }
  terminate() {
    return this.thread.terminate()
  }
}

for (const format of ["es", "iife"]) {
  test(`Vite production resolves packaged Wasm and the ${format} Web Worker under a relative base`, () => usingTemp(async root => {
    const abi = readABI(moduleFor("starter")), wasm = fixture("starter")
    const files = await render({ wasm, abi, compiler: abi.compiler, header: "", binary: inspectWasm(untag(wasm)) })
    await emit(join(root, "pkg"), files)
    const entry = join(root, "entry.mjs")
    await writeFile(entry, 'export { load, worker } from "./pkg/index.mjs"')
    await build({
      root, configFile: false, base: "./", logLevel: "silent", worker: { format },
      build: { target: "es2022", assetsInlineLimit: 0, rolldownOptions: {
        input: entry, preserveEntrySignatures: "strict", output: { entryFileNames: "app.mjs" },
      } },
    })
    const app = await import(pathToFileURL(join(root, "dist/app.mjs")))
    const api = await app.load()
    assert.equal(api.sum_bytes(Uint8Array.of(255, 1)), 256n)
    const p = api.struct.Player({ speed: 3, health: 5 })
    api.move_players(p, 1)
    assert.equal(p.x, 3)
    api.dispose()
    const original = globalThis.Worker
    globalThis.Worker = WebPort
    let background
    try {
      background = await app.worker()
      const state = Float32Array.of(1, 3)
      await background.step(state, 2)
      assert.equal(state[0], 7)
      const remote = await background.struct.Player({ health: 20, speed: 7 })
      await background.move_players(remote, 1)
      assert.equal((await remote.read()).x, 7)
      await remote.dispose()
    } finally {
      if (original === undefined) delete globalThis.Worker
      else globalThis.Worker = original
      await background?.terminate()
    }
  }))
}
