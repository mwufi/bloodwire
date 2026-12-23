// Run with the directory of bindings that you built from a local checkout.
// See docs/compatibility.md for the exact source versions and linker setup.
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const encode = text => new TextEncoder().encode(text)

async function firstBlood(api) {
  const out = new Uint32Array(5)
  for (const text of ["", "hello world\n", "a\tb\r\nc", "🩸 世界", "aa bb ".repeat(30000)]) {
    const data = encode(text)
    const result = await api.first_metrics(data, out)
    const ascii = data.filter(c => c < 128).length
    assert.equal(typeof result, "bigint")
    assert.deepEqual([...out], [
      data.length,
      text ? text.split("\n").length : 0,
      text.match(/[^\t-\r ]+/g)?.length ?? 0,
      ascii,
      data.length - ascii,
    ])
  }
}

async function ichor(api) {
  const data = encode('const answer = 6 * 7; console.log("computed", answer);')
  const size = await api.ichor_inspect(data, 0, new Uint8Array(0))
  const out = await api.buffer.u8(size)
  const read = async n => {
    assert.ok(n <= out.length)
    const view = out.view ?? await out.read()
    return JSON.parse(new TextDecoder().decode(view.subarray(0, n)))
  }
  const { errors, tree } = await read(await api.ichor_inspect(data, 0, out))
  assert.deepEqual(errors, [])
  assert.equal(tree.body[0].declarations[0].init.operator, "*")

  const session = await api.ichor_start(data, 0, Date.now(), 0, 1)
  assert.equal(typeof session, "bigint")
  assert.notEqual(session, 0n)
  let status = -1
  for (let i = 0; status === -1 && i < 100; i++) {
    status = await api.ichor_advance(session, 10000, Date.now())
  }
  assert.equal(status, -2)
  const messages = await read(await api.ichor_output(session, out))
  assert.deepEqual(messages[0].parts, [["plain", "computed "], ["number", "42"]])
}

const [project, bindings] = process.argv.slice(2)
const check = new Map([["first-blood", firstBlood], ["ichor", ichor]]).get(project)
if (!check || !bindings) throw new Error("Usage: node examples/real-projects.mjs <first-blood|ichor> <bindings directory>")
const { load, worker } = await import(pathToFileURL(resolve(bindings, "index.mjs")))
for (const open of [load, worker]) {
  const api = await open()
  try {
    await check(api)
    console.log(`${project} · ${open.name} passed`)
  } finally {
    if (open === worker) await api.terminate()
    else api.dispose()
  }
}
