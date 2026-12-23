import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build, compile, compare } from "../../src/index.mjs"
import { run, usingTemp } from "../../src/compiler.mjs"
import { fixture } from "../helpers.mjs"

const root = fileURLToPath(new URL("../../", import.meta.url))
const cli = (cwd, ...args) => run(process.execPath, [join(root, "bin/bloodwire.mjs"), ...args], cwd)

test("CLI scaffold, build from a single source, inspect, drift detection and raw types", () => usingTemp(async dir => {
  const app = join(dir, "demo with spaces")
  await cli(dir, "init", app)
  await assert.rejects(cli(dir, "init", app), /EEXIST/)
  const out = join(app, "generated")
  await cli(app, "build", "lib.blood")
  const wasm = await readFile(join(out, "module.wasm"))
  const abi = JSON.parse(await cli(app, "inspect", "generated/module.wasm"))
  assert.equal(abi.compiler, "0.0.19")
  assert.equal(abi.functions.length, 3)
  const { create } = await import(pathToFileURL(join(out, "index.mjs")))
  const api = create(wasm)
  assert.equal(api.sum_bytes(Uint8Array.of(255, 1)), 256n)
  api.dispose()
  assert.match(await run(process.execPath, ["demo.mjs"], app), /0 bridge allocations/)
  assert.match(await cli(app, "build", "--check"), /Verified/)
  const original = await readFile(join(app, "lib.blood"), "utf8")
  await writeFile(join(app, "lib.blood"), original.replace("* dt", "* dt * 2.0"))
  await assert.rejects(build(app, { out, check: true }), /module.wasm/)
  assert.ok(wasm.equals(await readFile(join(out, "module.wasm"))))
  const raw = await build(app, { out: join(app, "raw"), typesOnly: true })
  assert.deepEqual((await readdir(raw.out)).sort(), ["bloodwire.json", "raw.d.mts"])
  assert.match(await readFile(join(raw.out, "raw.d.mts"), "utf8"), /state_ptr: number, state_len: number, dt: number/)
  const compiled = await compile(app, { stateVersion: "2" })
  assert.equal(compiled.abi.stateVersion, "2")
  assert.throws(() => create(compiled.wasm), /stateVersion/)
  await writeFile(join(app, "lib.blood"), "not a Blood program\n")
  await assert.rejects(build(app, { out }), /lib.blood|Blood/)
  assert.ok(wasm.equals(await readFile(join(out, "module.wasm"))))
}))

test("a workspace build resolves the package name and isolates sibling exports", () => usingTemp(async root => {
  const members = ["alpha", "beta"]
  await writeFile(join(root, "workspace.blood"), 'Workspace { members: ["packages/alpha", "packages/beta"] }\n')
  for (const member of members) {
    const dir = join(root, "packages", member)
    await mkdir(join(dir, "src"), { recursive: true })
    await writeFile(join(dir, "package.blood"), `Package {
      name: "lib-${member}"
      src: "src"
      version: "0.1.0"
      ffi: Ffi { symbols: ["${member}_scaled"] }
    }\n`)
    await writeFile(join(dir, "src/main.blood"), `namespace ${member}
@export("${member}_scaled")
pub fn scaled(x: f32) -> f32 { x * 2.0 }\n`)
  }
  const { out } = await build(join(root, "packages/alpha/src/main.blood"), { out: join(root, "generated") })
  const { load } = await import(pathToFileURL(join(out, "index.mjs")))
  const api = await load()
  assert.equal(api.alpha_scaled(15), 30)
  assert.equal(api.beta_scaled, undefined)
  api.dispose()
}))

test("a name that conflicts with the checked runtime still works in raw mode", () => usingTemp(async root => {
  await writeFile(join(root, "lib.blood"), 'namespace example\n@export("dispose") pub fn close() -> u32 { 42 }\n')
  await writeFile(join(root, "package.blood"), 'Package { name: "example", version: "0.1.0", ffi: Ffi { symbols: ["dispose"] } }\n')
  await assert.rejects(compile(root), /types-only/)
  const raw = await compile(root, { typesOnly: true })
  assert.deepEqual(raw.binary.functions.dispose.results, ["i32"])
}))

test("the checked-in boundary fixture still describes Blood's current output", async () => {
  const compiled = await compile("test/fixtures/boundary")
  const generated = new WebAssembly.Module(compiled.wasm)
  assert.deepEqual(WebAssembly.Module.exports(generated), WebAssembly.Module.exports(new WebAssembly.Module(fixture())))
  assert.equal(compiled.abi.functions.find(f => f.name === "advance").params[0].kind, "ref")
  assert.equal(compiled.abi.functions.find(f => f.name === "scale_in_place").params[0].mutable, true)
})

test("native, Wasm and JS agree on scalars, mutable arrays and records", async () => {
  const result = await compare("examples/starter")
  assert.equal(result.cases, 3)
  assert.equal(result.ticks, 611)
})

test("comparison reports a divergence at its first field and tick", () => usingTemp(async dir => {
  const vectors = join(dir, "compare.mjs")
  await writeFile(vectors, `export default [{
    fn: "step", args: [Float32Array.of(0, 2), 0.5], repeat: 5,
    js(s, dt) { s[0] += s[0] === 2 ? 2 : dt * s[1] }
  }]`)
  await assert.rejects(compare("examples/starter", { vectors, compare: ["wasm", "js"] }), /step.state\[0\].*tick 3/)
  await writeFile(join(dir, "boundary.mjs"), `export default [
    { fn: "bump", args: [Uint32Array.of(42)], repeat: 10, js(x) { x[0]++ } },
    { fn: "ping", args: [], js() { return 65535 } },
    { fn: "echo_u64", args: [18446744073709551615n], js(x) { return x } },
    { fn: "echo_bool", args: [false], js(x) { return x } },
    { fn: "copy_f64", args: [new Float64Array(0),new Float64Array(0)], js() {} },
  ]`)
  const result = await compare("test/fixtures/boundary", { vectors: join(dir, "boundary.mjs") })
  assert.equal(result.ticks, 14)
}))
