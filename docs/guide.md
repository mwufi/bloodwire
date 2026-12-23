# Using Bloodwire

Bloodwire builds a whole Blood package. Start with the [three functions in the starter](../examples/starter/lib.blood), or point it at a directory containing `package.blood`. A path such as `./engine/src/root.blood` works too. Bloodwire walks up to the package manifest and resolves a workspace member by name.

## Export a function

In `package.blood`, allow the external names you want to expose.

```blood
Package {
  name: "motion"
  version: "0.1.0"
  ffi: Ffi { symbols: ["step"] }
}
```

In `lib.blood`, put a named `@export` on a public function. The JS name comes from the attribute. Here the buffer holds alternating positions and velocities.

```blood
namespace motion

@export("step")
pub fn integrate(mut state: [f32], dt: f32) {
    let i: u64 = 0
    while i + 1 < state.len() {
        state[i] += state[i + 1] * dt
        i += 2
    }
}
```

Use `npx bloodwire build ./motion -o generated` from your project directory. Ship the generated directory together. It includes the Wasm, the loader, a worker entry point, types, license notices and a manifest with the interface and file hashes. A failed build leaves the previous output in place. The generator refuses to replace edited or unrelated files.

### Load and call it

```js
import { load } from "./generated/index.mjs"

const sim = await load()
try {
  const a = Float32Array.of(0, 6)
  sim.step(a, 0.5)
  console.log(a[0]) // 3
} finally {
  sim.dispose()
}
```

`load()` reads the adjacent module in Node or fetches it in a browser. Use HTTP(S) in browsers. Serve `.wasm` as `application/wasm` for streaming compilation. Other MIME types fall back to reading bytes. Pass `load(url)`, `load(response)` or `load(bytes)` to supply the source. Use a `URL` object for a local file in Node. If you already have bytes or a `WebAssembly.Module`, `create(source)` is synchronous.

The generated loader checks the expected interface against the module's embedded metadata. Use trusted modules. A matching interface doesn't prove that the implementation is safe to run.

## Choose how to pass data

| Blood parameter | JavaScript input |
| --- | --- |
| `i8`, `u8`, `i16`, `u16`, `i32`, `u32` | An integer in range |
| `i64`, `u64` | A `bigint` in range, such as `123n` |
| `f32`, `f64` | A `number` |
| `bool` | A `boolean` |
| `[u8]` or `mut values: [u8]` | A `Uint8Array` or a `sim.buffer.u8(n)` handle |
| `[bool]` | A `Uint8Array` with only 0 and 1, or a `sim.buffer.bool(n)` handle |
| `mut value: u32` | A `Uint32Array` or a `sim.buffer.u32(1)` handle with exactly one element |
| `mut player: Player` | A `sim.struct.Player()` handle or an array handle of length one |
| `[Player]` or `mut players: [Player]` | A single record or `sim.struct.Player.array(n)` |

Other numeric slices follow their corresponding typed array. Counts are in elements. Inputs must have fixed-length storage. The checked binding supports scalar return values or no return value. For text, agree on an encoding with your Blood code, then pass UTF-8 bytes from `new TextEncoder().encode(text)` as `[u8]`.

### Reuse memory between calls

An ordinary typed array copies into temporary Wasm memory on every call. A `mut` parameter also copies back on success. For a simulation, allocate a buffer once and pass the handle on each step.

```js
const positions = sim.buffer.f32(4)
positions.view.set([0, 6, 10, -2])
for (let i = 0; i < 60; i++) sim.step(positions, 1 / 60)
const snapshot = positions.view.slice()
positions.dispose()
```

- `.view` borrows Wasm memory. Read it again after a call, allocation or reload. Memory growth can detach an earlier view. A swap can leave it pointing at an old instance. Keep a `.slice()` if you need a snapshot.
- Pass `positions` to the function. Passing `positions.view` as a copy argument is rejected. The handle belongs to a single instance.
- A writable parameter needs exclusive access. Two read-only parameters can share bytes. Never hold a borrowed view past disposal.
- Free unused handles with `dispose()`. Disposing the instance releases all remaining handles. A Wasm trap invalidates the instance. Make a new one before continuing.

### Read and write structs

The following examples use the [full starter](../examples/starter). Its flat `@repr(C)` record contains `x`, `speed` and `health`. The generated fields read and write Wasm memory. Omitted fields start at zero.

```js
const player = sim.struct.Player({ speed: 6, health: 100 })
sim.move_players(player, 0.5)
console.log(player.x) // 3

const party = sim.struct.Player.array(2)
const leader = party.at(0)
leader.health = 5
leader.speed = 8
sim.move_players(party, 0.25)
console.log(leader.x) // 2
party.dispose()
player.dispose()
```

An element returned by `at(i)` is a view owned by the record array. Pass the array handle for a slice. Disposing it invalidates those views.

## Import a package in Vite

```js
// vite.config.mjs
import { defineConfig } from "vite"
import bloodwire from "bloodwire/vite"

export default defineConfig({
  plugins: [bloodwire({ profile: true })],
})
```

```js
// main.mjs
import sim, { step } from "./motion/lib.blood"

const state = sim.buffer.f32(2)
state.view.set([0, 6])
step(state, 0.5)
```

The default import is the instance. Named imports are bound functions. Import one entry file consistently to share its instance across your app. Use an ES2022 target with top-level await. In TypeScript, enable `"allowArbitraryExtensions": true` and use `"moduleResolution": "bundler"`. Vite generates `lib.d.blood.ts` next to the imported file when it loads it. Run Vite once and commit this declaration if CI runs `tsc` before Vite.

| Plugin option | What it changes |
| --- | --- |
| `blood` | Selects the Blood executable. The CLI also accepts `--blood` and `BLOOD_BIN`. |
| `types: false` | Skips writing declarations next to the source. |
| `allow: ["../physics"]` | Permits trusted packages outside Vite's root. Vite's own file access rules still apply. |
| `inline: true` | Embeds Wasm in the production JS. By default the build emits a separate asset. |
| `profile: true` | Measures call durations and collects per-function timings. |
| `stateVersion: "2"` | Marks a change in the meaning of stored data, even when the field types stayed the same. |

Vite watches Blood files in the imported package, including sibling source files. Restart the server after changing an external dependency. For a live example, run the [attractor lab](../examples/web).

### Reload without restarting the simulation

When you save a compatible edit, Bloodwire creates a new Wasm instance, copies each live buffer and record, then updates existing handles. Bound functions call the new implementation. If compilation, compatibility checks or allocation fail, the previous instance remains intact.

Without Vite you can apply the same operation yourself.

```js
import { loadModule } from "./generated/index.mjs"

const next = await loadModule(new URL("./faster/module.wasm", import.meta.url))
const bytesMigrated = sim.swap(next)
```

The compiler, target, function signatures, record layouts and state version must match. Only data in live handles migrates. Wasm globals, internal heaps, raw pointers, opaque session IDs and borrowed arrays need application-specific handling. For example, changing a coordinate from meters to centimeters needs a new state version even if both builds use `f32`. Rebuild with `--state-version 2` and restart or migrate your data explicitly.

## Run a worker

The generated `worker()` loader starts one module worker in a browser or a Node worker thread. It has a separate Wasm instance. Each call returns a promise. For repeated steps, keep state there and read it when needed.

```js
import { worker } from "./generated/index.mjs"

const background = await worker()
try {
  const state = await background.buffer.f32(2)
  await state.write(Float32Array.of(0, 6))
  await background.step(state, 0.5)
  console.log(await state.read()) // Float32Array [3, 6]

  const hero = await background.struct.Player({ health: 100, speed: 10 })
  await background.move_players(hero, 0.25)
  console.log((await hero.read()).x) // 2.5
  await hero.dispose()
  await state.dispose()
} finally {
  await background.terminate()
}
```

`read()` returns a snapshot. A buffer write must match its full length. A record write accepts a partial object. The worker API supports single remote records and numeric buffers. Use the local API for arrays of records. `await background.swap(source)` preserves compatible remote handles.

You can instead pass ordinary typed arrays to asynchronous calls. The caller keeps its arrays. Mutable values copy back after a successful response. Wait for the promise before reading or reusing mutable data.

### Share bytes between JS threads

```js
const shared = background.shared.f32(2)
shared.set([0, 6])
await background.step(shared, 0.5)
console.log(shared[0]) // 3
```

The two JS threads share a fixed `SharedArrayBuffer`. Blood still uses private Wasm memory, so the worker copies values into Wasm and copies mutable values back. Don't write concurrently. For browsers, use a secure context with cross-origin isolation. The usual headers are `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Ordinary worker calls and remote handles work without shared memory.

## Draw the result

For Three.js, pass a persistent buffer and the number of components in one vertex. A Blood call that can write the buffer automatically marks the attribute for upload. Memory growth and code swaps refresh the attribute's array. For direct JS edits, call `update(start, count)` in **elements** or `update()` for the whole buffer.

```js
import * as THREE from "three"
import { threeAttribute } from "bloodwire/runtime"

const xyz = sim.buffer.f32(9)
const position = threeAttribute(THREE, xyz, 3)
const geometry = new THREE.BufferGeometry()
geometry.setAttribute("position", position.attribute)
xyz.view.set([0, 0, 0, 1, 0, 0, 0, 1, 0])
position.update()
// After the final draw, disconnect before freeing the buffer.
position.dispose()
geometry.dispose()
xyz.dispose()
```

The renderer uploads changed data to GPU memory. If the geometry moves beyond its original bounds, recompute bounds or adjust culling as appropriate for your scene.

- `writeGL(gl, gl.ARRAY_BUFFER, xyz, byteOffset)` uploads the current view to a previously bound and sized WebGL buffer.
- `writeGPU(device.queue, destination, xyz, byteOffset)` uploads to a WebGPU buffer with `COPY_DST` usage. Both byte length and offset must be multiples of four.

Both helpers default to offset zero and return the number of bytes submitted. The generated package also exports these adapters, so a consumer can use them without installing Bloodwire separately.

## Inspect a frame

```js
import { load, inspect } from "./generated/index.mjs"

const sim = await load(undefined, { profile: true })
const panel = inspect(sim, {
  copyLimit: 1024 * 1024,
  growthFrames: 60,
  onWarning(message) { console.warn(message) },
})
const state = sim.buffer.f32(2)
state.view.set([0, 6])
sim.frame() // Leave setup out of the first frame.
function draw() {
  sim.step(state, 1 / 60)
  panel.frame()
  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
```

`inspect` adds an in-page panel. Call `panel.dispose()` when removing it. `panel.frame()` takes one snapshot and resets the counters. Without a panel, call `sim.frame()` yourself. `sim.stats()` reads the counters without resetting them. Worker snapshots are asynchronous.

Counters cover bridge calls, allocations, frees, copied bytes, swaps, migrated bytes and traps. Live handles, their size and total linear memory are current values. Profiling adds per-function elapsed time, including argument copies and cleanup. It excludes argument validation, worker transport and rendering. Blood's internal allocations, JS garbage collection and GPU traffic aren't tracked. Growth warnings flag a pattern worth checking. They don't prove there's a leak.

## Compare native Blood, Wasm and JavaScript

```sh
npx bloodwire test ./motion --compare native,wasm,js
```

A [compare.mjs](../examples/starter/compare.mjs) file exports cases. Each specifies the external function name, input values, an optional repetition count and a synchronous JS reference when comparing JS.

```js
export default [{
  fn: "step",
  args: [Float32Array.of(0, 6), 0.5],
  repeat: 60,
  js(state, dt) { state[0] += state[1] * dt },
}]
```

Each implementation starts with its own input and keeps mutations between ticks. Bloodwire checks the return value and every mutable argument after each tick. It reports the first difference with the case number, tick and field. Use arrays of plain objects for record arguments. Use `Math.fround` to model intermediate `f32` operations where relevant.

The default absolute tolerance is zero. Use `--tolerance 0.000001` for a justified floating-point tolerance. `--vectors path.mjs` selects another cases file. Native comparison compiles a C11 driver using `--cc`, `CC` or `cc`. Choose `--compare wasm,js` to skip it. The command executes code from the project. Only run it on trusted sources.

## Pack a library

```sh
npx bloodwire pack ./motion --name @your-scope/motion --version 0.1.0 \
  --license Apache-2.0 --license-file LICENSE --readme README.md
```

This creates a local npm tarball with a runnable loader and no npm runtime dependencies. The license, license file and README are optional. Without them the package defaults to `UNLICENSED` with a short generated README. Bloodwire and Blood notices ship separately from the license you choose for your code.

`bloodwire publish` takes the same package metadata and previews the package locally. Only `--execute` invokes `npm publish` with public access on your configured registry. Add `--provenance` in a supported CI environment. Inspect a local tarball before a release.

## Keep your existing loader

Run `npx bloodwire build ./motion --types-only -o types` to get `raw.d.mts` and the file manifest. This mode leaves building and loading the deployable Wasm to you. The declaration describes machine-level function and memory exports. A slice is a pointer followed by a length in elements. Wasm `i64` is a signed JS `bigint`, even when Blood declared a `u64`. Your loader owns conversions, initialization, allocation and cleanup.

The Node API exports [compile, build, pack, compare and inspectWasm](../src/index.d.mts). `npx bloodwire inspect generated/module.wasm` prints the checked interface. `npx bloodwire build ./motion --check -o generated` rebuilds in temporary storage and fails on drift without writing to the destination.
