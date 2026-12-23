const bytes = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KiB"
  : (n / 1048576).toFixed(1) + " MiB"

// Explicit frame boundaries keep this in sync with the host's animation loop.
// There are no global listeners, timers or DOM work at import time.
export function inspect(api, {
  parent = document.body, title = "Bloodwire", interval = 180,
  copyLimit = 1024 * 1024, growthFrames = 60, onWarning,
} = {}) {
  const doc = parent.ownerDocument
  const host = doc.createElement("aside")
  host.setAttribute("aria-label", title)
  const root = host.attachShadow({ mode: "open" })
  const style = doc.createElement("style")
  style.textContent = `
    :host{position:fixed;right:16px;bottom:16px;z-index:10000;pointer-events:none;
      display:block;width:238px;background:#121119ef;box-shadow:0 5px 28px #0005;
      color:#e4e0ea;border:1px solid #ffffff26;border-radius:12px;font:12px/1.6 ui-monospace,monospace}
    section{padding:12px 15px}header,div{display:flex;justify-content:space-between;gap:8px}
    header{align-items:center;margin-bottom:8px;color:#ff967f;font-weight:700}
    span{color:#aba5b7}b{font-weight:500;font-variant-numeric:tabular-nums}
    small{display:block;border-top:1px solid #ffffff24;padding-top:8px;margin-top:8px;color:#d5c7e2}
    svg{display:block;height:32px;width:100%;margin:4px 0 8px}
  `
  const body = doc.createElement("section")
  const headline = doc.createElement("header")
  headline.textContent = title
  const status = doc.createElement("b")
  headline.append(status)
  body.append(headline)
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("viewBox", "0 0 200 32")
  const line = doc.createElementNS(svg.namespaceURI, "polyline")
  line.setAttribute("stroke", "#ff967f")
  line.setAttribute("stroke-width", "1.5")
  line.setAttribute("fill", "none")
  svg.append(line)
  body.append(svg)
  function row(label) {
    const div = doc.createElement("div")
    const key = doc.createElement("span")
    const value = doc.createElement("b")
    key.textContent = label
    div.append(key, value)
    body.append(div)
    return value
  }
  const calls = row("Calls / frame")
  const alloc = row("Alloc / free")
  const copy = row("Copy in / out")
  const live = row("Live buffers")
  const memory = row("Wasm memory")
  const detail = doc.createElement("small")
  body.append(detail)
  const warning = doc.createElement("small")
  warning.style.color = "#ffce7a"
  warning.setAttribute("role", "status")
  warning.style.display = "none"
  body.append(warning)
  root.append(style, body)
  parent.append(host)
  const samples = []
  let previous = -Infinity, lastCount = 0, growing = 0, lastWarning = ""
  function render(stats, now) {
    samples.push(stats.profile ? stats.elapsedMs : stats.calls)
    if (samples.length > 60) samples.shift()
    growing = stats.liveHandles > lastCount ? growing + 1 : 0
    lastCount = stats.liveHandles
    const messages = []
    if (stats.bytesIn + stats.bytesOut > copyLimit) {
      messages.push("Heavy copying. Try a persistent buffer.")
    }
    if (growing >= growthFrames) messages.push("Live handles keep growing. Check dispose() calls.")
    const text = messages.join(" ")
    const changed = text !== lastWarning
    lastWarning = text
    if (changed && text) onWarning?.(text, stats)
    if (!changed && now - previous < interval && stats.status === "ready") return
    previous = now
    status.textContent = stats.status === "ready" && stats.profile ? stats.elapsedMs.toFixed(2) + " ms" : stats.status
    calls.textContent = String(stats.calls)
    alloc.textContent = stats.allocations + " / " + stats.frees
    copy.textContent = bytes(stats.bytesIn) + " / " + bytes(stats.bytesOut)
    live.textContent = stats.liveHandles + " · " + bytes(stats.liveBytes)
    memory.textContent = bytes(stats.memoryBytes)
    warning.style.display = text ? "block" : "none"
    warning.textContent = text
    const max = Math.max(0.001, ...samples)
    line.setAttribute("points", samples.map((n, i) => `${i * 200 / 59},${31 - n * 29 / max}`).join(" "))
    const top = Object.entries(stats.functions).sort((a, b) => b[1].elapsedMs - a[1].elapsedMs)[0]
    detail.textContent = top ? `${top[0]} · ${top[1].calls} calls · ${top[1].elapsedMs.toFixed(3)} ms`
      : stats.profile ? "Waiting for calls" : "Enable profile for timings"
  }
  render(api.stats(), performance.now())
  return {
    element: host,
    frame() {
      const stats = api.frame()
      render(stats, performance.now())
      return stats
    },
    dispose() { host.remove() },
  }
}
