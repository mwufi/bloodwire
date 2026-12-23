import type { Plugin } from "vite"
import type { CompilerOptions } from "./index.mjs"
export interface ViteOptions extends CompilerOptions {
  allow?: string[]
  types?: boolean
  profile?: boolean
  inline?: boolean
}
export function bloodwire(options?: ViteOptions): Plugin
export default bloodwire
