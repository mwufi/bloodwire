import { test } from "node:test"
import assert from "node:assert/strict"
import { inspectWasm, tagModule } from "../src/wasm.mjs"
import { deriveABI } from "../src/abi.mjs"
import { rawTypes } from "../src/declarations.mjs"
import { readABI } from "../runtime/index.mjs"
import { fixture, untag, moduleFor } from "./helpers.mjs"

const bytes = untag(fixture("starter"))
const declarations = new Map([
  ["step", "pub fn step(mut state: [f32], dt: f32)"],
  ["move_players", "pub fn advance(mut players: [Player], dt: f32)"],
  ["sum_bytes", "pub fn sum(values: [u8]) -> u64"],
])
const header = `typedef struct motion_Player {
    float x;
    float speed;
    uint32_t health;
} motion_Player;
static_assert(sizeof(motion_Player) == 12, "size mismatch");
static_assert(alignof(motion_Player) == 4, "alignment mismatch");
extern void move_players(motion_Player *players_ptr, size_t players_len, float dt);
extern void step(float *state_ptr, size_t state_len, float dt);
extern uint64_t sum_bytes(const uint8_t *values_ptr, size_t values_len);`
const source = { compiler: "0.0.19", binary: inspectWasm(bytes), declarations, header }

test("source, C header and binary types match a real Blood module", () => {
  const abi = deriveABI(source)
  assert.deepEqual(abi, readABI(moduleFor("starter")))
  assert.deepEqual(tagModule(bytes, abi), fixture("starter"))
  assert.deepEqual(source.binary.functions.step.params, ["i32", "i32", "f32"])
  assert.deepEqual(source.binary.functions.sum_bytes.results, ["i64"])
  const raw = rawTypes(source)
  assert.match(raw, /"step"\(state_ptr: number, state_len: number, dt: number\): void/)
  assert.match(raw, /"sum_bytes"\(values_ptr: number, values_len: number\): bigint/)
  assert.throws(() => inspectWasm(fixture()), /already tagged/)
  assert.throws(() => inspectWasm(bytes.subarray(0, 11)), WebAssembly.CompileError)
})

test("rejects stale headers, wrong signedness and length pairs without slice semantics", () => {
  for (const changed of [header.replace("const ", ""), header.replace("uint8_t", "int8_t"), header.replace("state_len", "size")]) {
    assert.throws(() => deriveABI({ ...source, header: changed }), /C header mismatch/)
  }
  assert.throws(() => deriveABI({ ...source, header: header.replace("== 12", "== 16") }), /layout/)
  assert.throws(() => deriveABI({ ...source, declarations: new Map() }), /source signature/)
  const pointer = new Map(declarations)
  pointer.set("sum_bytes", "pub fn sum(ptr: std.ffi.Ptr<u8>, len: std.ffi.CSize) -> u64")
  assert.throws(() => deriveABI({ ...source, declarations: pointer }), /types-only/)
  const integers = new Map(declarations)
  integers.set("sum_bytes", "pub fn sum(ptr: u32, len: u32) -> u64")
  assert.throws(() => deriveABI({ ...source, declarations: integers }), /header mismatch/)
})

test("an export cannot replace the worker's shared buffer factory", () => {
  const conflict = header.replace("void step(", "void shared(")
  assert.throws(() => deriveABI({ ...source, header: conflict }), /shared.*--types-only/)
})

test("checks actual machine types even for equal-arity functions", () => {
  const binary = structuredClone(source.binary)
  binary.functions.step = structuredClone(binary.functions.step)
  binary.functions.step.params[2] = "i32"
  assert.throws(() => deriveABI({ ...source, binary }), /signature mismatch for step/)
  binary.functions.step.params[2] = "f32"
  binary.functions.sum_bytes.results[0] = "f64"
  assert.throws(() => deriveABI({ ...source, binary }), /signature mismatch for sum_bytes/)
  binary.functions.sum_bytes.results[0] = "i64"
  binary.functions.extra = { params: [], results: [] }
  assert.throws(() => deriveABI({ ...source, binary }), /Undeclared/)
  delete binary.functions.extra
  delete binary.functions.blood_alloc
  assert.throws(() => deriveABI({ ...source, binary }), /blood_alloc/)
})

test("raw mode accounts for imported functions when resolving export indices", () => {
  // (import "m" "f" (func (param i32))) (func (export "x") (result i64) i64.const 1)
  const bytes = Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    1, 9, 2, 0x60, 1, 0x7f, 0, 0x60, 0, 1, 0x7e,
    2, 7, 1, 1, 109, 1, 102, 0, 0,
    3, 2, 1, 1, 7, 5, 1, 1, 120, 0, 1,
    10, 6, 1, 4, 0, 0x42, 1, 11,
  ])
  assert.throws(() => inspectWasm(bytes), /Host imports \(m.f\)/)
  const binary = inspectWasm(bytes, { raw: true })
  assert.deepEqual(binary.functions.x, { params: [], results: ["i64"] })
  assert.match(rawTypes({ binary, header: "" }), /"x"\(\): bigint/)
})
