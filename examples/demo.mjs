import assert from "node:assert/strict"
import { create, loadModule } from "../runtime/index.mjs"
import { play, finish, slot as S, dt } from "./fight.mjs"

const [base, faster] = await Promise.all(["arena", "arena-fast"].map(name =>
  loadModule(new URL(`./${name}.wasm`, import.meta.url))))
const sim = create(base)
const state = sim.buffer.f32(48)
sim.reset(state)
sim.frame()
const baseline = finish(sim, state)
assert.deepEqual(baseline, { tick: 1061, hp: 90, won: true })
const { calls, allocations, bytesIn, bytesOut } = sim.frame()
assert.equal(allocations + bytesIn + bytesOut, 0)
console.log(`Won on tick ${baseline.tick} with ${baseline.hp} HP. ${calls} calls, ${allocations} bridge allocations during the fight.`)

sim.reset(state)
let tick = 0
while (tick < 1200) {
  play(sim, state, false)
  tick++
  const s = state.view
  if (s[S.boss] < 1200 && !s[S.strike] && s[S.castCooldown] > 0) break
}
assert.equal(tick, 321)
const before = state.view.slice()
const bytes = sim.swap(faster)
assert.deepEqual(state.view, before)
console.log(`Swapped code on tick ${tick}. All ${bytes} bytes survived, including ${before[S.hp]} HP and ${before[S.boss]} dragon HP.`)
sim.step(state, dt, -1, 0, 0)
const speed = (before[S.x] - state.view[S.x]) / dt
assert.ok(Math.abs(speed - 12.6) < 0.0001)
const outcome = finish(sim, state, tick + 1)
assert.equal(outcome.won, true)
console.log(`Speed doubled to ${speed.toFixed(1)} units per second. Won on tick ${outcome.tick}.`)
state.dispose()
sim.dispose()
