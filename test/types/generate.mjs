import { mkdir, writeFile } from "node:fs/promises"
import { readABI } from "../../runtime/index.mjs"
import { declarations } from "../../src/declarations.mjs"
import { inspectWasm } from "../../src/wasm.mjs"
import { emit, render } from "../../src/output.mjs"
import { fixture, moduleFor, untag } from "../helpers.mjs"
import { fileURLToPath } from "node:url"

const abi = readABI(moduleFor())
const wasm = fixture()
const binary = inspectWasm(untag(wasm))
const result = { abi, wasm, binary, header: "", compiler: abi.compiler }
const path = name => fileURLToPath(new URL(name, import.meta.url))
await emit(path("./generated"), await render(result))
await mkdir(path("./imports"), { recursive: true })
await writeFile(path("./imports/lib.d.blood.ts"), declarations(abi, true))
