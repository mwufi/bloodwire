import { compatible, loadModule } from "./module.mjs"
import { arrays, byteSize, checkArray, input, disjoint, shared } from "./scalars.mjs"
import { handleOf, isWasmBuffer } from "./memory.mjs"

const remote = new WeakMap()

async function launch() {
  if (typeof Worker !== "undefined") {
    return new Worker(new URL("./worker-entry.mjs", import.meta.url), { type: "module" })
  }
  const node = "node:worker_threads"
  const { Worker: Thread } = await import(/* @vite-ignore */ node)
  const entry = "./worker-entry.mjs"
  return new Thread(new URL(/* @vite-ignore */ entry, import.meta.url), {
    // This is a standalone ES module. The parent can be a test runner or
    // stdin script with process flags that are invalid on a Worker.
    execArgv: [],
  })
}

function channel(port) {
  const pending = new Map()
  let sequence = 0, closed
  function fail(error) {
    closed = error
    for (const item of pending.values()) item.reject(error)
    pending.clear()
  }
  const receive = ({ id, value, error }) => {
    const item = pending.get(id)
    if (!item) return
    pending.delete(id)
    if (error) {
      const ErrorType = { TypeError, RangeError, RuntimeError: WebAssembly.RuntimeError }[error.name] ?? Error
      item.reject(new ErrorType(error.message))
    } else item.resolve(value)
  }
  if (typeof port.on === "function") {
    port.on("message", receive)
    port.on("error", fail)
    port.on("messageerror", fail)
    port.on("exit", code => fail(new Error(`Bloodwire worker exited with code ${code}`)))
  } else {
    port.addEventListener("message", event => receive(event.data))
    port.addEventListener("error", event => fail(new Error(event.message || "Worker failed to start")))
    port.addEventListener("messageerror", () => fail(new Error("Could not decode worker response")))
  }
  return {
    send(message, transfer = []) {
      return new Promise((resolve, reject) => {
        if (closed) return reject(closed)
        const id = ++sequence
        pending.set(id, { resolve, reject })
        try { port.postMessage({ id, ...message }, transfer) }
        catch (error) {
          pending.delete(id)
          reject(error)
        }
      })
    },
    async terminate() {
      fail(new Error("Bloodwire worker terminated"))
      await port.terminate()
    },
  }
}

export async function worker(source, options = {}) {
  const module = await loadModule(source)
  const abi = compatible(module, options.expected)
  const port = await launch()
  const { send, terminate } = channel(port)
  try {
    await send({ op: "init", module, abi, profile: options.profile ?? false })
  } catch (error) {
    await terminate()
    throw error
  }
  const buffer = Object.create(null), struct = Object.create(null)
  const sharedArrays = Object.create(null)
  function wrap(key, type, length, record) {
    let disposed = false
    function check() {
      if (disposed) throw new Error("Worker handle was disposed")
    }
    const handle = {
      length,
      async read() {
        check()
        return send({ op: "read", key, record })
      },
      async write(value) {
        check()
        if (record) return send({ op: "write", key, record, value })
        checkArray(value, { type, name: type })
        if (value.length !== length) throw new RangeError(`Expected ${length} elements`)
        const copy = new arrays[type](value)
        return send({ op: "write", key, record, value: copy }, [copy.buffer])
      },
      async dispose() {
        if (disposed) return
        disposed = true
        await send({ op: "dispose", key })
      },
    }
    remote.set(handle, { key, port, type, length, check })
    return Object.freeze(handle)
  }
  for (const [name, T] of Object.entries(arrays)) {
    sharedArrays[name] = length => {
      if (typeof SharedArrayBuffer === "undefined") {
        throw new Error("SharedArrayBuffer is unavailable. Browsers need cross-origin isolation.")
      }
      return new T(new SharedArrayBuffer(byteSize(length, T.BYTES_PER_ELEMENT)))
    }
    buffer[name] = async length => {
      byteSize(length, T.BYTES_PER_ELEMENT)
      return wrap(await send({ op: "buffer", name, length }), name, length, false)
    }
  }
  for (const { name } of abi.records) {
    struct[name] = async initial => wrap(await send({ op: "struct", name, initial }), name, 1, true)
  }
  const api = {
    buffer: Object.freeze(buffer), struct: Object.freeze(struct), shared: Object.freeze(sharedArrays), terminate,
    stats: () => send({ op: "stats" }),
    frame: () => send({ op: "frame" }),
    async swap(source) {
      return send({ op: "swap", module: await loadModule(source) })
    },
  }
  const inFlight = new Set()
  for (const fn of abi.functions) {
    api[fn.name] = async (...values) => {
      if (values.length !== fn.params.length) throw new TypeError(`${fn.name} expects ${fn.params.length} arguments`)
      const ranges = [...inFlight], prior = ranges.length
      const transfer = [], mutable = []
      const args = fn.params.map((param, i) => {
        const value = values[i]
        if (param.kind === "value") {
          input(param.type, value, param.name)
          return { value }
        }
        const item = remote.get(value)
        if (item) {
          item.check()
          if (item.port !== port || item.type !== param.type) {
            throw new TypeError(`${param.name} has the wrong worker or type`)
          }
          return { handle: item.key }
        }
        if (handleOf(value) || !Object.hasOwn(arrays, param.type)) {
          throw new TypeError(`${param.name} needs a worker handle`)
        }
        checkArray(value, param, true)
        if (isWasmBuffer(value.buffer)) throw new TypeError("Do not pass borrowed memory to a worker")
        disjoint(ranges, value.buffer, value.byteOffset, value.byteLength, param)
        // A fixed SharedArrayBuffer travels by reference. Blood's exported
        // memory is still private, so the worker copies across that boundary.
        if (shared(value)) return { value }
        // Copy just the logical subarray. The caller keeps its original buffer.
        const copy = new arrays[param.type](value)
        transfer.push(copy.buffer)
        if (param.mutable) mutable.push(i)
        return { value: copy }
      })
      const owned = ranges.slice(prior)
      for (const range of owned) inFlight.add(range)
      try {
        const { result, writes } = await send({ op: "call", name: fn.name, args, mutable }, transfer)
        for (const i of mutable) checkArray(values[i], fn.params[i])
        for (let i = 0; i < mutable.length; i++) values[mutable[i]].set(writes[i])
        return result
      } finally {
        for (const range of owned) inFlight.delete(range)
      }
    }
  }
  return Object.freeze(api)
}
