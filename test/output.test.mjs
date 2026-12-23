import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { usingTemp } from "../src/compiler.mjs"
import { emit, render } from "../src/output.mjs"
import { inspectWasm } from "../src/wasm.mjs"
import { fixture, untag, moduleFor } from "./helpers.mjs"
import { readABI } from "../runtime/index.mjs"

const wasm = fixture("starter")
const abi = readABI(moduleFor("starter"))
const build = { abi, wasm, header: "", compiler: abi.compiler, binary: inspectWasm(untag(wasm)) }

test("standalone package works without project imports and rejects an unrelated ABI", () => usingTemp(async dir => {
  const path = join(dir, "out with spaces")
  const files = await render(build)
  assert.equal(await emit(path, files), true)
  assert.equal(await emit(path, files), false)
  assert.equal(await emit(path, files, true), false)
  const pkg = await import(pathToFileURL(join(path, "index.mjs")))
  const sim = await pkg.load()
  const state = sim.buffer.f32(2)
  state.view[1] = 4
  sim.step(state, 0.5)
  assert.equal(state.view[0], 2)
  assert.throws(() => pkg.create(moduleFor("boundary")), /Incompatible/)
  const w = await pkg.worker()
  try { assert.equal(await w.sum_bytes(Uint8Array.of(1, 255)), 256n) }
  finally { await w.terminate() }
  sim.dispose()
  const raw = await render({ ...build, abi: null })
  assert.equal(await emit(path, raw), true)
  assert.deepEqual((await readdir(path)).sort(), ["bloodwire.json", "raw.d.mts"])
}))

test("check mode reports drift without overwriting a local change", () => usingTemp(async dir => {
  const path = join(dir, "out")
  const files = await render(build)
  await assert.rejects(emit(path, files, true), /stale/)
  assert.deepEqual(await readdir(dir), [])
  await emit(path, files)
  await writeFile(join(path, "index.mjs"), "custom entry")
  await assert.rejects(emit(path, files, true), /index.mjs/)
  await assert.rejects(emit(path, files), /edited/)
  assert.equal(await readFile(join(path, "index.mjs"), "utf8"), "custom entry")
}))

test("unowned directories, symlinks and stray files are left alone", () => usingTemp(async dir => {
  const path = join(dir, "out")
  const files = await render(build)
  const notes = join(dir, "notes")
  await writeFile(notes, "keep")
  await assert.rejects(emit(dir, files), /empty/)
  await mkdir(path)
  await emit(path, files)
  await symlink(notes, join(path, "other"))
  await assert.rejects(emit(path, files), /symlink/)
  await symlink(path, join(dir, "redirect"))
  await assert.rejects(emit(join(dir, "redirect"), files), /real output/)
  assert.equal(await readFile(notes, "utf8"), "keep")
}))
