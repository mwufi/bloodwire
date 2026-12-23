import { arrays } from "../runtime/scalars.mjs"

export const target = "wasm32-unknown-unknown"
export const supported = "0.0.19"
const cTypes = {
  i8: "int8_t", u8: "uint8_t", i16: "int16_t", u16: "uint16_t",
  i32: "int32_t", u32: "uint32_t", i64: "int64_t", u64: "uint64_t",
  f32: "float", f64: "double", bool: "bool", void: "void",
}
const bloodTypes = new Map(Object.entries(cTypes).map(([blood, c]) => [c, blood]))
const runtime = {
  __wasm_call_ctors: [[], []],
  __blood_last_trap_ptr: [[], ["i32"]],
  blood_alloc: [["i32", "i32"], ["i32"]],
  blood_free: [["i32", "i32"], []],
}
const reserved = new Set([
  ...Object.keys(runtime), "then", "default", "__proto__", "constructor", "prototype",
  "buffer", "struct", "shared", "swap", "stats", "frame", "dispose", "terminate", "memory",
])
const roundUp = (value, alignment) => Math.ceil(value / alignment) * alignment

function unsupported(what) {
  throw new Error(`Unsupported Blood ABI for ${what}. Use --types-only with your own loader.`)
}

function parseRecords(header) {
  const records = new Map()
  const blocks = /typedef struct (\w+) \{([^{}]*)\} \1;/g
  for (const [, cname, body] of header.matchAll(blocks)) {
    const fields = []
    let size = 0, align = 1
    for (const field of body.split(";").map(s => s.trim()).filter(Boolean)) {
      const match = /^(\w+) (\w+)$/.exec(field)
      const type = bloodTypes.get(match?.[1])
      if (!type || type === "void" || ["then", "__proto__", "dispose", "at", "length", "constructor"].includes(match[2])) {
        unsupported(`${cname}.${field}`)
      }
      const width = arrays[type].BYTES_PER_ELEMENT
      size = roundUp(size, width)
      align = Math.max(align, width)
      fields.push({ name: match[2], type, offset: size })
      size += width
    }
    size = roundUp(size, align)
    if (!size || !header.includes(`sizeof(${cname}) == ${size},`) || !header.includes(`alignof(${cname}) == ${align},`)) {
      throw new Error(`Record layout disagrees with the compiler for ${cname}`)
    }
    records.set(cname, { size, align, fields })
  }
  return records
}

function wasmType(type) {
  if (type === "i64" || type === "u64") return "i64"
  return (type === "f32" || type === "f64") ? type : "i32"
}

function checkSignature(binary, name, params, results) {
  const actual = binary.functions[name]
  const show = (a, r) => `(${a.join(", ")}) -> ${r.join(", ") || "void"}`
  if (!actual) throw new Error(`Missing Wasm function ${name}`)
  if (show(params, results) !== show(actual.params, actual.results)) {
    throw new Error(`Wasm signature mismatch for ${name}. Expected ${show(params, results)}, found ${show(actual.params, actual.results)}`)
  }
}

function parseParam(text, records, used) {
  const match = /^(mut )?(\w+): (?:\[(\w+)\]|(\w+))$/.exec(text)
  if (!match) unsupported(text)
  const [, mut, name, element, scalar] = match
  const type = element ?? scalar
  const kind = element ? "slice" : mut ? "ref" : "value"
  let native = cTypes[type]
  if (!Object.hasOwn(arrays, type)) {
    const matches = [...records.keys()].filter(key => key.endsWith("_" + type))
    if (kind === "value" || matches.length !== 1 || reserved.has(type)) unsupported(text)
    native = matches[0]
    used.set(type, { name: type, ...records.get(native) })
  }
  const param = { name, type, kind, mutable: Boolean(mut) }
  if (kind === "value") return [param, `${native} ${name}`, [wasmType(type)]]
  if (kind === "ref") return [param, `${native} *${name}`, ["i32"]]
  return [param, `${mut ? "" : "const "}${native} *${name}_ptr, size_t ${name}_len`, ["i32", "i32"]]
}

// Raw integers alone do not tell us whether two arguments are a slice.
// Require agreement between Blood's own signature, its emitted C declaration
// (including constness) and the actual function type in the binary.
export function deriveABI({ declarations, header, binary, compiler, stateVersion = "1" }) {
  const records = parseRecords(header)
  const used = new Map()
  if (binary.memories.join() !== "memory") throw new Error("Expected one exported Wasm memory named memory")
  for (const [name, [params, results]] of Object.entries(runtime)) {
    if (name.startsWith("__") && !binary.functions[name]) continue
    checkSignature(binary, name, params, results)
  }
  const functions = []
  const lines = header.split(/\r?\n/).filter(line => /^extern .*;$/.test(line))
  for (const line of lines) {
    const name = /^extern \w+ (\w+)\(/.exec(line)?.[1]
    if (!name || reserved.has(name)) unsupported(name || line)
    const decl = declarations.get(name)
    if (!decl) throw new Error(`Missing unambiguous @export("${name}") source signature for ${line}`)
    const sig = /^pub fn \w+\(([^()]*)\)(?: -> (\w+))?$/.exec(decl)
    if (!sig) unsupported(decl)
    const result = sig[2] ?? "void"
    if (result !== "void" && !Object.hasOwn(arrays, result)) unsupported(decl)
    const triples = sig[1] ? sig[1].split(/,\s*/).map(s => parseParam(s, records, used)) : []
    const args = triples.map(t => t[1]).join(", ") || "void"
    const expected = `extern ${cTypes[result]} ${name}(${args});`
    if (line !== expected) throw new Error(`C header mismatch for ${name}. Expected ${expected} Found ${line}`)
    checkSignature(binary, name, triples.flatMap(t => t[2]), result === "void" ? [] : [wasmType(result)])
    functions.push({ name, params: triples.map(t => t[0]), result })
  }
  const names = new Set(functions.map(f => f.name))
  for (const name of Object.keys(binary.functions)) {
    if (!Object.hasOwn(runtime, name) && !names.has(name)) throw new Error(`Undeclared Wasm export ${name}`)
  }
  if (!functions.length) throw new Error("No @export functions found. Check package.blood and your public function attributes.")
  if (!String(stateVersion).trim()) throw new Error("The state version cannot be blank")
  return { format: 1, compiler, target, stateVersion: String(stateVersion), records: [...used.values()], functions }
}
