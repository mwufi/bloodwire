import { test } from "node:test"
import assert from "node:assert/strict"
import { create } from "../runtime/index.mjs"
import { play, finish, dt, slot as S } from "../examples/fight.mjs"
import { moduleFor } from "./helpers.mjs"

test("both generated calling conventions match the original game replay and rendering inputs", () => {
  const api = create(moduleFor("arena"))
  for (const state of [api.buffer.f32(48), new Float32Array(48)]) {
    api.reset(state)
    api.frame()
    assert.deepEqual(finish(api, state), { tick: 1061, hp: 90, won: true })
    const stats = api.frame()
    assert.equal(stats.calls, 2122)
    assert.equal(stats.allocations, state.view ? 0 : 2122)
    assert.equal(stats.bytesOut, state.view ? 0 : 2122 * 192)
    assert.equal(stats.bytesOut, stats.bytesIn)
    const lens = new Float32Array(7)
    api.frame_camera(lens, 0, 0, 0, 0, 1, 16 / 9, 0, 0)
    assert.ok(lens[6] > 0)
    const range = api.buffer.f32(96 * 16 * 4)
    assert.equal(api.range_mesh(range, 96, 16, 1), 96 * 16)
    const motes = new Float32Array(660).fill(NaN)
    api.sparks(motes, 1)
    assert.ok(motes.every(Number.isFinite))
    range.dispose()
  }
  api.dispose()
})

test("changing the speed in the middle of a fight preserves every byte and the bound step function", () => {
  const api = create(moduleFor("arena"))
  const state = api.buffer.f32(48)
  const { step } = api
  api.reset(state)
  for (let i = 0; i < 321; i++) play(api, state, false)
  const before = state.view
  assert.equal(before[S.boss], 1147)
  assert.equal(api.swap(moduleFor("arena-fast")), 192)
  assert.notEqual(state.view.buffer, before.buffer)
  assert.deepEqual(state.view, before)
  assert.equal(api.stats().migratedBytes, 192)
  step(state, dt, -1, 0, 0)
  assert.ok(Math.abs((before[S.x] - state.view[S.x]) / dt - 12.6) < 0.0001)
  assert.equal(finish(api, state, 322).tick, 1086)
  api.dispose()
})
