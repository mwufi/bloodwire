import { execFile } from "node:child_process"
import { readFile, stat, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve, dirname, relative } from "node:path"
import { promisify } from "node:util"
import { deriveABI, supported, target } from "./abi.mjs"
import { inspectWasm, tagModule } from "./wasm.mjs"

const exec = promisify(execFile)
export async function run(file, args, cwd) {
  try {
    const result = await exec(file, args, {
      cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    })
    return result.stdout
  } catch (cause) {
    if (cause.code === "ENOENT") {
      const hint = file === "blood" ? ` Install Blood ${supported} or set BLOOD_BIN.` : ""
      throw new Error(`Could not run ${file}.${hint}`, { cause })
    }
    const details = [cause.stderr, cause.stdout].filter(Boolean).join("\n").trim()
    throw new Error(`${file} ${args[0]} failed in ${cwd}\n${details || cause.message}`, { cause })
  }
}

export async function packageRoot(path) {
  let dir = resolve(path)
  if (!(await stat(dir)).isDirectory()) dir = dirname(dir)
  for (;;) {
    const file = join(dir, "package.blood")
    if (await stat(file).catch(() => false)) return dir
    if (dirname(dir) === dir) throw new Error(`No package.blood found for ${path}`)
    dir = dirname(dir)
  }
}

export async function bloodVersion(bin, cwd) {
  const version = (await run(bin, ["--version"], cwd)).trim()
  if (!new RegExp("^blood " + supported.replaceAll(".", "\\.") + "(?: |$)").test(version)) {
    throw new Error(`Expected Blood ${supported}. Found ${version}. Set BLOOD_BIN to the supported compiler.`)
  }
  return supported
}

export function compilerBin(options) {
  const name = options.blood ?? process.env.BLOOD_BIN ?? "blood"
  return name.includes("/") ? resolve(name) : name
}

async function workspaceMember(bin, root) {
  let parent = root
  while (!await stat(join(parent, "workspace.blood")).catch(() => false)) {
    if (dirname(parent) === parent) return { target: ".", scope: [] }
    parent = dirname(parent)
  }
  // A manifest can name several dependencies before the package itself.
  // Let Blood resolve each candidate and verify the member directory.
  const manifest = await readFile(join(root, "package.blood"), "utf8")
  for (const [, name] of manifest.matchAll(/\bname\s*:\s*"([A-Za-z0-9_][A-Za-z0-9_.-]*)"/g)) {
    const info = await run(bin, ["pkg", "info", name, "--json"], root).catch(() => null)
    if (!info) continue
    const { source } = JSON.parse(info)
    if (source?.kind !== "workspace" || resolve(parent, source.path) !== root) continue
    const dir = relative(parent, root)
    return { target: name, scope: dir ? ["--in", dir] : [] }
  }
  throw new Error(`Blood could not resolve ${root} as a member of ${parent}/workspace.blood`)
}

export async function signatures(bin, root, scope) {
  const query = async (...args) => JSON.parse(await run(bin, [...args, "--json"], root))
  const { sigs, skipped } = await query("map", "--sig", ...scope, "--limit", "100000")
  if (skipped) throw new Error(`blood map skipped ${skipped} declarations`)
  const items = sigs.filter(s => s.kind === "fn" && s.visibility === "pub")
  const candidates = new Map(items.map(s => [s.name, s.sig]))
  const result = new Map()
  for (let i = 0; i < items.length; i += 100) {
    const batch = items.slice(i, i + 100)
    const shown = await query("show", ...batch.map(s => s.name))
    for (const { name, text } of shown.items ?? [shown]) {
      const head = text.split(/\bpub\s+fn\b/, 1)[0]
      const matches = [...head.matchAll(/(?:^|\s)@export\(\s*"([A-Za-z_]\w*)"\s*\)/g)]
      if (!matches.length) continue
      const alias = matches[0][1]
      if (matches.length !== 1 || result.has(alias)) throw new Error(`Ambiguous export ${alias}`)
      result.set(alias, candidates.get(name))
    }
  }
  return result
}

export async function buildBinary(bin, root, dir, native = false) {
  const member = await workspaceMember(bin, root)
  const file = join(dir, native ? (process.platform === "darwin" ? "libapp.dylib" : "libapp.so") : "module.wasm")
  const header = join(dir, native ? "native.h" : "module.h")
  const flags = native ? [] : ["--target", target]
  await run(bin, ["build", member.target, ...flags, "--emit", "cdylib", "--emit-header", header, "-o", file], root)
  return { file, header: await readFile(header, "utf8"), scope: member.scope }
}

export async function usingTemp(fn) {
  const temp = await mkdtemp(join(tmpdir(), "bloodwire-"))
  try {
    return await fn(temp)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function compile(source, options = {}) {
  const root = await packageRoot(source)
  const bin = compilerBin(options)
  const compiler = await bloodVersion(bin, root)
  return usingTemp(async dir => {
    const { file, header, scope } = await buildBinary(bin, root, dir)
    const bytes = await readFile(file)
    const binary = inspectWasm(bytes, { raw: options.typesOnly })
    const common = { binary, compiler, root, header }
    if (options.typesOnly) return { ...common, abi: null, wasm: bytes }
    const declarations = await signatures(bin, root, scope)
    const abi = deriveABI({ declarations, header, binary, compiler, stateVersion: options.stateVersion })
    return { ...common, abi, wasm: tagModule(bytes, abi) }
  })
}
