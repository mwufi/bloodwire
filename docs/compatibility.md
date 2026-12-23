# Compatibility and measurements

Bloodwire 0.1.0 targets [Blood 0.0.19](https://github.com/anomalyco/blood/releases/tag/v0.0.19) and `wasm32-unknown-unknown`. Blood is pre-alpha. Bloodwire checks the compiler version and cross-checks source signatures, the generated C header and Wasm function types. The [guide](guide.md) describes supported types and when to keep your own loader.

| Component | What passed |
| --- | --- |
| Linux x86-64, LLVM 19.1.7 | Blood builds, native C11 comparison, Wasm fixture regeneration |
| Node 22.13 and 24.22 | Runtime, worker and binding tests |
| TypeScript 5.9 | Strict declarations and expected type errors |
| Vite 8.4 | Development server updates, state migration in the module runner, production output and bundled worker messages |
| Three.js 0.180 | Live attributes and 16,384 trajectories across each of three attractors |
| WebGL 2 and WebGPU | Buffer uploads and readback through ANGLE and Dawn on software graphics drivers |

The graphics checks used Node and Mesa llvmpipe. Browser UI, physical GPUs, other operating systems and public npm uploads remain unverified. For the optional readback tests, install `webgpu@0.6.2` and `node-gles-webgl2@0.5.2` locally and run `npm run test:gpu` on a system with suitable drivers.

## Two existing projects

These are independent tests with unmodified source checkouts. Neither project needs to adopt Bloodwire to run them. From the Bloodwire repository, use [the same test script](../examples/real-projects.mjs) with your own local paths.

[First Blood](https://github.com/southpolesteve/first-blood/tree/60251224cf674bb407e161f469790809091fe226) exposes three functions. The test checks `first_metrics` locally and in a worker on five inputs, including Unicode and a 180,000-byte string.

```sh
node bin/bloodwire.mjs build ../first-blood/app -o dist/first
node examples/real-projects.mjs first-blood dist/first
```

[Ichor](https://github.com/terror/ichor/tree/e0834ff48ca9b12e56369e9bcb066535d48112c0) is a JavaScript engine written in Blood. The test exercises all four exports in a workspace member. It parses a small script, starts a session, advances the interpreter and checks that it logged 42. Its session IDs refer to internal memory. Finish the session before swapping modules.

Ichor uses an 8 MiB stack. On Debian with LLVM 19 the linker also needed two half-precision conversion routines from `libclang-rt-19-dev-wasm32`. This wrapper reproduces the test. Adjust the library path for your installation.

```sh
mkdir -p dist
cat >dist/ichor-link <<'SH'
#!/bin/sh
exec wasm-ld "$@" --undefined=__extendhfsf2 --undefined=__truncsfhf2 \
  -z stack-size=8388608 /usr/lib/llvm-19/lib/clang/19/lib/wasi/libclang_rt.builtins-wasm32.a
SH
chmod +x dist/ichor-link
BLOOD_WASM_LD="$PWD/dist/ichor-link" node bin/bloodwire.mjs build ../ichor/wasm -o dist/ichor
node examples/real-projects.mjs ichor dist/ichor
```

## What does the bridge cost?

Run `npm run bench` with Node 22.13 or newer. The [benchmark](../scripts/bench.mjs) plays the same 1,061-tick battle for each approach, checks victory with 90 HP, rotates the order and reports the median of 15 batches of 30 battles after warmup. One run on Node 24.22.3 and a Xeon Platinum 8573C gave these results.

| Calling convention | µs per tick | Bridge allocations per battle | Bytes copied per battle |
| --- | ---: | ---: | ---: |
| Handwritten Wasm calls | 0.187 | 0 | 0 |
| Checked persistent buffer | 1.187 | 0 | 0 |
| Checked typed array | 2.207 | 2,123 | 815,232 |

The simulation uses a 192-byte state. Each tick calls Blood twice, plus one reset per battle. Persistent buffers avoid copying that state back and forth. Validation still costs time. The measurements exclude rendering, GPU uploads and worker messaging. Timings vary by workload and machine. The original Wasm was 29,105 bytes. Adding the interface brought it to 31,047 bytes, or 9,666 bytes gzipped.

![Emberfall battle with the generated bindings](emberfall.png)

The [battle simulation](../examples/arena) and [replay](../examples/demo.mjs) are included. The full 3D game is a separate project. The image uses [Poly Haven CC0](https://polyhaven.com/license) surfaces by Amal Kumar and a sky by Greg Zaal and Jarod Guest.
