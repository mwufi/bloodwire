// Optional integration checks. These require native graphics drivers.
import { strict as assert } from "node:assert"
import { create, writeGPU, writeGL } from "../runtime/index.mjs"
import { moduleFor } from "./helpers.mjs"

export async function webgpu(gpu, { GPUBufferUsage, GPUMapMode }) {
  const adapter = await gpu.requestAdapter()
  if (!adapter) throw new Error("No WebGPU adapter")
  const device = await adapter.requestDevice()
  const source = create(moduleFor("boundary"))
  const handle = source.buffer.f32(3)
  try {
    const target = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST })
    const readback = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    for (const scale of [2, 3]) {
      handle.view.set([1, -2, 3])
      source.scale_in_place(handle, scale)
      assert.equal(writeGPU(device.queue, target, handle, 4), 12)
      const encoder = device.createCommandEncoder()
      encoder.copyBufferToBuffer(target, 0, readback, 0, 16)
      device.queue.submit([encoder.finish()])
      await readback.mapAsync(GPUMapMode.READ)
      assert.deepEqual([...new Float32Array(readback.getMappedRange())], [0, scale, -2 * scale, 3 * scale])
      readback.unmap()
      source.swap(moduleFor("boundary"))
    }
    target.destroy()
    readback.destroy()
  } finally {
    source.dispose()
    device.destroy()
  }
}

export function webgl(gl) {
  const source = create(moduleFor("boundary"))
  const handle = source.buffer.f32(3)
  const target = gl.createBuffer()
  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, target)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(4), gl.DYNAMIC_DRAW)
    for (const scale of [2, 3]) {
      handle.view.set([1, -2, 3])
      source.scale_in_place(handle, scale)
      assert.equal(writeGL(gl, gl.ARRAY_BUFFER, handle, 4), 12)
      const readback = new Float32Array(4)
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, readback)
      assert.equal(gl.getError(), gl.NO_ERROR)
      assert.deepEqual([...readback], [0, scale, -2 * scale, 3 * scale])
      source.swap(moduleFor("boundary"))
    }
  } finally {
    source.dispose()
    gl.deleteBuffer(target)
  }
}
