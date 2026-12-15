import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS } from '../src/data.js'
import { blindView, chooseAiAction, decisionProfile, getThiefGuessMode, scoreAction, scoreBlind, setThiefGuessMode } from '../src/ai.js'
import { listLegalActions, makeState, validateAction } from '../src/engine.js'

function duel({ turn = 2, player = {}, ai = {} } = {}) {
  return makeState({
    turn,
    isRevealed: turn > 1,
    player: {
      heroId: 'H02',
      hp: 10,
      energy: 4,
      hand: ['C01', 'C02', 'C03', 'C04'],
      skillReadyTurn: 2,
      ...player,
    },
    ai: {
      heroId: 'H04',
      hp: 10,
      energy: 6,
      hand: ['C01', 'C02', 'C03', 'C04'],
      skillReadyTurn: 2,
      ...ai,
    },
  })
}

function best(state) {
  let top = null
  for (const action of listLegalActions(state, 'ai')) {
    const scored = scoreAction(state, action)
    if (!top || scored.score > top.score) top = { action, ...scored }
  }
  return top
}

test('第 1 回合盲局視圖不含玩家角色，決策也不受玩家角色影響', () => {
  const hand = ['C01', 'C02', 'C03', 'C05']
  const left = duel({
    turn: 1,
    player: { heroId: 'H04', hp: 10, energy: 4 },
    ai: { heroId: 'H01', energy: 4, hand },
  })
  const right = duel({
    turn: 1,
    player: { heroId: 'H05', hp: 3, energy: 9 },
    ai: { heroId: 'H01', energy: 4, hand },
  })
  const view = blindView(left)
  assert.equal(view.playerHeroId, undefined)
  assert.equal(view.opponentHeroId, undefined)
  assert.deepEqual(view.hand, hand)
  const zero = () => 0
  assert.deepEqual(chooseAiAction(left, zero), chooseAiAction(right, zero))
  assert.equal(chooseAiAction(left, zero).skill, false)
})

test('第 1 回合性格：狂戰士偏重擊，聖騎士偏發呆存能', () => {
  const viewOf = (heroId) => ({ aiHeroId: heroId, hp: 10, energy: 4, opponentHp: 10, opponentEnergy: 4, hand: ['C01', 'C02', 'C03', 'C04', 'C05'] })
  assert.ok(scoreBlind(viewOf('H01'), 'C02') > scoreBlind(viewOf('H02'), 'C02'))
  assert.ok(scoreBlind(viewOf('H02'), 'C05') > scoreBlind(viewOf('H01'), 'C05'))

  const berserker = duel({ turn: 1, ai: { heroId: 'H01', energy: 4, hand: ['C01', 'C02', 'C03', 'C05'] } })
  const paladin = duel({ turn: 1, ai: { heroId: 'H02', energy: 4, hand: ['C01', 'C02', 'C03', 'C05'] } })
  assert.equal(chooseAiAction(berserker, () => 0).cardId, 'C02')
  assert.notEqual(chooseAiAction(paladin, () => 0).cardId, 'C02')
  const rate = (state, cardId) => {
    const profile = decisionProfile(state)
    const index = profile.actions.findIndex((action) => action.cardId === cardId && !action.skill)
    return profile.probabilities[index]
  }
  assert.ok(rate(berserker, 'C02') > rate(paladin, 'C02'))
  assert.ok(rate(paladin, 'C05') > rate(berserker, 'C05'))
})

test('斬殺優先：玩家 1 血出攻擊牌，玩家 3 血優先重擊', () => {
  const lethal = duel({
    player: { hp: 1, energy: 2 },
    ai: { heroId: 'H04', hand: ['C01', 'C03', 'C05', 'C04'], energy: 4 },
  })
  assert.ok(CARDS[best(lethal).action.cardId].attack > 0)

  const swing = duel({
    player: { hp: 3, energy: 2 },
    ai: { heroId: 'H04', hand: ['C01', 'C02', 'C05', 'C03'], energy: 6 },
  })
  assert.equal(best(swing).action.cardId, 'C02')
  assert.ok(best(swing).reasons.includes('lethal-swing'))
})

test('防爆：玩家能量高且自身血低時提高大防禦，能量不足則大幅降低', () => {
  const high = duel({
    player: { energy: 5, hp: 10 },
    ai: { heroId: 'H04', hp: 4, energy: 6, hand: ['C01', 'C03', 'C05', 'C04'] },
  })
  const low = duel({
    player: { energy: 1, hp: 10 },
    ai: { heroId: 'H04', hp: 4, energy: 6, hand: ['C01', 'C03', 'C05', 'C04'] },
  })
  const guard = (state) => scoreAction(state, { cardId: 'C03', skill: false, targetId: null }).score
  assert.equal(best(high).action.cardId, 'C03')
  assert.ok(best(high).reasons.includes('anti-burst'))
  assert.ok(guard(high) - guard(low) > 80)
  assert.notEqual(best(low).action.cardId, 'C03')
})

test('狂戰士 AI：血量大於 4 且持重擊時開技；低於 3 停用', () => {
  const eager = duel({
    player: { heroId: 'H04', hp: 10, energy: 2 },
    ai: { heroId: 'H01', hp: 8, energy: 6, hand: ['C02', 'C01', 'C04', 'C05'] },
  })
  const picked = best(eager)
  assert.equal(picked.action.cardId, 'C02')
  assert.equal(picked.action.skill, true)
  assert.ok(picked.reasons.includes('berserker-break'))

  const hurt = duel({
    player: { heroId: 'H04', hp: 10, energy: 2 },
    ai: { heroId: 'H01', hp: 2, energy: 6, hand: ['C02', 'C01', 'C04', 'C05'] },
  })
  assert.equal(chooseAiAction(hurt, () => 0).skill, false)
  assert.ok(scoreAction(hurt, { cardId: 'C02', skill: true, targetId: null }).reasons.includes('berserker-conserve'))

  const empty = duel({
    ai: { heroId: 'H01', hp: 1, energy: 6, hand: ['C02', 'C01', 'C04', 'C05'] },
  })
  assert.equal(listLegalActions(empty, 'ai').some((action) => action.skill), false)
})

test('聖騎士 AI：半血且能量足夠時搭配防禦牌開聖光祝禱', () => {
  const state = duel({
    player: { heroId: 'H01', hp: 10, energy: 6, skillReadyTurn: 9, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H02', hp: 5, energy: 8, hand: ['C03', 'C04', 'C01', 'C05'] },
  })
  const picked = best(state)
  assert.equal(picked.action.skill, true)
  assert.equal(picked.action.cardId, 'C03')
  assert.ok(picked.reasons.includes('paladin-heal'))
  assert.ok(picked.reasons.includes('paladin-with-defense'))

  const full = duel({ ai: { heroId: 'H02', hp: 10, energy: 8, hand: ['C05', 'C01', 'C03', 'C04'] } })
  assert.equal(listLegalActions(full, 'ai').some((action) => action.skill), false)
})

test('影賊 AI：猜牌依公開模型；對手 0 能量時只會猜發呆，隨機模式也只出合法動作', () => {
  const broke = duel({
    player: { heroId: 'H02', hp: 10, energy: 0 },
    ai: { heroId: 'H03', hp: 10, energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] },
  })
  let top = null
  for (const action of listLegalActions(broke, 'ai')) {
    if (!action.skill) continue
    const scored = scoreAction(broke, action)
    if (!top || scored.score > top.score) top = { action, ...scored }
  }
  assert.equal(top.action.targetId, 'C05')
  assert.equal(getThiefGuessMode(), 'informed')
  setThiefGuessMode('random')
  try {
    for (const r of [0.01, 0.3, 0.6, 0.99]) {
      const picked = chooseAiAction(broke, () => r)
      assert.equal(validateAction(broke, 'ai', picked).ok, true)
      if (picked.skill) assert.ok(['C01', 'C02', 'C03', 'C04', 'C05'].includes(picked.targetId))
    }
  } finally {
    setThiefGuessMode('informed')
  }
  assert.throws(() => setThiefGuessMode('peek'))
})

test('時空法師 AI：減費回合的均衡以高價值牌為主，且不是單一純策略', () => {
  const state = duel({
    turn: 3,
    player: { heroId: 'H02', hp: 10, energy: 2 },
    ai: { heroId: 'H04', hp: 10, energy: 5, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  const ranked = best(state)
  assert.equal(ranked.action.cardId, 'C02')
  assert.ok(ranked.reasons.includes('chrono-heavy'))
  assert.ok(scoreAction(state, { cardId: 'C02', skill: false, targetId: null }).score
    > scoreAction(state, { cardId: 'C01', skill: false, targetId: null }).score)
  assert.equal(chooseAiAction(state, () => 0).cardId, 'C02')
  const profile = decisionProfile(state)
  const heavy = profile.probabilities[profile.actions.findIndex((action) => action.cardId === 'C02' && !action.skill)]
  assert.ok(heavy >= 0.25)
  const neutral = duel({
    turn: 2,
    player: { heroId: 'H04', hp: 10, energy: 4 },
    ai: { heroId: 'H04', hp: 10, energy: 4, hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  const mix = decisionProfile(neutral)
  const top = Math.max(...mix.probabilities)
  assert.ok(top < 0.92, `混合過純 ${top}`)
})

test('荊棘守衛 AI：對手能量高時用防禦牌釣魚，能量低時發呆', () => {
  const pressured = duel({
    turn: 3,
    player: { energy: 5, hp: 10, heroId: 'H02' },
    ai: { heroId: 'H05', hp: 10, energy: 6, hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  assert.equal(best(pressured).action.cardId, 'C03')
  assert.ok(best(pressured).reasons.includes('thorn-guard'))

  const quiet = duel({
    turn: 3,
    player: { energy: 1, hp: 10, heroId: 'H02' },
    ai: { heroId: 'H05', hp: 10, energy: 6, hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  assert.equal(best(quiet).action.cardId, 'C05')
  assert.ok(best(quiet).reasons.includes('thorn-idle'))
})

test('面對時空法師與荊棘守衛時，會在第 3、6、9 回合調整權重', () => {
  const card = { cardId: 'C03', skill: false, targetId: null }
  const idle = { cardId: 'C05', skill: false, targetId: null }
  const heavy = { cardId: 'C02', skill: false, targetId: null }
  const versus = (heroId) => duel({
    turn: 3,
    player: { heroId, hp: 10, energy: 4, hand: ['C01', 'C02', 'C03', 'C05'] },
    ai: { heroId: 'H02', hp: 10, energy: 6, hand: ['C03', 'C05', 'C02', 'C04'] },
  })
  const chrono = versus('H04')
  const paladin = versus('H02')
  const thorn = versus('H05')
  assert.ok(scoreAction(chrono, card).score - scoreAction(paladin, card).score >= 30)
  assert.ok(scoreAction(chrono, card).reasons.includes('vs-chrono-def'))
  const chance = (heroId, cardId) => {
    const profile = decisionProfile(versus(heroId))
    const index = profile.actions.findIndex((action) => action.cardId === cardId && !action.skill)
    return profile.probabilities[index]
  }
  assert.ok(chance('H05', 'C05') > chance('H02', 'C05'))
  assert.ok(chance('H05', 'C02') < chance('H02', 'C02'))
  assert.ok(scoreAction(thorn, idle).reasons.includes('vs-thorn-bank'))
  assert.ok(scoreAction(thorn, heavy).reasons.includes('vs-thorn-caution'))
})

test('面對冷卻結束的狂戰士時，把破防風險算進防禦權重', () => {
  const ready = duel({
    turn: 2,
    player: { heroId: 'H01', hp: 8, energy: 6, skillReadyTurn: 2, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H02', hp: 10, energy: 6, hand: ['C03', 'C01', 'C04', 'C05'] },
  })
  const calm = duel({
    turn: 2,
    player: { heroId: 'H02', hp: 8, energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H02', hp: 10, energy: 6, hand: ['C03', 'C01', 'C04', 'C05'] },
  })
  const cooling = duel({
    turn: 2,
    player: { heroId: 'H01', hp: 8, energy: 6, skillReadyTurn: 9, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H02', hp: 10, energy: 6, hand: ['C03', 'C01', 'C04', 'C05'] },
  })
  const guard = { cardId: 'C03', skill: false, targetId: null }
  assert.ok(scoreAction(ready, guard).score > scoreAction(calm, guard).score)
  assert.ok(scoreAction(ready, guard).reasons.includes('vs-zerker-guard'))
  assert.ok(scoreAction(ready, guard).score > scoreAction(cooling, guard).score)
  assert.equal(scoreAction(cooling, guard).reasons.includes('vs-zerker-guard'), false)
})

test('電腦每一手都通過規則驗證', () => {
  const heroes = ['H01', 'H02', 'H03', 'H04', 'H05']
  for (const aiHero of heroes) {
    for (const turn of [1, 2, 3, 6]) {
      const state = duel({
        turn,
        player: { heroId: 'H01', hp: turn === 3 ? 4 : 8, energy: 5, hand: ['C02', 'C03', 'C04', 'C01'] },
        ai: { heroId: aiHero, hp: turn === 2 ? 5 : 8, energy: 6, hand: ['C01', 'C02', 'C03', 'C05'] },
      })
      const action = chooseAiAction(state, () => 0.2)
      const check = validateAction(state, 'ai', action)
      assert.equal(check.ok, true, `${aiHero} turn ${turn} ${check.message}`)
    }
  }
})

test('只使用技能是合法選項，而且不會蓋過更好的出牌', () => {
  const tight = duel({
    player: { heroId: 'H04', hp: 10, energy: 1, hand: ['C01', 'C03', 'C04', 'C05'] },
    ai: { heroId: 'H02', hp: 2, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  const tightActions = listLegalActions(tight, 'ai')
  assert.equal(tightActions.some((action) => action.skill && action.cardId), false)
  assert.equal(tightActions.filter((action) => action.skill && !action.cardId).length, 1)
  const only = { cardId: null, skill: true, targetId: null }
  const heavy = { cardId: 'C02', skill: false, targetId: null }
  assert.equal(validateAction(tight, 'ai', chooseAiAction(tight, () => 0)).ok, true)
  assert.ok(scoreAction(tight, only).score > scoreAction(tight, heavy).score)
  assert.ok(scoreAction(tight, only).reasons.includes('skill-only'))
  assert.ok(scoreAction(tight, only).reasons.includes('paladin-heal'))

  const healthy = duel({
    player: { heroId: 'H04', hp: 10, energy: 4 },
    ai: { heroId: 'H02', hp: 9, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  assert.ok(best(healthy).action.cardId)

  const withIdle = duel({
    player: { heroId: 'H04', hp: 10, energy: 2 },
    ai: { heroId: 'H02', hp: 5, energy: 3, hand: ['C05', 'C01', 'C03', 'C04'] },
  })
  const idleSkill = { cardId: 'C05', skill: true, targetId: null }
  assert.ok(scoreAction(withIdle, idleSkill).score > scoreAction(withIdle, only).score)

  const thief = duel({
    player: { heroId: 'H01', hp: 8, energy: 6, skillReadyTurn: 2 },
    ai: { heroId: 'H03', hp: 8, energy: 2, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  const seals = listLegalActions(thief, 'ai').filter((action) => action.skill && !action.cardId)
  assert.deepEqual(seals.map((action) => action.targetId), ['C01', 'C02', 'C03', 'C04', 'C05'])
  assert.equal(validateAction(thief, 'ai', chooseAiAction(thief, () => 0.4)).ok, true)

  const hidden = duel({
    turn: 1,
    ai: { heroId: 'H02', hp: 4, energy: 4, hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  assert.equal(listLegalActions(hidden, 'ai').some((action) => !action.cardId), false)
  const berserker = duel({ ai: { heroId: 'H01', hp: 8, energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] } })
  assert.equal(listLegalActions(berserker, 'ai').some((action) => !action.cardId), false)
  const passive = duel({ turn: 3, ai: { heroId: 'H05', hp: 8, energy: 6, hand: ['C01', 'C03', 'C04', 'C05'] } })
  assert.equal(listLegalActions(passive, 'ai').some((action) => !action.cardId), false)
})
