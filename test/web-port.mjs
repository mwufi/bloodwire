// Exercise the Web Worker entry point in an isolated JS realm. This port
// implements the browser message contract on top of Node's structured clone.
import { parentPort, workerData } from "node:worker_threads"
globalThis.self = {
  postMessage: (message, transfer) => parentPort.postMessage(message, transfer),
  addEventListener(type, callback) {
    if (type === "message") parentPort.on("message", data => callback({ data }))
  },
}
await import(workerData)
