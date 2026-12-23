import { strict as assert } from "node:assert"
import { test } from "node:test"
import { JSDOM } from "jsdom"
import * as THREE from "three"
import { create, threeAttribute, writeGPU, writeGL, inspect } from "../runtime/index.mjs"
import { moduleFor } from "./helpers.mjs"

const mod = moduleFor("boundary")

test("inspector flags copy spikes and sustained handle growth without flooding the host", () => {
  const dom = new JSDOM("<body></body>")
  const api = create(mod)
  const warnings = []
  const panel = inspect(api, {
    parent: dom.window.document.body, copyLimit: 12, growthFrames: 3,
    onWarning: message => warnings.push(message),
  })
  for (let i = 0; i < 2; i++) {
    api.scale_in_place(new Float32Array(2), 2)
    panel.frame()
  }
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /persistent buffer/)
  for (let i = 0; i < 4; i++) {
    api.buffer.f32(2)
    panel.frame()
  }
  assert.equal(warnings.length, 2)
  assert.match(warnings[1], /dispose/)
  api.dispose()
  panel.dispose()
  dom.window.close()
})

test("Three.js keeps its BufferAttribute across memory growth and hot swaps", () => {
  const api = create(mod)
  const positions = api.buffer.f32(6)
  positions.view.set([1, 2, 3, 4, 5, 6])
  const link = threeAttribute(THREE, positions, 3)
  const mesh = new THREE.BufferGeometry()
  mesh.setAttribute("position", link.attribute)
  assert.equal(link.attribute.usage, THREE.DynamicDrawUsage)
  assert.equal(link.attribute.count, 2)
  api.scale_in_place(positions, 2)
  assert.equal(link.attribute.version, 1)
  link.update(0, 3)
  assert.equal(link.attribute.version, 2)
  assert.deepEqual(link.attribute.updateRanges, [{ start: 0, count: 3 }])
  assert.equal(link.attribute.getY(0), 4)
  const old = link.attribute.array
  api.buffer.u8(api.stats().memoryBytes * 2)
  assert.equal(old.byteLength, 0)
  assert.equal(link.attribute.array, positions.view)
  assert.equal(link.attribute.updateRanges.length, 0)
  api.swap(mod)
  api.scale_in_place(positions, 2)
  assert.equal(mesh.getAttribute("position"), link.attribute)
  assert.equal(link.attribute.array, positions.view)
  assert.equal(link.attribute.getZ(1), 24)
  assert.throws(() => threeAttribute(THREE, positions, 5), RangeError)
  assert.throws(() => threeAttribute(THREE, api.buffer.f64(3), 3), TypeError)
  assert.throws(() => link.update(3, 4), RangeError)
  const version = link.attribute.version
  link.dispose()
  api.scale_in_place(positions, 3)
  assert.equal(link.attribute.version, version)
  mesh.dispose()
  api.dispose()
  assert.throws(() => link.update(), /disposed/)
})

test("graphics adapters pass the active view and enforce byte offsets", () => {
  const api = create(mod)
  const x = api.buffer.f32(3)
  const dest = {}
  const writes = []
  const queue = { writeBuffer: (...args) => writes.push(args) }
  const gl = { bufferSubData: (...args) => writes.push(args) }
  assert.equal(writeGL(gl, 34962, x, 12), 12)
  assert.deepEqual(writes[0], [34962, 12, x.view])
  api.swap(mod)
  assert.equal(writeGPU(queue, dest, x, 4), 12)
  assert.equal(writes[1][2], x.view)
  assert.notEqual(writes[0][2], writes[1][2])
  assert.throws(() => writeGPU(queue, dest, x, 2), /four/)
  assert.throws(() => writeGPU(queue, dest, api.buffer.u8(1)), /four/)
  assert.throws(() => writeGL(gl, 34962, x, -1), /offset/)
  assert.equal(writeGPU(queue, dest, api.buffer.u8(0)), 0)
  assert.equal(writes.length, 2)
  api.dispose()
})

test("inspector isolates its DOM, snapshots counters and resets the frame", () => {
  const dom = new JSDOM("<body><main></main></body>")
  const api = create(mod, { profile: true })
  const parent = dom.window.document.querySelector("main")
  const panel = inspect(api, { parent, title: "<Battle>", interval: 0 })
  assert.equal(parent.firstChild, panel.element)
  const state = api.buffer.f32(8)
  api.scale_in_place(state, 0.1)
  api.scale_in_place(state, 0.1)
  const metrics = panel.frame()
  assert.equal(metrics.calls, 2)
  assert.equal(metrics.functions.scale_in_place.calls, 2)
  assert.ok(metrics.elapsedMs >= 0)
  assert.equal(metrics.liveBytes, 32)
  const text = panel.element.shadowRoot.querySelector("section").textContent
  assert.match(text, /<Battle>/)
  assert.match(text, /scale_in_place/)
  assert.match(text, /32 B/)
  assert.equal(api.stats().calls, 0)
  assert.equal(api.stats().liveBytes, 32)
  state.dispose()
  assert.equal(panel.frame().liveBytes, 0)
  panel.dispose()
  assert.equal(parent.childNodes.length, 0)
  api.dispose()
  dom.window.close()
})
