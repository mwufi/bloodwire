import { load } from "./generated/index.mjs"

const sim = await load()
try {
  const player = sim.struct.Player({ speed: 6, health: 100 })
  const state = sim.buffer.f32(2)
  state.view.set([0, 6])
  sim.frame()
  for (let frame = 0; frame < 60; frame++) {
    sim.step(state, 1 / 60)
    sim.move_players(player, 1 / 60)
  }
  console.log(`Player and buffer moved ${player.x.toFixed(2)} and ${state.view[0].toFixed(2)} units.`)
  const stats = sim.stats()
  console.log(`${stats.calls} Blood calls, ${stats.allocations} bridge allocations during the loop.`)
} finally {
  sim.dispose()
}
