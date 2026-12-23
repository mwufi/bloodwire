import assert from "node:assert/strict"
import { cpus } from "node:os"
import { gzipSync } from "node:zlib"
import { create } from "../runtime/index.mjs"
import { finish } from "../examples/fight.mjs"
import { fixture, untag } from "../test/helpers.mjs"

const bytes = fixture("arena")
const compiled = new WebAssembly.Module(bytes)
const raw = new WebAssembly.Instance(compiled).exports
raw.__wasm_call_ctors?.()
const p = raw.blood_alloc(192, 16) >>> 0
assert.ok(p)
const manual = {
  reset() { raw.reset(p, 48) },
  approach(_, x, z, attack, n) { return raw.approach(p, 48, x, z, attack, n) },
  step(_, dt, x, z, buttons) { raw.step(p, 48, dt, x, z, buttons) },
}
const persistent = create(compiled), copy = create(compiled)
const subjects = [
  ["Manual", manual, new Float32Array(raw.memory.buffer, p, 48)],
  ["Persistent", persistent, persistent.buffer.f32(48)],
  ["Copy", copy, new Float32Array(48)],
]
function fight([, api, state]) {
  api.reset(state)
  const { tick, hp, won } = finish(api, state)
  assert.ok(won && tick === 1061 && hp === 90)
  return tick
}
const times = subjects.map(() => [])
for (let i = 0; i < 12; i++) subjects.forEach(fight)
for (let round = 0; round < 15; round++) {
  for (let j = 0; j < subjects.length; j++) {
    const i = (round + j) % subjects.length
    let ticks = 0
    const start = performance.now()
    for (let sample = 0; sample < 30; sample++) ticks += fight(subjects[i])
    times[i].push((performance.now() - start) * 1000 / ticks)
  }
}
console.log(`Node ${process.version} · ${cpus()[0].model} · wall time, median of 15 batches of 30 fights`)
const rows = subjects.map((item, i) => {
  item[1].frame?.()
  fight(item)
  const stats = item[1].stats?.()
  return {
    path: item[0],
    "µs/tick": +times[i].sort((a, b) => a - b)[7].toFixed(3),
    "allocations/fight": stats?.allocations ?? 0,
    "copied bytes/fight": stats ? stats.bytesIn + stats.bytesOut : 0,
  }
})
console.table(rows)
console.log(`Wasm size ${untag(bytes).length} B original, ${bytes.length} B with ABI, ${gzipSync(bytes).length} B compressed.`)
persistent.dispose()
copy.dispose()
raw.blood_free(p, 192)
