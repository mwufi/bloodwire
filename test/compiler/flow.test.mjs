import assert from "node:assert/strict"
import { test } from "node:test"
import { compile } from "../../src/compiler.mjs"
import { create } from "../../runtime/index.mjs"
import { makeScene, count } from "../../examples/web/scene.mjs"

test("all attractors keep 16,384 trails finite and reuse the same two Wasm allocations", async () => {
  assert.equal(typeof makeScene, "function")
  const { wasm } = await compile("examples/web/flow")
  const api = create(wasm)
  const state = api.struct.Flow()
  const data = api.buffer.f32(count * 24)
  assert.equal(api.stats().allocations, 2)
  for (const model of [0, 1, 2]) {
    api.seed(state, data, model)
    const start = data.view.slice()
    api.frame()
    for (let i = 0; i < 600; i++) api.advance(state, data)
    assert.equal(state.ticks, 600)
    assert.equal(state.model, model)
    assert.ok(data.view.every(Number.isFinite))
    assert.notDeepEqual(data.view.slice(0, 24), start.slice(0, 24))
    const { calls, allocations, bytesIn, bytesOut } = api.stats()
    assert.equal(calls, 600)
    assert.equal(allocations + bytesIn + bytesOut, 0)
    api.seed(state, data, model)
    assert.deepEqual(data.view, start)
  }
  api.dispose()
})
