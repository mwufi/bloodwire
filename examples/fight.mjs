// These slots belong to the game. Bloodwire only manages the underlying floats.
export const slot = {
  x: 0, z: 1, hp: 3, boss: 5, strike: 10, castCooldown: 13, seals: 19, boon: 23,
  won: 33, lost: 34, spawn: 40, dx: 46, dz: 47,
}
export const dt = 1 / 60
const S = slot

export function play(api, state, slash = true) {
  const s = state.view ?? state
  const n = s[S.seals], attack = n === 3
  const x = attack ? 0 : s[S.spawn + n * 2]
  const z = attack ? -6 : s[S.spawn + n * 2 + 1]
  const walk = api.approach(state, x, z, Number(attack), n) < 0
  const next = state.view ?? state
  const buttons = (attack ? (slash ? 3 : 2) : 0) | (attack && !next[S.boon] ? 32 : 0) | (next[S.hp] < 64 ? 8 : 0)
  api.step(state, dt, walk ? next[S.dx] : 0, walk ? next[S.dz] : 0, buttons)
}

export function finish(api, state, tick = 0) {
  while (tick < 3600) {
    const s = state.view ?? state
    if (s[S.won] || s[S.lost]) return { tick, hp: s[S.hp], won: Boolean(s[S.won]) }
    play(api, state)
    tick++
  }
  throw new Error("Battle took too long")
}
