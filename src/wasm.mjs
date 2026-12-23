// V8's JavaScript API exposes the names of exports but not their signatures.
// Let the engine validate the whole binary first. Then read only the wasm32
// sections that map function export indices to numeric function types.
const valueTypes = new Map([[0x7f, "i32"], [0x7e, "i64"], [0x7d, "f32"], [0x7c, "f64"]])
const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })
export const sectionName = "bloodwire.abi.v1"

class Reader {
  constructor(bytes) {
    this.bytes = bytes
    this.pos = 0
  }
  take(n) {
    const start = this.pos
    this.pos += n
    if (this.pos > this.bytes.length) throw new Error("Truncated WebAssembly section")
    return this.bytes.subarray(start, this.pos)
  }
  byte() {
    return this.take(1)[0]
  }
  uint() {
    let result = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const b = this.byte()
      result += (b & 127) * 2 ** shift
      if (!(b & 128) && result <= 0xffff_ffff) return result
    }
    throw new Error("Invalid unsigned LEB128 integer")
  }
  name() {
    return decoder.decode(this.take(this.uint()))
  }
  list(next) {
    const n = this.uint()
    const items = []
    for (let i = 0; i < n; i++) items.push(next())
    return items
  }
  type() {
    const tag = this.byte()
    // Internal functions can use SIMD. Only numeric exports are callable here.
    if (tag === 0x7b) return "v128"
    if (!valueTypes.has(tag)) throw new Error(`Unsupported Wasm type 0x${tag.toString(16)}`)
    return valueTypes.get(tag)
  }
}

export function inspectWasm(bytes, { raw = false } = {}) {
  const module = new WebAssembly.Module(bytes)
  const imports = WebAssembly.Module.imports(module)
  if (!raw && imports.length) {
    const names = imports.map(i => i.module + "." + i.name).join(", ")
    throw new Error(`Host imports (${names}) require your own loader. Use --types-only.`)
  }
  if (WebAssembly.Module.customSections(module, sectionName).length) {
    throw new Error("Expected the original Blood build, got an already tagged module")
  }
  const r = new Reader(bytes)
  r.take(8)
  let types = []
  const indices = []
  let exports = []
  while (r.pos < bytes.length) {
    const id = r.byte()
    const s = new Reader(r.take(r.uint()))
    if (id === 1) {
      types = s.list(() => {
        if (s.byte() !== 0x60) throw new Error("Only plain Wasm function types are supported")
        return { params: s.list(() => s.type()), results: s.list(() => s.type()) }
      })
    } else if (id === 2) {
      s.list(() => {
        s.name()
        s.name()
        if (s.byte() !== 0) throw new Error("Only function imports are supported in raw mode")
        indices.push(s.uint())
      })
    } else if (id === 3) {
      s.list(() => indices.push(s.uint()))
    } else if (id === 7) {
      exports = s.list(() => ({ name: s.name(), kind: s.byte(), index: s.uint() }))
    }
  }
  const functions = Object.create(null)
  const memories = []
  for (const { name, kind, index } of exports) {
    if (kind === 2) {
      memories.push(name)
      continue
    }
    if (kind !== 0) throw new Error(`Unsupported Wasm export kind for ${name}`)
    const sig = types[indices[index]]
    if (!sig || [...sig.params, ...sig.results].includes("v128")) {
      throw new Error(`Unsupported Wasm signature for ${name}`)
    }
    functions[name] = sig
  }
  return { functions, memories, imports }
}

function uint(n) {
  const result = []
  do {
    const part = n & 127
    n >>>= 7
    result.push(part | (n ? 128 : 0))
  } while (n)
  return Uint8Array.from(result)
}

// Carry signedness, record layouts and mutability into precompiled Modules.
// This is a compatibility marker for trusted builds, not a signature.
export function tagModule(bytes, abi) {
  const name = encoder.encode(sectionName)
  const payload = Buffer.concat([uint(name.length), name, encoder.encode(JSON.stringify(abi))])
  return Buffer.concat([bytes, Uint8Array.of(0), uint(payload.length), payload])
}
