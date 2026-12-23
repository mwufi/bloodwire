import { strict as assert } from "node:assert"
import { test } from "node:test"
import { create, readABI, loadModule } from "../runtime/index.mjs"
import { allocate, storage } from "../runtime/memory.mjs"
import { arrays } from "../runtime/scalars.mjs"
import { fixture, moduleFor, untag } from "./helpers.mjs"
import { tagModule } from "../src/wasm.mjs"

const mod = moduleFor("boundary")
const cases = {
  i8: [-128, 0, 127], u8: [0, 1, 255], i16: [-32768, 0, 32767], u16: [0, 1, 65535],
  i32: [-2147483648, 0, 2147483647], u32: [0, 1, 4294967295],
  i64: [-(1n << 63n), 0n, (1n << 63n) - 1n], u64: [0n, 1n, (1n << 64n) - 1n],
  f32: [-0, 1 / 3, -Infinity, NaN], f64: [Infinity, 1 / 3, -0, NaN], bool: [true, false],
}

for (const [type, values] of Object.entries(cases)) {
  test(`${type} scalar and slice boundaries, including persistent buffers`, () => {
    const api = create(mod)
    const echo = api["echo_" + type], copy = api["copy_" + type]
    for (const value of values) assert.equal(echo(value), type === "f32" ? Math.fround(value) : value)
    const T = arrays[type]
    const src = new T(values), dest = new T(values.length)
    const stable = api.buffer[type](values.length)
    copy(src, stable)
    assert.deepEqual(stable.view, src)
    copy(stable, dest)
    assert.deepEqual(dest, src)
    copy(new T(), new T())
    assert.equal(api.stats().bytesIn, src.byteLength * 2)
    assert.equal(api.stats().bytesOut, dest.byteLength)
    stable.dispose()
    assert.equal(api.stats().allocations, api.stats().frees)
    api.dispose()
  })
}

test("numbers do not wrap and booleans are explicit", () => {
  const api = create(mod)
  for (const [type, [min, , max]] of Object.entries(cases)) {
    if (!type.startsWith("u") && !type.startsWith("i")) continue
    const one = typeof min === "bigint" ? 1n : 1
    const echo = api["echo_" + type]
    for (const n of [min - one, max + one, 1.5, NaN, undefined, "1", typeof one === "number" ? 1n : 1]) {
      assert.throws(() => echo(n), TypeError)
    }
  }
  assert.throws(() => api.echo_bool(1), TypeError)
  assert.throws(() => api.echo_f32("1.0"), TypeError)
  assert.throws(() => api.copy_bool(Uint8Array.of(2), new Uint8Array(1)), /0 or 1/)
  const invalid = api.buffer.bool(1)
  invalid.view[0] = 12
  assert.throws(() => api.copy_bool(invalid, new Uint8Array(1)), /0 or 1/)
  assert.throws(() => api.ping(0), /expects 0/)
  assert.equal(api.scale, undefined)
  assert.equal(api.ping(), 65535)
  api.dispose()
})

test("copies only the requested subarrays and all mutable results", () => {
  const api = create(mod)
  const source = Float64Array.of(90, 0.25, -2, 45)
  const target = Float64Array.of(91, 2, 3, 71)
  const extra = Uint8Array.of(1, 2, 3, 4)
  const result = api.axpy(2, source.subarray(1, 3), target.subarray(1, 3), extra.subarray(2))
  assert.equal(result, 0xffff_ffff)
  assert.deepEqual([...source], [90, 0.25, -2, 45])
  assert.deepEqual([...target], [91, 2.5, -1, 71])
  assert.deepEqual([...extra], [1, 2, 42, 42])
  assert.equal(api.stats().bytesIn, 34)
  assert.equal(api.stats().bytesOut, 18)
  assert.equal(api.stats().frees, 3)
  const number = Uint32Array.of(16)
  api.bump(number)
  assert.equal(number[0], 17)
  assert.throws(() => api.bump(new Uint32Array(2)), /one element/)
  api.dispose()
})

test("checks exclusive mutable access before allocating, even across element types", () => {
  const api = create(mod)
  const values = Uint8Array.of(3, 4, 5, 6)
  assert.throws(() => api.copy_u8(values.subarray(0, 2), values.subarray(1)), /overlap/)
  const f = Float64Array.of(1, 2)
  assert.throws(() => api.axpy(1, f, new Float64Array(2), new Uint8Array(f.buffer)), /overlap/)
  assert.equal(api.stats().allocations, 0)
  assert.equal(api.read_pair(values, values), 6)
  api.copy_u8(values.subarray(0, 2), values.subarray(2))
  assert.deepEqual([...values], [3, 4, 3, 4])
  const handle = api.buffer.u8(2)
  handle.view.set([7, 8])
  assert.equal(api.read_pair(handle, handle), 14)
  assert.throws(() => api.copy_u8(handle, handle), /overlap/)
  assert.throws(() => api.copy_u8(handle, handle.view), /handle/)
  const empty = api.buffer.u8(0)
  api.copy_u8(empty, empty)
  api.dispose()
})

test("rejects invalid buffers, detached memory, foreign and stale handles", () => {
  const first = create(mod), other = create(mod)
  const x = first.buffer.u32(1)
  for (const n of [-1, NaN, Infinity, 0.5, 2 ** 30]) assert.throws(() => first.buffer.u32(n), RangeError)
  assert.throws(() => other.bump(x), /another/)
  assert.throws(() => first.bump(first.buffer.f32(1)), /u32/)
  assert.throws(() => first.bump(new Float32Array(1)), /Uint32Array/)
  assert.throws(() => first.bump(new Uint32Array(new SharedArrayBuffer(4))), /unshared/)
  assert.throws(() => first.bump(new Uint32Array(new ArrayBuffer(4, { maxByteLength: 8 }))), /fixed/)
  const a = new Float32Array(1)
  structuredClone(a, { transfer: [a.buffer] })
  assert.throws(() => first.scale_in_place(a, 2), TypeError)
  x.dispose()
  x.dispose()
  assert.throws(() => first.bump(x), /disposed/)
  assert.throws(() => x.view, /disposed/)
  first.dispose()
  first.dispose()
  assert.throws(() => first.ping(), /disposed/)
  assert.throws(() => first.buffer.u8(0), /disposed/)
  assert.equal(first.stats().liveHandles, 0)
  other.dispose()
})

test("records follow the compiler's offsets, alignment and stride", () => {
  const api = create(mod)
  const [layout] = readABI(mod).records
  assert.equal(layout.size, 32)
  assert.deepEqual(layout.fields.map(f => f.offset), [0, 4, 8, 16, 24])
  assert.throws(() => api.struct.Player({ health: 9 }), /Unknown field/)
  assert.throws(() => api.struct.Player({ rank: 256 }), TypeError)
  assert.equal(api.stats().liveHandles, 0)
  const team = api.struct.Player.array(3)
  const live = team.at(1)
  Object.assign(live, { rank: 3, hp: 2, streak: -2, experience: 1n << 63n, alive: true })
  api.heal(team, 4.5)
  assert.deepEqual({ ...live }, { rank: 4, hp: 6.5, streak: -1, experience: (1n << 63n) + 10n, alive: true })
  assert.equal(team.at(0).hp, 0)
  assert.equal(team.at(2).hp, 0)
  assert.throws(() => team.at(3), /range/)
  assert.throws(() => api.advance(team), /one element/)
  assert.throws(() => api.heal(live, 2), /handle/)
  const player = api.struct.Player({ hp: 5 })
  api.advance(player)
  assert.equal(player.hp, 6)
  assert.equal(api.swap(mod), 128)
  assert.equal(live.hp, 6.5)
  assert.equal(player.hp, 6)
  api.heal(team, 1.25)
  assert.equal(live.hp, 7.75)
  team.dispose()
  assert.throws(() => live.hp, /disposed/)
  assert.throws(() => { live.alive = true }, /disposed/)
  api.dispose()
})

test("allocation can grow memory between copy-in and copy-out", () => {
  const api = create(mod)
  const player = api.struct.Player({ hp: 2 })
  const state = api.buffer.f32(1)
  state.view[0] = 12
  const old = state.view
  const len = api.stats().memoryBytes / 4
  const src = new Float64Array(len).fill(0.25)
  const dest = new Float64Array(len).fill(0.5)
  const extra = new Uint8Array(len)
  api.axpy(2, src, dest, extra)
  assert.equal(old.byteLength, 0)
  assert.equal(state.view[0], 12)
  assert.equal(player.hp, 2)
  assert.ok(dest.every(n => n === 1))
  assert.ok(extra.every(n => n === 42))
  api.dispose()
})

test("a real Wasm trap prevents copy-back, reuse and in-place recovery", () => {
  const api = create(mod)
  const bytes = Uint8Array.of(1, 2)
  const stable = api.buffer.i8(1)
  assert.throws(() => api.try_read(bytes, 9), WebAssembly.RuntimeError)
  assert.deepEqual([...bytes], [1, 2])
  assert.equal(api.stats().traps, 1)
  assert.equal(api.stats().bytesOut, 0)
  assert.throws(() => api.ping(), /trapped/)
  assert.throws(() => api.swap(mod), /trapped/)
  assert.throws(() => stable.view, /trapped/)
  api.dispose()
  assert.equal(api.stats().status, "disposed")
  assert.equal(api.stats().liveBytes, 0)
})

test("stale ABI, state version, invalid bytes and failed migration leave the live instance alone", () => {
  const api = create(mod)
  const x = api.buffer.i8(1)
  x.view[0] = 5
  const original = x.view
  const raw = untag(fixture())
  const abi = readABI(mod)
  assert.throws(() => create(raw), /ABI section/)
  assert.throws(() => create(mod, { expected: readABI(moduleFor("arena")) }), /Incompatible/)
  assert.throws(() => api.swap(Uint8Array.of(1)), WebAssembly.CompileError)
  assert.throws(() => api.swap(tagModule(raw, { ...abi, stateVersion: "2" })), /stateVersion/)
  assert.throws(() => api.swap(moduleFor("starter")), /records/)
  assert.equal(api.stats().swaps, 0)
  assert.equal(x.view, original)
  assert.equal(api.ping(), 65535)
  const ctx = { abi, exports: new WebAssembly.Instance(mod).exports, liveBytes: 0, check() {},
    allocate(bytes) { return allocate(this.exports, bytes) },
    free(address, bytes) { this.exports.blood_free(address, bytes) } }
  ctx.exports.__wasm_call_ctors?.()
  const store = storage(ctx)
  const a = store.buffer.u8(2), b = store.buffer.u8(2)
  a.view.set([1, 2])
  b.view.set([3, 4])
  let n = 0
  const next = { memory: new WebAssembly.Memory({ initial: 1 }), blood_alloc: () => n++ ? 0 : 16 }
  assert.throws(() => store.migrate(next), /could not allocate/)
  assert.deepEqual([...a.view, ...b.view], [1, 2, 3, 4])
  store.release()
  api.dispose()
})

test("loader accepts modules, bytes, file URLs and responses with either MIME type", async () => {
  const bytes = fixture()
  for (const source of [
    mod, bytes, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    new URL("./fixtures/boundary.wasm", import.meta.url),
    new Response(bytes, { headers: { "Content-Type": "application/wasm" } }),
    new Response(bytes),
  ]) {
    const api = create(await loadModule(source))
    assert.equal(api.ping(), 65535)
    api.dispose()
  }
  await assert.rejects(loadModule(new Response("Oops", { status: 404 })), /404/)
})
