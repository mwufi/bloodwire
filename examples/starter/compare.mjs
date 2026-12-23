export default [
  {
    fn: "step", args: [Float32Array.of(0, 6, 2, -4), 1 / 60], repeat: 600,
    js(state, dt) {
      for (let i = 0; i + 1 < state.length; i += 2) {
        state[i] += Math.fround(state[i + 1] * dt)
      }
    },
  },
  {
    fn: "move_players",
    args: [[{ x: 0, speed: 2, health: 10 }, { x: 3, speed: -1, health: 0 }], 0.5],
    repeat: 10,
    js(players, dt) {
      for (const p of players) if (p.health > 0) p.x += p.speed * dt
    },
  },
  {
    fn: "sum_bytes", args: [Uint8Array.of(0, 255, 1)],
    js(values) {
      return values.reduce((sum, value) => sum + BigInt(value), 0n)
    },
  },
]
