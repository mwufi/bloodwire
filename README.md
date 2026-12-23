# Bloodwire

**Call [Blood](https://github.com/anomalyco/blood) from JavaScript and TypeScript.** Write a normal `@export` function, import it in Vite or generate a standalone ES module, and keep simulation state in Wasm between calls.

```ts
import sim, { step } from "./motion/lib.blood"

const state = sim.buffer.f32(2)
state.view.set([0, 6])
step(state, 0.5)
console.log(state.view[0]) // 3
state.dispose()
```

Bloodwire is an independent Apache-2.0 project for **Blood 0.0.19** and `wasm32-unknown-unknown`. The compiler is pre-alpha. This preview checks the compiler version and rejects export shapes it can't verify. The generated package has no npm runtime dependencies.

[User guide](docs/guide.md) · [Compatibility and benchmarks](docs/compatibility.md) · [Interactive Three.js example](examples/web) · [Releases](https://github.com/mwufi/bloodwire/releases)

[![Lorenz attractor drawn from a live Blood buffer](docs/lorenz.png)](examples/web)

The [attractor lab](examples/web) runs 16,384 particle trails in Blood. Three.js reads their positions from Wasm memory. Run `npm ci` and `npm run dev` with the compiler installed, or download `Bloodwire.html` from the releases page and open it offline. Press **I** to see calls, allocations and copied bytes per frame.

## Try it without a compiler

With Node 22.13+ or Node 24, run the included Emberfall battle.

```sh
git clone https://github.com/mwufi/bloodwire.git
cd bloodwire
npm run demo
```

The first fight ends on tick 1,061 with 90 HP. In the second, the demo loads a faster build on tick 321, checks that all 192 bytes of state survived and finishes the battle. [Read the demo](examples/demo.mjs) or [see the Blood source](examples/arena/lib.blood).

## Build your own bindings

Install [Blood 0.0.19](https://github.com/anomalyco/blood/releases/tag/v0.0.19), Clang and `wasm-ld`. Bloodwire was tested on Linux x86-64 with LLVM 19. From a JavaScript project, run the following.

```sh
npm install --save-dev git+https://github.com/mwufi/bloodwire.git#main
npx bloodwire doctor
npx bloodwire init motion
cd motion
npx bloodwire build
node demo.mjs
```

The starter includes [three Blood functions](examples/starter/lib.blood) and [reference tests](examples/starter/compare.mjs). For an existing Blood package, use `npx bloodwire build ./physics --out ./generated`. Ship the entire generated directory together.

```ts
import { load, worker } from "./generated/index.mjs"

const sim = await load()
const player = sim.struct.Player({ speed: 6, health: 100 })
sim.move_players(player, 0.5)
console.log(player.x) // 3

const state = new Float32Array([0, 6])
sim.step(state, 0.5) // Mutations copy back after success.
console.log(sim.sum_bytes(Uint8Array.of(255, 1))) // 256n
sim.dispose()

const background = await worker()
try {
  const positions = await background.buffer.f32(2)
  await positions.write(Float32Array.of(0, 6))
  await background.step(positions, 0.5)
  console.log(await positions.read()) // Float32Array [3, 6]
} finally {
  await background.terminate()
}
```

Use `create(compiledModule)` with a precompiled Bloodwire module to supply your own loader. If you already manage Blood's allocator, `bloodwire build ./physics --types-only` writes `raw.d.mts` with Wasm pointer, length and integer signatures.

## Import Blood from Vite

```ts
// vite.config.ts
import { defineConfig } from "vite"
import bloodwire from "bloodwire/vite"

export default defineConfig({ plugins: [bloodwire()] })
```

Import a `.blood` file as in the first example. The plugin compiles its package, writes a sibling `.d.blood.ts` declaration and watches the package's Blood files. Use `"allowArbitraryExtensions": true` in TypeScript. The plugin targets Vite 8. Use a browser with ES modules and top-level await.

A compatible edit swaps the running module and copies live buffers and records into fresh memory. The JavaScript handles stay valid. Wasm globals, pointers inside data and borrowed typed arrays don't migrate. Change `stateVersion` when the meaning of an unchanged layout changes, then restart the app.

## Choose how data moves

| Data | How to pass it |
| --- | --- |
| A single number | Use `number` for 8–32 bit integers and floats, `bigint` for 64-bit integers and `boolean` for `bool`. |
| An occasional array | Pass a matching typed array. A `mut` argument copies back on success. |
| A simulation or mesh | Allocate once with `sim.buffer.f32(count)`. Pass the handle to Blood. Re-read `.view` after calls and swaps. |
| A flat `@repr(C)` record | Use `sim.struct.Player()` or `sim.struct.Player.array(count)` and `.at(index)`. Fields access Wasm memory directly. |
| A worker | Await `worker()`. It owns a separate instance. Use its own handles for repeated calls. |
| A renderer | Use `threeAttribute(THREE, positions, 3)` for automatic updates after Blood writes. Call `.update()` after direct JS edits. For other renderers use `writeGPU` and `writeGL`. GPU uploads still cost bandwidth. |

Call `dispose()` on unused handles or on the whole instance. Don't reuse an old `.view` after a call that could grow memory. Writable arguments must be disjoint. A Wasm trap invalidates the instance. Use trusted modules only.

## Check and package a project

```sh
npx bloodwire build --check
npx bloodwire inspect generated/module.wasm
npx bloodwire test --compare native,wasm,js
npx bloodwire pack --name @your-scope/motion --version 0.1.0
```

Native comparisons need a C compiler. The test command executes the package's `compare.mjs` and reports the first differing tick and field. Pack creates a local npm tarball. Add `--license`, `--license-file` and `--readme` for your own distribution.

## Develop Bloodwire

- `npm ci && npm test` runs the runtime, worker, graphics and generator tests with checked-in Wasm.
- `npm run test:types` checks strict TypeScript consumers, including deliberate type errors.
- `npm run verify` also requires Blood, LLVM, `wasm-ld` and a C compiler. It tests real builds and installs both npm packages offline.
- `npm run fixtures` regenerates the checked-in Wasm. `npm run bench` compares manual calls, persistent buffers and copied arrays on identical inputs.

The checked API supports numeric and boolean scalars, slices, mutable references and flat scalar records. Use raw declarations for custom loaders, pointer protocols or function imports. Strings, callbacks and WASI aren't part of the checked interface.

## License

Bloodwire uses the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and [Blood's license and third-party notices](licenses/blood) for the runtime included in compiled examples.
