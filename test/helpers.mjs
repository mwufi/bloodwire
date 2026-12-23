import { readFileSync } from "node:fs"

export function fixture(name = "boundary") {
  const folder = name.startsWith("arena") ? "../examples" : "./fixtures"
  return readFileSync(new URL(`${folder}/${name}.wasm`, import.meta.url))
}
export const moduleFor = name => new WebAssembly.Module(fixture(name))

export function untag(bytes) {
  // The fixture builder appends exactly one ABI section to Blood's output.
  let start = 8, offset = 8
  while (offset < bytes.length) {
    start = offset++
    let size = 0, shift = 0, b
    do {
      b = bytes[offset++]
      size += (b & 127) * 2 ** shift
      shift += 7
    } while (b & 128)
    offset += size
  }
  if (bytes[start] !== 0 || offset !== bytes.length) throw new Error("Missing final custom section")
  return bytes.subarray(0, start)
}
