/**
 * 雙階段 AI。
 * 第 1 回合只讀得到盲局視圖（自身角色、雙方血量與能量、自己的手牌），
 * 函式簽章裡沒有玩家角色，避免偷看。
 * 第 2 回合起才依自身技能與玩家角色計分。
 */

import { CARDS, HEROES } from '../src/data.js'
import { adjustedCost, cooldownRemaining, isPassiveTurn, listLegalActions } from '../src/engine.js'

const BASE = {
  C01: 52,
  C02: 48,
  C03: 40,
  C04: 50,
  C05: 36,
}

/** 第 1 回合的輕微性格。數值刻意拉開，避免和微小隨機分互相覆蓋。 */
const PERSONALITY = {
  H01: { C01: 8, C02: 18, C03: -6, C04: 2, C05: -10 },
  H02: { C01: -6, C02: -12, C03: 12, C04: 4, C05: 22 },
  H03: { C01: 6, C02: 0, C03: 2, C04: 4, C05: 10 },
  H04: { C01: 8, C02: 2, C03: 0, C04: 6, C05: 8 },
  H05: { C01: -2, C02: -8, C03: 24, C04: 10, C05: 6 },
}

const JITTER = 2

export function blindView(state) {
  return {
    aiHeroId: state.ai.heroId,
    hp: state.ai.hp,
    energy: state.ai.energy,
    opponentHp: state.player.hp,
    opponentEnergy: state.player.energy,
    hand: [...state.ai.hand],
  }
}

export function scoreBlind(view, cardId) {
  return BASE[cardId] + (PERSONALITY[view.aiHeroId]?.[cardId] ?? 0)
}

function chooseBlind(view, rng) {
  const affordable = view.hand.filter((id) => CARDS[id].cost <= view.energy)
  const pool = affordable.length ? affordable : [...view.hand]
  let best = null
  for (const cardId of pool) {
    const total = scoreBlind(view, cardId) + rng() * JITTER
    if (!best || total > best.total || (total === best.total && cardId < best.cardId)) {
      best = { cardId, total }
    }
  }
  return { cardId: best.cardId, skill: false, targetId: null }
}

function predictsDefense(state) {
  const player = state.player
  if (player.hp <= 4) return true
  if (player.heroId === 'H05' && isPassiveTurn(state.turn)) return true
  if (player.energy >= 3 && player.hp <= 6) return true
  return false
}

function berserkerThreat(state) {
  const player = state.player
  if (player.heroId !== 'H01' || state.turn < 2) return false
  if (cooldownRemaining(player, state.turn) > 0) return false
  if (player.hp <= 1) return false
  return player.hand.some(
    (id) => CARDS[id].isAttackCard && player.energy >= adjustedCost(player.heroId, id, state.turn),
  )
}

function estimateNextEnergy(energy, cardCost, skillCost, idleGain) {
  let next = energy - cardCost - skillCost
  if (idleGain) next += 1
  next += 1
  return Math.max(0, Math.min(10, next))
}

/**
 * 第 2 回合起的戰術分數。reasons 讓測試可以直接對照企畫書的行為描述。
 */
function scoreSkillOnly(state, action) {
  const ai = state.ai
  const hero = HEROES[ai.heroId]
  const reasons = ['skill-only']
  let score = 6
  if (hero.id === 'H02' && ai.hp <= 6) {
    score += 48
    reasons.push('paladin-heal')
    if (state.player.energy < 3) {
      score += 18
      reasons.push('paladin-safe-window')
    }
  } else if (hero.id === 'H02') score -= 35
  if (hero.id === 'H03') {
    const high = state.player.energy >= 4 && ai.hp <= 5
    if (high && action.targetId === 'C02') {
      score += 70
      reasons.push('seal-heavy')
    } else if (action.targetId === 'C03') {
      score += 62
      reasons.push('seal-guard')
    } else score += 12
  }
  return { score, reasons }
}

export function scoreAction(state, action) {
  if (!action.cardId) return scoreSkillOnly(state, action)
  const ai = state.ai
  const player = state.player
  const hero = HEROES[ai.heroId]
  const card = CARDS[action.cardId]
  const turn = state.turn
  const reasons = []
  let score = BASE[card.id] + (PERSONALITY[ai.heroId]?.[card.id] ?? 0) * 0.35

  const cardCost = adjustedCost(ai.heroId, card.id, turn)
  const skillCost = action.skill ? hero.energyCost : 0
  let energyAfter = ai.energy - cardCost - skillCost
  if (card.id === 'C05') energyAfter += 1
  energyAfter = Math.max(0, Math.min(10, energyAfter))
  score += energyAfter * 0.6

  const attack = card.attack + (action.skill && hero.id === 'H01' ? 1 : 0)
  const pierce = action.skill && hero.id === 'H01' ? 1 : 0
  const damageIfOpen = Math.max(0, attack - 0)
  if (player.hp <= 1 && damageIfOpen >= player.hp) {
    score += 220
    reasons.push('lethal')
  } else if (player.hp <= 3 && damageIfOpen >= player.hp) {
    score += 140
    reasons.push('lethal-swing')
  } else if (player.hp <= 3 && card.attack > 0) {
    score += 36
    reasons.push('pressure-low-hp')
  }

  const aiLow = ai.hp <= 5
  if (player.energy >= 3 && aiLow && card.id === 'C03') {
    score += 72
    reasons.push('anti-burst')
  }
  if (player.energy >= 3 && aiLow && card.id === 'C04') score += 28
  if (player.energy < 3 && card.id === 'C03') {
    score -= 46
    reasons.push('guard-low-value')
  }

  if (hero.id === 'H01' && action.skill) {
    if (ai.hp < 3) {
      score -= 500
      reasons.push('berserker-conserve')
    } else if (ai.hp > 4 && (card.id === 'C02' || predictsDefense(state))) {
      score += 58
      reasons.push('berserker-break')
    } else if (ai.hp > 4 && card.isAttackCard) {
      score += 22
      reasons.push('berserker-press')
    } else {
      score -= 8
    }
  }

  if (hero.id === 'H02' && action.skill) {
    if (ai.hp <= 6) {
      score += 48
      reasons.push('paladin-heal')
      if (card.id === 'C03' || card.id === 'C04') {
        score += 26
        reasons.push('paladin-with-defense')
      }
      if (player.energy < 3) {
        score += 18
        reasons.push('paladin-safe-window')
      }
    } else {
      score -= 35
    }
  }

  if (hero.id === 'H03' && action.skill) {
    const nextEnergy = estimateNextEnergy(ai.energy, cardCost, hero.energyCost, card.id === 'C05')
    const highEnergyPlayer = player.energy >= 4
    const aiHurt = ai.hp <= 5
    if (highEnergyPlayer && aiHurt && action.targetId === 'C02') {
      score += 70
      reasons.push('seal-heavy')
    } else if (nextEnergy >= 3 && action.targetId === 'C03') {
      score += 62
      reasons.push('seal-guard')
    } else if (action.targetId === 'C02') score += 24
    else if (action.targetId === 'C01') score += 12
    else score += 8
    if (nextEnergy < 3 && !(highEnergyPlayer && aiHurt)) score -= 20
  }

  if (hero.id === 'H04' && isPassiveTurn(turn)) {
    if (card.id === 'C02') {
      score += 46
      reasons.push('chrono-heavy')
    }
    if (card.id === 'C04') {
      score += 34
      reasons.push('chrono-counter')
    }
    if (card.id === 'C01') {
      score += 6
      reasons.push('chrono-light-base')
    }
  }

  if (hero.id === 'H05' && isPassiveTurn(turn)) {
    if (player.energy >= 3) {
      if (card.id === 'C03') {
        score += 54
        reasons.push('thorn-guard')
      }
      if (card.id === 'C04') {
        score += 42
        reasons.push('thorn-counter')
      }
    } else if (card.id === 'C05') {
      score += 48
      reasons.push('thorn-idle')
    }
  }

  if (isPassiveTurn(turn) && (player.heroId === 'H04' || player.heroId === 'H05')) {
    if (player.heroId === 'H04') {
      if (card.id === 'C03') {
        score += 32
        reasons.push('vs-chrono-def')
      }
      if (card.id === 'C04') score += 18
    }
    if (player.heroId === 'H05') {
      if (card.id === 'C05') {
        score += 24
        reasons.push('vs-thorn-bank')
      }
      if (card.attack >= 3) {
        score -= 18
        reasons.push('vs-thorn-caution')
      }
      if (card.id === 'C01') score -= 6
    }
  }

  if (berserkerThreat(state)) {
    if (card.id === 'C03') {
      score += 30
      reasons.push('vs-zerker-guard')
    }
    if (card.id === 'C04') {
      score += 16
      reasons.push('vs-zerker-counter')
    }
  }

  return { score, reasons }
}

function chooseTactical(state, rng) {
  const chaos = rng()
  const ranked = listLegalActions(state, 'ai').map((action) => {
    const evaluated = scoreAction(state, action)
    return {
      action,
      score: evaluated.score,
      reasons: evaluated.reasons,
      total: evaluated.score + rng() * JITTER,
    }
  })
  const actionKey = (action) => action.cardId || 'skill'
  ranked.sort((a, b) => b.total - a.total || actionKey(a.action).localeCompare(actionKey(b.action)))
  if (!ranked.length) {
    return { cardId: state.ai.hand[0], skill: false, targetId: null }
  }
  let best = ranked[0]
  const hero = HEROES[state.ai.heroId]
  const lethal = best.reasons.includes('lethal') || best.reasons.includes('lethal-swing')
  if (hero.id === 'H04' && isPassiveTurn(state.turn) && chaos < 0.15 && !lethal) {
    const light = ranked.find((row) => row.action.cardId === 'C01' && !row.action.skill)
    if (light) {
      best = { ...light, reasons: [...light.reasons, 'chrono-light-counter'] }
    }
  }
  return best.action
}

export function chooseAiAction(state, rng = Math.random) {
  if (state.turn === 1) return chooseBlind(blindView(state), rng)
  return chooseTactical(state, rng)
}

export { PERSONALITY, BASE }


export function chooseBaseline(state, side, rng = Math.random) {
  if (side === 'ai' || !side) return chooseAiAction(state, rng)
  return chooseAiAction({ ...state, player: state.ai, ai: state.player }, rng)
}
