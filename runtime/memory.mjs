import { arrays, byteSize, input, output, validBools } from "./scalars.mjs"

const handles = new WeakMap()
const memories = new WeakSet()
export const observe = Symbol.for("bloodwire.buffer.observe.v1")
export const handleOf = value => handles.get(value)
export const isWasmBuffer = buffer => memories.has(buffer)

export function allocate(exports, bytes) {
  if (!bytes) return 0
  const address = exports.blood_alloc(bytes, 16) >>> 0
  if (!address) throw new RangeError(`Blood could not allocate ${bytes} bytes`)
  if (address % 16 || address + bytes > exports.memory.buffer.byteLength) {
    throw new WebAssembly.RuntimeError("Blood returned an invalid allocation")
  }
  return address
}

export function storage(ctx) {
  const live = new Set()
  const watched = new Set()
  function refresh() {
    if (!watched.size) return
    const memory = ctx.exports.memory.buffer
    for (const item of watched) {
      if (!item.dirty && item.last === memory) continue
      item.last = memory
      item.dirty = false
      for (const update of item.listeners) update()
    }
  }
  const buffer = Object.create(null)
  const struct = Object.create(null)
  const check = item => {
    ctx.check()
    if (!live.has(item)) throw new Error("This Bloodwire handle was disposed")
  }
  function bytesFor(item) {
    check(item)
    const memory = ctx.exports.memory.buffer
    memories.add(memory)
    return new Uint8Array(memory, item.address, item.bytes)
  }
  function reserve(type, length, stride) {
    ctx.check()
    const bytes = byteSize(length, stride)
    const address = ctx.allocate(bytes)
    const item = { type, length, bytes, address, ctx, check: () => check(item) }
    live.add(item)
    ctx.liveBytes += bytes
    // Blood may recycle a block, including a record's padding.
    bytesFor(item).fill(0)
    refresh()
    return item
  }
  function dispose(item) {
    if (!live.delete(item)) return
    watched.delete(item)
    item.listeners?.clear()
    item.last = undefined
    item.invalidate?.()
    ctx.liveBytes -= item.bytes
    ctx.free(item.address, item.bytes)
  }
  function register(handle, item) {
    handles.set(handle, item)
    return Object.freeze(handle)
  }
  for (const [type, T] of Object.entries(arrays)) {
    buffer[type] = length => {
      const item = reserve(type, length, T.BYTES_PER_ELEMENT)
      let view
      item.invalidate = () => { view = undefined }
      const handle = {
        length,
        byteLength: item.bytes,
        [observe](listener) {
          check(item)
          item.last = ctx.exports.memory.buffer
          item.listeners ??= new Set()
          item.listeners.add(listener)
          watched.add(item)
          return () => {
            item.listeners.delete(listener)
            if (!item.listeners.size) {
              watched.delete(item)
              item.last = undefined
            }
          }
        },
        get view() {
          check(item)
          const memory = ctx.exports.memory.buffer
          if (view?.buffer !== memory) {
            memories.add(memory)
            view = new T(memory, item.address, length)
          }
          return view
        },
        dispose: () => dispose(item),
      }
      if (type === "bool") item.validate = () => validBools(handle.view, type)
      return register(handle, item)
    }
  }

  for (const record of ctx.abi.records) {
    const { name, size, fields } = record
    // A block function can leak into the enclosing scope when a bundler
    // emits a classic Worker. A lexical binding also survives name mangling.
    const view = (item, index, single) => {
      check(item)
      if (!Number.isInteger(index) || index < 0 || index >= item.length) {
        throw new RangeError(`${name} record index out of range`)
      }
      const result = {}
      if (single) Object.defineProperty(result, "dispose", { value: () => dispose(item) })
      for (const field of fields) {
        const { type, offset } = field
        const op = arrays[type].name.replace("Array", "")
        const address = () => item.address + index * size + offset
        Object.defineProperty(result, field.name, {
          enumerable: true,
          get() {
            check(item)
            return output(type, ctx.data()["get" + op](address(), true))
          },
          set(v) {
            check(item)
            ctx.data()["set" + op](address(), input(type, v, field.name), true)
          },
        })
      }
      return single ? register(result, item) : Object.freeze(result)
    }
    const make = (initial = {}) => {
      const item = reserve(name, 1, size)
      try {
        const result = view(item, 0, true)
        for (const key of Object.keys(initial)) {
          if (!fields.some(field => field.name === key)) throw new TypeError(`Unknown field ${name}.${key}`)
          result[key] = initial[key]
        }
        return result
      } catch (error) {
        dispose(item)
        throw error
      }
    }
    make.array = length => {
      const item = reserve(name, length, size)
      return register({ length, at: index => view(item, index, false), dispose: () => dispose(item) }, item)
    }
    struct[name] = Object.freeze(make)
  }
  return {
    refresh,
    watching: () => watched.size > 0,
    buffer: Object.freeze(buffer),
    struct: Object.freeze(struct),
    get count() { return live.size },
    release() {
      for (const item of live) dispose(item)
    },
    migrate(next) {
      // Allocation or copying can fail. Do all fallible work on the candidate
      // first, then commit the new pointers together without calling user code.
      const moves = []
      let bytes = 0, allocations = 0
      for (const item of live) {
        const address = allocate(next, item.bytes)
        new Uint8Array(next.memory.buffer, address, item.bytes).set(bytesFor(item))
        moves.push([item, address])
        bytes += item.bytes
        if (item.bytes) allocations++
      }
      for (const [item, address] of moves) {
        item.address = address
        item.invalidate?.()
      }
      return { bytes, allocations }
    },
  }
}
