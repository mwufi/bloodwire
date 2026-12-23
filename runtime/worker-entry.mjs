import { create } from "./instance.mjs"

function protocol(send) {
  const resources = new Map()
  let api, next = 0
  const resource = key => {
    const handle = resources.get(key)
    if (!handle) throw new Error("Unknown or disposed worker handle")
    return handle
  }
  function execute(msg, transfer) {
    const { op, key, name } = msg
    switch (op) {
      case "init":
        api = create(msg.module, { profile: msg.profile, expected: msg.abi, worker: true })
        return
      case "call": {
        const args = msg.args.map(arg => "handle" in arg ? resource(arg.handle) : arg.value)
        const result = api[name](...args)
        const writes = msg.mutable.map(i => args[i])
        for (const value of writes) transfer.push(value.buffer)
        return { result, writes }
      }
      case "buffer":
      case "struct": {
        const handle = op === "buffer" ? api.buffer[name](msg.length) : api.struct[name](msg.initial)
        resources.set(++next, handle)
        return next
      }
      case "read": {
        const handle = resource(key)
        if (msg.record) return { ...handle }
        const copy = handle.view.slice()
        transfer.push(copy.buffer)
        return copy
      }
      case "write": {
        const handle = resource(key)
        if (!msg.record) return handle.view.set(msg.value)
        const keys = Object.keys(msg.value)
        for (const field of keys) {
          if (!Object.prototype.propertyIsEnumerable.call(handle, field)) {
            throw new TypeError(`Unknown record field ${field}`)
          }
        }
        const original = { ...handle }
        try { Object.assign(handle, msg.value) }
        catch (error) { Object.assign(handle, original); throw error }
        return
      }
      case "dispose":
        resource(key).dispose()
        resources.delete(key)
        return
      case "swap": return api.swap(msg.module)
      case "stats": return api.stats()
      case "frame": return api.frame()
      default: throw new Error(`Unknown worker operation ${op}`)
    }
  }
  return msg => {
    const transfer = []
    try {
      const value = execute(msg, transfer)
      send({ id: msg.id, value }, transfer)
    } catch (error) {
      send({ id: msg.id, error: { name: error.name, message: error.message } }, [])
    }
  }
}

async function start() {
  if (typeof self !== "undefined" && typeof self.postMessage === "function") {
    const receive = protocol((value, transfer) => self.postMessage(value, transfer))
    self.addEventListener("message", event => receive(event.data))
  } else {
    const node = "node:worker_threads"
    const { parentPort } = await import(/* @vite-ignore */ node)
    parentPort.on("message", protocol((value, transfer) => parentPort.postMessage(value, transfer)))
  }
}
start()
