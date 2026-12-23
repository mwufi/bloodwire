import { build, compile, pack, compare, type BuildOptions } from "bloodwire"
import { load, worker, readABI, create, type RawExports, threeAttribute, writeGPU, writeGL, inspect } from "./generated/index.mjs"
import type { ABI, BufferHandle, Stats } from "./generated/index.mjs"
import bloodwire from "bloodwire/vite"
import { defineConfig } from "vite"
import sim, { echo_u64, heal, scale_in_place } from "./imports/lib.blood"
import * as THREE from "three"

const options: BuildOptions = { out: "out", check: true, stateVersion: "2" }
const { wasm } = await compile("game")
const compiled = new WebAssembly.Module(wasm)
const abi: ABI = readABI(compiled)
await build("game", options)
await pack("game", { name: "@example/game", version: "0.0.1" })
await compare("game", { compare: ["native", "wasm"] })
defineConfig({ plugins: [bloodwire({ profile: true, types: true })] })

const raw = new WebAssembly.Instance(compiled).exports as RawExports
const ptr: number = raw.blood_alloc(8, 16)
raw.scale_in_place(ptr, 2, 0.5)
raw.blood_free(ptr, 8)
// @ts-expect-error Raw slices need both the pointer and element count.
raw.scale_in_place(ptr, 0.5)
const api = await load()
const direct = create(compiled)
const stats: Stats = direct.stats()
const x: BufferHandle<"f32"> = api.buffer.f32(6)
api.scale_in_place(x, 1)
api.copy_f32(new Float32Array(6), x)
const y: bigint = api.echo_u64(40n)
const record = api.struct.Player({ alive: true, experience: y })
api.heal(record, 2.5)
const group = api.struct.Player.array(5)
group.at(2).rank = 1
api.heal(group, 2)
// @ts-expect-error The name visible in JS comes from @export.
api.scale(x, 1)
// @ts-expect-error A buffer of bytes cannot be used as floats.
api.scale_in_place(api.buffer.u8(2), 1)
// @ts-expect-error A plain object has no address in Wasm.
api.heal({ alive: true }, 1)
// @ts-expect-error Wide integers require bigint.
api.echo_i64(1)
// @ts-expect-error Booleans are not integer flags in the checked API.
api.echo_bool(0)
// @ts-expect-error The alive flag is boolean.
record.alive = 123
const gpu = threeAttribute(THREE, x, 3)
const geometry = new THREE.BufferGeometry()
geometry.setAttribute("position", gpu.attribute)
gpu.update(0, 3)
declare const gl: WebGL2RenderingContext
writeGL(gl, gl.ARRAY_BUFFER, x)
declare const queue: GPUQueue, target: GPUBuffer
writeGPU(queue, target, x)
const panel = inspect(api, { parent: document.body })
panel.frame()
panel.dispose()
const remote = await worker()
const shared = remote.shared.f32(2)
await remote.scale_in_place(shared, 2)
const buffer = await remote.buffer.f32(12)
await buffer.write(new Float32Array(12))
await remote.scale_in_place(buffer, 0.25)
const copy: Float32Array = await buffer.read()
const npc = await remote.struct.Player({ alive: true })
await remote.heal(npc, 1)
const exp: bigint = (await npc.read()).experience
// @ts-expect-error Remote calls are asynchronous.
const z: bigint = remote.echo_u64(y)
// @ts-expect-error An instance handle cannot cross to a worker.
await remote.scale_in_place(x, 1)
// @ts-expect-error The worker owns this buffer.
api.scale_in_place(buffer, 1)
await remote.terminate()
const wide: bigint = echo_u64(1n)
scale_in_place(sim.buffer.f32(2), 1)
heal(sim.struct.Player(), 1)
api.dispose()
