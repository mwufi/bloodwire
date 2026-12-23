const sectionName = "bloodwire.abi.v1"

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

export function asModule(source) {
  if (source instanceof WebAssembly.Module) return source
  return new WebAssembly.Module(source)
}

export function readABI(module) {
  const sections = WebAssembly.Module.customSections(module, sectionName)
  if (sections.length !== 1) throw new Error("Expected a module built by Bloodwire with one ABI section")
  const abi = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(sections[0]))
  if (abi.format !== 1 || abi.target !== "wasm32-unknown-unknown") {
    throw new Error("Unsupported Bloodwire module format or target")
  }
  return freeze(abi)
}

export function compatible(module, expected) {
  const found = readABI(module)
  if (expected && JSON.stringify(expected) !== JSON.stringify(found)) {
    const key = Object.keys(expected).find(k => JSON.stringify(found[k]) !== JSON.stringify(expected[k]))
    throw new Error(`Incompatible Bloodwire module (${key ?? "ABI"} changed). Rebuild the bindings and restart the instance.`)
  }
  if (WebAssembly.Module.imports(module).length) throw new Error("Unexpected WebAssembly imports")
  return found
}

export async function loadModule(source) {
  if (source instanceof WebAssembly.Module) return source
  if (source instanceof URL && source.protocol === "file:") {
    const fs = "node:fs/promises"
    const { readFile } = await import(/* @vite-ignore */ fs)
    return WebAssembly.compile(await readFile(source))
  }
  if (source instanceof URL || typeof source === "string") source = await fetch(source)
  if (typeof Response !== "undefined" && source instanceof Response) {
    if (!source.ok) throw new Error(`Could not load Wasm (${source.status}) ${source.url}`)
    if (source.headers.get("content-type")?.split(";")[0] === "application/wasm") {
      return WebAssembly.compileStreaming(source)
    }
    source = await source.arrayBuffer()
  }
  return WebAssembly.compile(source)
}

export function instantiate(module) {
  const e = new WebAssembly.Instance(module).exports
  e.__wasm_call_ctors?.()
  return e
}
