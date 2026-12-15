/**
 * 自我對弈與平衡模擬共用的種子亂數。
 * BENCH_TURN_CAP 是兩邊的安全回合上限：打滿仍未分勝負就記為平手。
 */

export const BENCH_TURN_CAP = 48

export function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 把主種子與序號混成每局獨立的 uint32。同一組參數會重現同一序列。 */
export function mixSeed(seed, index) {
  let x = (seed >>> 0) ^ Math.imul(index >>> 0, 0x9e3779b9)
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
