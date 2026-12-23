import { strict as assert } from "node:assert"
import { test } from "node:test"
import { worker, create, readABI } from "../runtime/index.mjs"
import { fixture, moduleFor } from "./helpers.mjs"

const mod = moduleFor("boundary")

test("shared arrays update the same backing store and still count Wasm copies", async t => {
  const api = await worker(mod)
  t.after(() => api.terminate())
  const values = api.shared.f32(4)
  assert.ok(values.buffer instanceof SharedArrayBuffer)
  const other = new Float32Array(values.buffer)
  values.set([7, 2, 3, 9])
  await api.scale_in_place(values.subarray(1, 3), 2)
  assert.deepEqual([...other], [7, 4, 6, 9])
  const stats = await api.frame()
  assert.equal(stats.bytesIn, 8)
  assert.equal(stats.bytesOut, 8)
  await assert.rejects(api.copy_f32(values, other), /overlap/)
  const bytes = api.shared.u8(1)
  bytes[0] = 5
  await assert.rejects(api.try_read(bytes, 2), WebAssembly.RuntimeError)
  assert.equal(bytes[0], 5)
})

test("worker copies subarrays, preserves wide values and sends only written arguments back", async t => {
  const api = await worker(mod)
  t.after(() => api.terminate())
  const x = Float64Array.of(5, 1.5, 11)
  const y = Float64Array.of(6, 7, 8)
  const z = Uint8Array.of(1, 2)
  assert.equal(await api.axpy(2, x.subarray(1, 2), y.subarray(1, 2), z.subarray(1)), 0xffff_ffff)
  assert.deepEqual([...x], [5, 1.5, 11])
  assert.deepEqual([...y], [6, 10, 8])
  assert.deepEqual([...z], [1, 42])
  const huge = (1n << 64n) - 1n
  assert.equal(await api.echo_u64(huge), huge)
  const buf = new BigUint64Array(1)
  await api.copy_u64(BigUint64Array.of(huge), buf)
  assert.equal(buf[0], huge)
  await assert.rejects(api.echo_u64(2), TypeError)
  await assert.rejects(api.ping(false), /expects 0/)
  assert.equal(await api.ping(), 65535)
})

test("worker keeps remote buffers and records across calls and swaps", async t => {
  const api = await worker(fixture(), { profile: true })
  t.after(() => api.terminate())
  const stable = await api.buffer.f32(2)
  const player = await api.struct.Player({ alive: true, rank: 4, hp: 8, experience: 1n })
  await stable.write(Float32Array.of(-2, 5))
  await api.frame()
  await api.scale_in_place(stable, 0.5)
  await api.heal(player, 3)
  const stats = await api.frame()
  assert.equal(stats.liveHandles, 2)
  assert.equal(stats.allocations + stats.bytesIn + stats.bytesOut, 0)
  assert.equal(stats.functions.heal.calls, 1)
  assert.equal(await api.swap(mod), 40)
  assert.deepEqual(await stable.read(), Float32Array.of(-1, 2.5))
  const before = { alive: true, rank: 5, hp: 11, experience: 11n, streak: 1 }
  assert.deepEqual(await player.read(), before)
  await assert.rejects(player.write({ hp: 8, rank: 256 }), TypeError)
  assert.deepEqual(await player.read(), before)
  await player.write({ hp: 20 })
  assert.equal((await player.read()).hp, 20)
  await assert.rejects(stable.write(Float32Array.of(1)), RangeError)
  await assert.rejects(api.swap(moduleFor("starter")), /Incompatible/)
  await stable.dispose()
  await player.dispose()
  await player.dispose()
  await assert.rejects(stable.read(), /disposed/)
  await assert.rejects(api.heal(player, 1), /disposed/)
  assert.equal((await api.stats()).liveHandles, 0)
})

test("worker checks aliasing within and between pending calls, and rejects wrong owners", async t => {
  const a = await worker(mod), b = await worker(mod)
  const local = create(mod)
  t.after(async () => {
    local.dispose()
    await Promise.all([a.terminate(), b.terminate()])
  })
  const bytes = Uint8Array.of(1, 2, 3)
  await assert.rejects(a.copy_u8(bytes, bytes), /overlap/)
  const work = a.copy_u8(bytes.subarray(0, 1), bytes.subarray(1, 2))
  await assert.rejects(a.copy_u8(bytes.subarray(1), new Uint8Array(2)), /overlap/)
  await work
  assert.deepEqual([...bytes], [1, 1, 3])
  const h = await a.buffer.u32(1)
  await assert.rejects(b.bump(h), /wrong worker/)
  await assert.rejects(a.bump(local.buffer.u32(1)), /worker handle/)
  await assert.rejects(a.bump(local.buffer.u32(1).view), /borrowed/)
  assert.equal(await a.read_pair(bytes, bytes), 2)
  const f = await a.buffer.f32(2)
  await assert.rejects(a.copy_f32(f, f), /overlap/)
  await assert.rejects(worker(mod, { expected: readABI(moduleFor("starter")) }), /Incompatible/)
})

test("worker preserves caller data on traps and rejects work after shutdown", async () => {
  const api = await worker(mod)
  try {
    const x = Uint8Array.of(11)
    await assert.rejects(api.try_read(x, 1), WebAssembly.RuntimeError)
    assert.equal(x[0], 11)
    await assert.rejects(api.ping(), /trapped/)
    assert.equal((await api.stats()).traps, 1)
  } finally {
    await api.terminate()
  }
  await assert.rejects(api.ping(), /terminated|exited/)
})
