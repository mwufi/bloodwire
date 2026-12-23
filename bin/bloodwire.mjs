#!/usr/bin/env node
import { constants } from "node:fs"
import { copyFile, mkdir, readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { build, compile, compare, pack, version } from "../src/index.mjs"
import { usingTemp } from "../src/compiler.mjs"
import { create, readABI } from "../runtime/index.mjs"

const help = `Bloodwire ${version} · JavaScript bindings for Blood 0.0.19

  bloodwire init [dir]                 Create a small simulation in a new directory
  bloodwire doctor                     Compile and run a smoke test
  bloodwire build [pkg] [-o dir]       Write a standalone package to ./generated
    --types-only                       Generate raw Wasm declarations only
    --check                            Fail on drift without writing output
    --state-version 2                  Mark an incompatible state change
  bloodwire inspect [pkg|file.wasm]    Print the checked ABI as JSON
  bloodwire test [pkg]                 Compare the cases in <pkg>/compare.mjs
    --compare native,wasm,js           Choose wasm and one or both references
    --vectors file.mjs                 Use a different test module
    --tolerance 0                      Absolute numerical tolerance
  bloodwire pack [pkg] --name NAME --version 1.0.0 [-o dir]
    --license MIT --license-file FILE  Include the author's distribution license
    --readme FILE                      Supply a custom package README

Source commands accept --blood PATH or BLOOD_BIN. Paths are relative to
the working directory. Pack writes an npm tarball and never publishes it.`

async function init(out) {
  await mkdir(out)
  for (const name of ["package.blood", "lib.blood", "compare.mjs", "demo.mjs"]) {
    await copyFile(new URL("../examples/starter/" + name, import.meta.url), join(out, name), constants.COPYFILE_EXCL)
  }
}

async function main([command, ...args]) {
  if (!command || ["help", "-h", "--help"].includes(command) || args.includes("--help")) {
    return console.log(help)
  }
  if (["-V", "--version"].includes(command)) return console.log(version)
  const commands = {
    init: [],
    doctor: ["blood"],
    build: ["blood", "out", "types-only", "check", "state-version"],
    inspect: ["blood", "state-version"],
    test: ["blood", "compare", "vectors", "tolerance", "cc"],
    pack: ["blood", "out", "name", "version", "readme", "license", "license-file", "state-version"],
  }
  if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command ${command}. Run bloodwire --help.`)
  const options = Object.fromEntries(commands[command].map(key => [key, {
    type: ["check", "types-only"].includes(key) ? "boolean" : "string",
    ...(key === "out" ? { short: "o" } : {}),
  }]))
  const { positionals, values: v } = parseArgs({ args, options, allowPositionals: true })
  if (positionals.length > (command === "doctor" ? 0 : 1)) throw new Error("Too many positional arguments")
  const source = positionals[0] ?? "."
  const base = { blood: v.blood, out: v.out, stateVersion: v["state-version"] }
  switch (command) {
    case "init": {
      const out = resolve(positionals[0] ?? "motion")
      await init(out)
      console.log(`Created ${out}\nIn that directory, run bloodwire build and then node demo.mjs.`)
      break
    }
    case "doctor": {
      await usingTemp(async dir => {
        const src = join(dir, "motion")
        await init(src)
        const { compiler, wasm } = await compile(src, base)
        const api = create(wasm)
        const sum = api.sum_bytes(Uint8Array.of(1, 255))
        api.dispose()
        if (sum !== 256n) throw new Error("Unexpected Wasm result")
        console.log(`Blood ${compiler} compiled and ran on Node ${process.version}.`)
      })
      break
    }
    case "build": {
      const result = await build(source, { ...base, typesOnly: v["types-only"], check: v.check })
      const mode = result.abi ? `${result.abi.functions.length} exports` : "raw declarations"
      console.log(`${result.changed ? "Generated" : "Verified"} ${mode} in ${result.out}`)
      break
    }
    case "inspect": {
      const abi = source.endsWith(".wasm") ? readABI(new WebAssembly.Module(await readFile(source)))
        : (await compile(source, base)).abi
      console.log(JSON.stringify(abi, null, 2))
      break
    }
    case "test": {
      const result = await compare(source, {
        ...base, compare: v.compare?.split(","), vectors: v.vectors, cc: v.cc,
        tolerance: v.tolerance === undefined ? undefined : Number(v.tolerance),
      })
      console.log(`${result.cases} cases and ${result.ticks} calls matched across ${result.targets.join(", ")}.`)
      break
    }
    case "pack": {
      const result = await pack(source, {
        ...base, name: v.name, version: v.version, readme: v.readme,
        license: v.license, licenseFile: v["license-file"],
      })
      console.log(`Packed ${result.path} (${result.size} bytes)`)
    }
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error("bloodwire: " + error.message)
  process.exitCode = 1
})
