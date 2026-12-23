import { webgl, webgpu } from "../test/gpu-check.mjs"

const args = process.argv.slice(2)
if (!args.length || args.includes("webgpu")) {
  const { create, globals } = await import("webgpu")
  await webgpu(create([]), globals)
  console.log("WebGPU uploads matched the readback before and after a swap.")
}
if (!args.length || args.includes("webgl")) {
  const { default: { createWebGLRenderingContext } } = await import("node-gles-webgl2")
  const gl = createWebGLRenderingContext({
    width: 64, height: 64, majorVersion: 3, minorVersion: 0, webGLCompatibility: true,
  })
  webgl(gl)
  console.log("WebGL uploads matched the readback before and after a swap.")
}
