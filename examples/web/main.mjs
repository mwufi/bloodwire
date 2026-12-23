import sim from "./flow/lib.blood"
import { inspect } from "bloodwire/runtime"
import { count, makeScene, systems } from "./scene.mjs"

const $ = selector => document.querySelector(selector)
const constants = ["σ 10   ρ 28   β 8/3", "a 0.95   b 0.7   c 0.6", "a 0.2   b 0.2   c 5.7"]
const tabs = [...document.querySelectorAll("[data-id]")]
const canvas = $("canvas")

function start() {
  const view = makeScene(canvas, sim)
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
  let running = !reduced, index = 0
  let previous, report = 0, time = 0, ticks = 0, bytes = 0, frames = 0, owed = 0, panel, raf

  function resize() {
    view.resize(Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight), devicePixelRatio || 1)
  }
  function select(id) {
    index = id
    view.select(id)
    sim.frame()
    time = ticks = bytes = frames = owed = 0
    $("#time").textContent = "—"
    $("#copy").textContent = "0"
    document.documentElement.style.setProperty("--accent", systems[id].accent)
    $("#system").textContent = systems[id].name
    $("#index").textContent = `0${id + 1} / 03`
    $("#constants").textContent = constants[id]
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(Number(tab.dataset.id) === id))
  }
  function play(value) {
    running = value
    $("#play").setAttribute("aria-label", running ? "Pause" : "Play")
  }
  function toggleInspector() {
    if (panel) {
      panel.dispose()
      panel = undefined
    } else panel = inspect(sim, { parent: $("#panel") })
    $("#inspect").setAttribute("aria-pressed", String(Boolean(panel)))
  }
  function key(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
    if (event.code === "Space" && !event.target.closest?.("input,button,a")) {
      event.preventDefault()
      play(!running)
    }
    if (event.code === "KeyR") select(index)
    if (event.code === "KeyI") toggleInspector()
    if (event.code === "Digit1" || event.code === "Digit2" || event.code === "Digit3") select(Number(event.code.at(-1)) - 1)
  }
  function step(now) {
    const delta = previous === undefined ? 0 : Math.min((now - previous) / 1000, 0.067)
    previous = now
    if (running) owed += delta * 60 * Number($("#speed").value)
    const steps = Math.floor(owed)
    owed -= steps
    view.draw(steps, delta)
    const stats = panel ? panel.frame() : sim.frame()
    ticks += steps
    frames++
    bytes += stats.bytesIn + stats.bytesOut
    time += stats.elapsedMs
    if (now - report >= 350) {
      $("#time").textContent = ticks ? (time / ticks).toFixed(2) : "—"
      $("#copy").textContent = Math.round(bytes / frames).toLocaleString("en-US")
      report = now
      time = frames = bytes = ticks = 0
    }
    raf = requestAnimationFrame(step)
  }
  resize()
  $("#count").textContent = count.toLocaleString("en-US")
  $("#play").onclick = () => play(!running)
  $("#reset").onclick = () => select(index)
  $("#inspect").onclick = toggleInspector
  $("#speed").oninput = event => { $("output").textContent = event.target.value + "×" }
  for (const tab of tabs) tab.onclick = () => select(Number(tab.dataset.id))
  window.addEventListener("resize", resize)
  window.addEventListener("keydown", key)
  play(running)
  select(0)
  raf = requestAnimationFrame(step)
  if (import.meta.hot) import.meta.hot.dispose(() => {
    cancelAnimationFrame(raf)
    panel?.dispose()
    view.dispose()
    window.removeEventListener("resize", resize)
    window.removeEventListener("keydown", key)
  })
}

try { start() }
catch (error) {
  $("#error").hidden = false
  $("#error").textContent = `This demo needs WebGL 2 and WebAssembly. ${error.message}`
  console.error(error)
}
