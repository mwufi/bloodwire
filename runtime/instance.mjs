import { asModule, compatible, instantiate } from "./module.mjs"
import { allocate, storage, handleOf, isWasmBuffer } from "./memory.mjs"
import { arrays, byteSize, checkArray, disjoint, input, output, shared, validBools } from "./scalars.mjs"

function counters() {
  return {
    calls: 0, traps: 0, allocations: 0, frees: 0, bytesIn: 0, bytesOut: 0,
    swaps: 0, migratedBytes: 0, elapsedMs: 0, functions: Object.create(null),
  }
}

function prepare(ctx, fn, args, raw) {
  if (args.length !== fn.params.length) {
    throw new TypeError(`${fn.name} expects ${fn.params.length} arguments, got ${args.length}`)
  }
  const ranges = fn.checkOverlap ? [] : null
  let offset = 0, copies
  for (let i = 0; i < args.length; i++) {
    const param = fn.params[i]
    const value = args[i]
    const { name, kind, type } = param
    if (kind === "value") {
      raw[offset++] = input(type, value, name)
      continue
    }
    const item = handleOf(value)
    if (item) {
      if (item.ctx !== ctx) throw new TypeError(`${name} belongs to another Bloodwire instance`)
      item.check()
      if (type !== item.type) throw new TypeError(`${name} needs a ${type} buffer or record`)
      if (kind === "ref" && item.length !== 1) throw new RangeError(`${name} needs one element`)
      item.validate?.()
      if (ranges) disjoint(ranges, item, 0, item.bytes, param)
      raw[offset++] = item.address
      if (kind === "slice") raw[offset++] = item.length
    } else {
      if (!Object.hasOwn(arrays, type)) throw new TypeError(`${name} needs a ${type} handle`)
      checkArray(value, param, ctx.worker)
      byteSize(value.length, arrays[type].BYTES_PER_ELEMENT)
      if (isWasmBuffer(value.buffer) || value.buffer === ctx.exports.memory.buffer) {
        throw new TypeError(`Pass the Bloodwire handle for ${name}, not its borrowed .view`)
      }
      if (ranges) disjoint(ranges, value.buffer, value.byteOffset, value.byteLength, param)
      copies ??= []
      copies.push({ value, param, bytes: value.byteLength, index: offset++, address: 0 })
      if (kind === "slice") raw[offset++] = value.length
    }
  }
  return copies
}

function invoke(ctx, fn, args, raw) {
  ctx.check()
  const copies = prepare(ctx, fn, args, raw)
  const metrics = ctx.metrics
  const start = ctx.profile ? performance.now() : 0
  try {
    if (copies) for (const copy of copies) {
      copy.address = ctx.allocate(copy.bytes)
      raw[copy.index] = copy.address
      const T = arrays[copy.param.type]
      const target = new T(ctx.exports.memory.buffer, copy.address, copy.value.length)
      target.set(copy.value)
      if (copy.param.type === "bool" && shared(copy.value)) validBools(target, copy.param.name)
      metrics.bytesIn += copy.bytes
    }
    metrics.calls++
    const result = ctx.exports[fn.name](...raw)
    if (ctx.watching()) {
      for (const i of fn.writes) {
        const item = handleOf(args[i])
        if (item?.listeners?.size) item.dirty = true
      }
    }
    // Both the allocator and the export may have grown memory. Reacquire
    // every view only after the call returns normally.
    if (copies) for (const { param, value, address, bytes } of copies) {
      if (!param.mutable) continue
      const T = arrays[param.type]
      T.prototype.set.call(value, new T(ctx.exports.memory.buffer, address, value.length))
      metrics.bytesOut += bytes
    }
    return output(fn.result, result)
  } catch (error) {
    ctx.poison(error)
    throw error
  } finally {
    if (copies) for (const { address, bytes } of copies) ctx.free(address, bytes)
    if (ctx.watching() && ctx.ready()) ctx.refresh()
    if (ctx.profile) {
      const duration = performance.now() - start
      metrics.elapsedMs += duration
      const row = metrics.functions[fn.name] ??= { calls: 0, elapsedMs: 0 }
      row.calls++
      row.elapsedMs += duration
    }
  }
}

function bind(ctx, definition) {
  const { params } = definition
  const writes = params.flatMap((p, i) => p.mutable ? [i] : [])
  const checkOverlap = writes.length > 0 && params.filter(p => p.kind !== "value").length > 1
  const fn = { ...definition, writes, checkOverlap }
  // Only scalars, addresses and lengths are stored here. Reuse the argument
  // slots without keeping references to caller-owned arrays or handles.
  const slots = params.length + params.filter(p => p.kind === "slice").length
  let spare = new Array(slots)
  return (...args) => {
    const raw = spare ?? new Array(slots)
    spare = undefined
    try { return invoke(ctx, fn, args, raw) }
    finally { spare = raw }
  }
}

export function create(source, options = {}) {
  const module = asModule(source)
  const abi = compatible(module, options.expected)
  let status = "ready", data
  const ctx = {
    abi,
    exports: instantiate(module),
    profile: options.profile ?? false,
    worker: options.worker === true,
    metrics: counters(),
    liveBytes: 0,
    ready: () => status === "ready",
    check() {
      if (status !== "ready") throw new Error(`Bloodwire instance is ${status}. Create a fresh instance.`)
    },
    data() {
      const buffer = ctx.exports.memory.buffer
      if (data?.buffer !== buffer) data = new DataView(buffer)
      return data
    },
    poison(error) {
      if (status === "ready" && error instanceof WebAssembly.RuntimeError) {
        ctx.metrics.traps++
        status = "trapped"
      }
    },
    allocate(bytes) {
      try {
        const pointer = allocate(ctx.exports, bytes)
        if (pointer) ctx.metrics.allocations++
        return pointer
      } catch (error) {
        ctx.poison(error)
        throw error
      }
    },
    free(address, bytes) {
      // Once a Wasm instruction trapped the allocator may be inconsistent.
      // Drop that instance as a whole. Never call back into it, even to free.
      if (!address || status !== "ready") return
      try {
        ctx.exports.blood_free(address, bytes)
        ctx.metrics.frees++
      } catch (error) {
        ctx.poison(error)
        throw error
      }
    },
  }
  const store = storage(ctx)
  ctx.refresh = store.refresh
  ctx.watching = store.watching
  const stats = () => ({
    ...ctx.metrics,
    functions: Object.fromEntries(Object.entries(ctx.metrics.functions).map(([k, v]) => [k, { ...v }])),
    status, profile: ctx.profile, liveHandles: store.count, liveBytes: ctx.liveBytes,
    memoryBytes: ctx.exports?.memory.buffer.byteLength ?? 0,
  })
  const api = {
    buffer: store.buffer,
    struct: store.struct,
    stats,
    frame() {
      const snapshot = stats()
      ctx.metrics = counters()
      return snapshot
    },
    swap(source) {
      ctx.check()
      const module = asModule(source)
      compatible(module, abi)
      const next = instantiate(module)
      const { bytes, allocations } = store.migrate(next)
      ctx.exports = next
      data = undefined
      ctx.metrics.swaps++
      ctx.metrics.migratedBytes += bytes
      ctx.metrics.allocations += allocations
      store.refresh()
      return bytes
    },
    dispose() {
      if (status === "disposed") return
      try {
        store.release()
      } finally {
        status = "disposed"
        data = undefined
        ctx.exports = undefined
      }
    },
  }
  for (const fn of abi.functions) api[fn.name] = bind(ctx, fn)
  return Object.freeze(api)
}
