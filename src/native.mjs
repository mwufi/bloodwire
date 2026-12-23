import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { endianness } from "node:os"
import { buildBinary, run, usingTemp } from "./compiler.mjs"
import { arrays, input, output } from "../runtime/scalars.mjs"

const native = {
  i8: "int8_t", i16: "int16_t", i32: "int32_t", i64: "int64_t",
  u8: "uint8_t", u16: "uint16_t", u32: "uint32_t", u64: "uint64_t",
  bool: "bool", f32: "float", f64: "double",
}
const bytes = view => new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
function element(type, value) {
  return new arrays[type]([input(type, value, type)])
}
function encode({ type, kind }, value, record) {
  if (kind === "value") return bytes(element(type, value))
  if (!record) return bytes(value)
  const data = new Uint8Array(record.size * value.length)
  for (const [i, row] of value.entries()) {
    for (const field of record.fields) {
      data.set(bytes(element(field.type, row[field.name])), i * record.size + field.offset)
    }
  }
  return data
}

function scalar(type, data, offset = 0) {
  const T = arrays[type]
  const copy = data.slice(offset, offset + T.BYTES_PER_ELEMENT)
  return output(type, new T(copy.buffer)[0])
}
function decoder(bytes, plan) {
  let offset = 0
  const take = n => {
    offset += n
    if (offset > bytes.length) throw new Error("Short native test output")
    return bytes.subarray(offset - n, offset)
  }
  return index => {
    const { result, writes } = plan[index]
    const value = result === "void" ? undefined : scalar(result, take(arrays[result].BYTES_PER_ELEMENT))
    const changed = writes.map(({ record, type, size }) => {
      const data = take(size)
      if (!record) return new arrays[type](data.slice().buffer)
      return Array.from({ length: size / record.size }, (_, i) =>
        Object.fromEntries(record.fields.map(field =>
          [field.name, scalar(field.type, data, record.size * i + field.offset)])))
    })
    return { result: value, changed }
  }
}

// Compile against Blood's native C header. Test data travels as binary so
// signed zero, integer widths and bigints survive the round trip.
export async function nativeRunner(build, cases, options) {
  if (endianness() !== "LE" || !["linux", "darwin"].includes(process.platform)) {
    throw new Error("Native comparison needs little-endian Linux or macOS with a C compiler")
  }
  const bin = options.blood ?? process.env.BLOOD_BIN ?? "blood"
  return usingTemp(async dir => {
    const { file, header } = await buildBinary(bin, build.root, dir, true)
    const types = { ...native }
    const data = [], plan = []
    const c = [`#include "native.h"
#include <stdio.h>
#include <stdlib.h>
#include <stddef.h>
int main(void) {
  if (blood_thread_enter() != 0) return 2;
  FILE *in = fopen("inputs.bin", "rb"), *out = fopen("results.bin", "wb");
  if (!in || !out) return 3;`]
    for (const record of build.abi.records) {
      const cname = new RegExp("typedef struct (\\w+_" + record.name + ") \\{").exec(header)?.[1]
      if (!cname) throw new Error(`Missing native record ${record.name}`)
      types[record.name] = cname
      c.push(`_Static_assert(sizeof(${cname}) == ${record.size}, "Record size mismatch");`)
      for (const field of record.fields) {
        c.push(`_Static_assert(offsetof(${cname}, ${field.name}) == ${field.offset}, "Bad ${field.name} offset");`)
      }
    }
    for (const { fn, args, repeat } of cases) {
      const prototype = build.header.split(/\r?\n/).find(line => line.startsWith("extern ") && line.includes(` ${fn.name}(`))
      if (!prototype || !header.includes(prototype)) throw new Error(`Native and Wasm headers disagree on ${fn.name}`)
      const params = [], after = [], cleanup = [], writes = []
      c.push("{")
      for (const [i, p] of fn.params.entries()) {
        const record = build.abi.records.find(r => r.name === p.type)
        const inputBytes = encode(p, args[i], record)
        const n = inputBytes.length, name = "arg" + i, type = types[p.type]
        data.push(inputBytes)
        if (p.kind === "value") {
          c.push(`${type} ${name};`)
        } else {
          c.push(`${type} *${name} = calloc(${args[i].length || 1}, sizeof(${type})); if (!${name}) return 4;`)
          cleanup.push(`free(${name});`)
        }
        c.push(`if (fread(${p.kind === "value" ? "&" : ""}${name}, 1, ${n}, in) != ${n}) return 5;`)
        params.push(name)
        if (p.kind === "slice") params.push(args[i].length)
        if (p.mutable) {
          after.push(`if (fwrite(${name}, 1, ${n}, out) != ${n}) return 6;`)
          writes.push({ type: p.type, record, size: n })
        }
      }
      const prefix = fn.result === "void" ? "" : types[fn.result] + " result = "
      c.push(`for (int tick = 1; tick <= ${repeat}; tick++) {
        ${prefix}${fn.name}(${params.join(", ")});
        if (blood_cdylib_last_trap() || blood_last_trap_code()) {
          fprintf(stderr, "${fn.name} trapped on tick %d\\n", tick);
          return 7;
        }`)
      if (prefix) c.push("if (fwrite(&result, sizeof(result), 1, out) != 1) return 8;")
      c.push(...after, "}", ...cleanup, "}")
      plan.push({ result: fn.result, writes })
    }
    c.push("blood_thread_leave(); fclose(in); return fclose(out); }")
    await writeFile(join(dir, "inputs.bin"), Buffer.concat(data))
    await writeFile(join(dir, "compare.c"), c.join("\n"))
    const cc = options.cc ?? process.env.CC ?? "cc"
    await run(cc, ["-std=c11", "-O1", "compare.c", file, "-Wl,-rpath," + dir, "-o", "compare"], dir)
    await run(join(dir, "compare"), [], dir)
    return decoder(new Uint8Array(await readFile(join(dir, "results.bin"))), plan)
  })
}
