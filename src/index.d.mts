import type { ABI } from "../runtime/index.mjs"
export type { ABI } from "../runtime/index.mjs"

export const version: string
export interface CompilerOptions {
  blood?: string
  stateVersion?: string
}
export interface BuildOptions extends CompilerOptions {
  out?: string
  check?: boolean
  typesOnly?: boolean
}
export interface PackOptions extends CompilerOptions {
  name: string
  version: string
  out?: string
  license?: string
  licenseFile?: string
  readme?: string
}
type Target = "wasm" | "native" | "js"
export interface CompareOptions extends CompilerOptions {
  vectors?: string
  compare?: Target[]
  tolerance?: number
  cc?: string
}
export interface Binary {
  functions: Record<string, { params: string[], results: string[] }>
  memories: string[]
  imports: WebAssembly.ModuleImportDescriptor[]
}
export interface Compilation {
  root: string
  header: string
  compiler: string
  binary: Binary
  abi: ABI | null
  wasm: Uint8Array<ArrayBuffer>
}
export function inspectWasm(bytes: Uint8Array<ArrayBuffer>, options?: {raw?: boolean}): Binary
export function compile(path: string, options?: CompilerOptions & {typesOnly?: boolean}): Promise<Compilation>
export function build(path: string, options?: BuildOptions): Promise<{
  out: string, changed: boolean, abi: ABI | null, files: string[]
}>
export function pack(path: string, options: PackOptions): Promise<{path: string, size: number}>
export function compare(path: string, options?: CompareOptions): Promise<{
  cases: number, ticks: number, targets: Target[]
}>
