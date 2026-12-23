import { observe } from "./memory.mjs"

// Each upload reads the current view. A borrowed TypedArray can detach during
// allocation, or keep pointing at a retired instance after a hot reload.
function offset(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Expected a non-negative byte offset")
}

export function writeGPU(queue, destination, source, byteOffset = 0) {
  offset(byteOffset)
  const view = source.view
  if (byteOffset % 4 || view.byteLength % 4) {
    throw new RangeError("WebGPU needs a byte offset and length divisible by four")
  }
  if (view.byteLength) queue.writeBuffer(destination, byteOffset, view)
  return view.byteLength
}

export function writeGL(gl, target, source, byteOffset = 0) {
  offset(byteOffset)
  const view = source.view
  if (view.byteLength) gl.bufferSubData(target, byteOffset, view)
  return view.byteLength
}

export function threeAttribute(THREE, source, itemSize, normalized = false) {
  const array = source.view
  if (!Number.isSafeInteger(itemSize) || itemSize < 1 || array.length % itemSize) {
    throw new RangeError("itemSize must divide the element count")
  }
  if (array instanceof BigUint64Array || array instanceof BigInt64Array || array instanceof Float64Array) {
    throw new TypeError("Use a 32-bit or smaller vertex format")
  }
  const attribute = new THREE.BufferAttribute(array, itemSize, normalized)
  if (THREE.DynamicDrawUsage !== undefined) attribute.setUsage(THREE.DynamicDrawUsage)
  const link = {
    attribute,
    update(start = 0, count = source.length - start) {
      const next = source.view
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count)
          || start < 0 || count < 0 || start + count > next.length) {
        throw new RangeError("Attribute update range is outside the buffer")
      }
      if (attribute.array !== next || (start === 0 && count === next.length)) {
        attribute.array = next
        attribute.clearUpdateRanges()
      } else if (count) {
        attribute.addUpdateRange(start, count)
      }
      if (count) attribute.needsUpdate = true
      return attribute
    },
  }
  link.dispose = source[observe](() => link.update())
  return link
}
