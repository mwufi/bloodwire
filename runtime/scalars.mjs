// These constructors describe elements. Blood's allocator always takes bytes.
export const arrays = Object.freeze({
  i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array,
  i32: Int32Array, u32: Uint32Array, i64: BigInt64Array, u64: BigUint64Array,
  f32: Float32Array, f64: Float64Array, bool: Uint8Array,
})
export const scalarType = type => type === "bool" ? "boolean"
  : type === "i64" || type === "u64" ? "bigint" : type === "void" ? "void" : "number"

const bounds = {
  i8: [-128, 127], u8: [0, 255], i16: [-32768, 32767], u16: [0, 65535],
  i32: [-2147483648, 2147483647], u32: [0, 4294967295],
  i64: [-(1n << 63n), (1n << 63n) - 1n], u64: [0n, (1n << 64n) - 1n],
}

export function input(type, value, label) {
  if (type === "bool" && typeof value === "boolean") return Number(value)
  if ((type === "f32" || type === "f64") && typeof value === "number") return value
  const range = bounds[type]
  if (range && (typeof range[0] === "bigint" ? typeof value === "bigint" : Number.isInteger(value))
      && value >= range[0] && value <= range[1]) return value
  throw new TypeError(`${label} needs a ${type} (${scalarType(type)}) within range`)
}

export function output(type, value) {
  switch (type) {
    case "u64": return BigInt.asUintN(64, value)
    case "u32": return value >>> 0
    case "u16": return value & 65535
    case "u8": return value & 255
    case "i8": return value << 24 >> 24
    case "i16": return value << 16 >> 16
    case "bool": return value !== 0
    default: return value
  }
}

export function byteSize(length, stride) {
  if (!Number.isSafeInteger(length) || length < 0 || length > Math.floor(0xffff_ffff / stride)) {
    throw new RangeError("Length must fit in wasm32 memory")
  }
  return length * stride
}

export function validBools(view, name) {
  for (let i = 0; i < view.length; i++) {
    if (view[i] > 1) throw new RangeError(`${name}[${i}] must be 0 or 1`)
  }
}

export function shared(view) {
  return typeof SharedArrayBuffer !== "undefined" && view.buffer instanceof SharedArrayBuffer
}

export function checkArray(value, param, allowShared = false) {
  const T = arrays[param.type]
  if (!(value instanceof T)) throw new TypeError(`${param.name} needs a ${T.name}`)
  if (shared(value) && allowShared) {
    if (value.buffer.growable) throw new TypeError(`${param.name} needs a fixed SharedArrayBuffer`)
  } else if (!(value.buffer instanceof ArrayBuffer) || value.buffer.resizable) {
    throw new TypeError(`${param.name} needs a fixed, unshared ArrayBuffer`)
  }
  // Reading a detached view's length silently gives zero in some engines.
  if (value.buffer.byteLength === 0) new DataView(value.buffer)
  if (param.kind === "ref" && value.length !== 1) {
    throw new RangeError(`${param.name} is a reference and needs exactly one element`)
  }
  if (param.type === "bool") validBools(value, param.name)
}

export function disjoint(ranges, owner, start, length, param) {
  if (!length) return
  const end = start + length
  for (const other of ranges) {
    if (owner === other.owner && (param.mutable || other.param.mutable)
      && start < other.end && other.start < end) {
      throw new TypeError(`${param.name} and ${other.param.name} overlap. Mutable arguments need exclusive access.`)
    }
  }
  ranges.push({ owner, start, end, param })
}
