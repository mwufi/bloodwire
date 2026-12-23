import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { inspect } from "node:util"
import { compile } from "./compiler.mjs"
import { nativeRunner } from "./native.mjs"
import { create } from "../runtime/instance.mjs"
import { arrays, checkArray, input, output } from "../runtime/scalars.mjs"

function number(type, value, label) {
  return output(type, type === "f32" ? Math.fround(input(type, value, label)) : input(type, value, label))
}

function prepare(abi, item, js) {
  const fn = abi.functions.find(f => f.name === item.fn)
  if (!fn || !Array.isArray(item.args) || item.args.length !== fn.params.length) {
    throw new Error(`Unknown function or wrong argument count for ${item.fn}`)
  }
  if (js && typeof item.js !== "function") throw new Error(`Missing js reference for ${item.fn}`)
  const repeat = item.repeat ?? 1
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 1_000_000) throw new RangeError("repeat must be 1–1000000")
  const args = fn.params.map((p, i) => {
    const value = item.args[i]
    if (p.kind === "value") return number(p.type, value, p.name)
    const record = abi.records.find(r => r.name === p.type)
    if (!record) {
      checkArray(value, p)
      return new arrays[p.type](value)
    }
    if (!Array.isArray(value) || (p.kind === "ref" && value.length !== 1)) {
      throw new TypeError(`Expected an array of ${p.type} objects`)
    }
    return value.map(row => {
      if (Object.keys(row).some(k => !record.fields.some(f => f.name === k))) {
        throw new TypeError(`Unexpected field in ${p.type}`)
      }
      return Object.fromEntries(record.fields.map(({ name, type }) => [name, number(type, row[name], name)]))
    })
  })
  return { fn, args, repeat, reference: item.js }
}

function stepper(api, item, wasm) {
  const { fn, reference } = item
  const args = structuredClone(item.args)
  const records = []
  if (wasm) {
    for (const [i, value] of args.entries()) {
      if (!Array.isArray(value)) continue
      const handle = api.struct[fn.params[i].type].array(value.length)
      for (const [j, row] of value.entries()) Object.assign(handle.at(j), row)
      args[i] = handle
      records.push(handle)
    }
  }
  return {
    step() {
      const result = (wasm ? api[fn.name] : reference)(...args)
      const changed = []
      for (const [i, param] of fn.params.entries()) {
        if (!param.mutable) continue
        const v = args[i]
        changed.push(wasm && records.includes(v)
          ? Array.from({ length: v.length }, (_, j) => ({ ...v.at(j) })) : v)
      }
      return { result, changed }
    },
    dispose() {
      for (const record of records) record.dispose()
    },
  }
}

function differs(a, b, path, tolerance) {
  if (Object.is(a, b)) return
  if (typeof a === "number" && typeof b === "number" && Number.isFinite(a) && Number.isFinite(b)
    && Math.abs(a - b) <= tolerance) return
  if (a && b && typeof a === "object" && typeof b === "object") {
    if (Array.isArray(a) || ArrayBuffer.isView(a)) {
      if (a.length === b.length) {
        for (let i = 0; i < a.length; i++) {
          const diff = differs(a[i], b[i], path + "[" + i + "]", tolerance)
          if (diff) return diff
        }
        return
      }
    } else {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const diff = differs(a[key], b[key], path + "." + key, tolerance)
        if (diff) return diff
      }
      return
    }
  }
  return { path, a, b }
}

export async function compare(path, options = {}) {
  const targets = options.compare ?? ["native", "wasm", "js"]
  if (!targets.includes("wasm") || (!targets.includes("native") && !targets.includes("js"))
    || targets.some(t => !["native", "wasm", "js"].includes(t))) {
    throw new Error("Compare wasm with native, js or both")
  }
  const tolerance = options.tolerance ?? 0
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error("Expected a finite non-negative tolerance")
  const build = await compile(path, { ...options, typesOnly: false })
  const module = resolve(options.vectors ?? join(build.root, "compare.mjs"))
  const vectors = (await import(pathToFileURL(module))).default
  if (!Array.isArray(vectors) || !vectors.length) throw new Error(`${module} must export a nonempty default array`)
  const js = targets.includes("js")
  const cases = vectors.map(v => prepare(build.abi, v, js))
  const native = targets.includes("native") ? await nativeRunner(build, cases, options) : null
  const api = create(build.wasm)
  let ticks = 0
  try {
    for (const [i, item] of cases.entries()) {
      const wasm = stepper(api, item, true)
      const ref = js && stepper(api, item, false)
      const names = item.fn.params.filter(p => p.mutable).map(p => p.name)
      for (let tick = 1; tick <= item.repeat; tick++) {
        const value = wasm.step()
        const verify = (label, other) => {
          const diff = differs(value, other, item.fn.name, tolerance)
          if (diff) {
            const field = diff.path.replace(/\.changed\[(\d+)\]/, (_, j) => "." + names[j])
            throw new Error(`${field} differs in case ${i + 1}, tick ${tick}. Wasm returned ${inspect(diff.a)}, ${label} returned ${inspect(diff.b)}.`)
          }
        }
        if (native) verify("native", native(i))
        if (ref) verify("js", ref.step())
        ticks++
      }
      wasm.dispose()
    }
  } finally {
    api.dispose()
  }
  return { cases: cases.length, ticks, targets }
}
