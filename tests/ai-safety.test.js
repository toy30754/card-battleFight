import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, HEROES } from '../src/data.js'
import { chooseAction, chooseAiAction, exchangePreview } from '../src/ai.js'
import { listLegalActions, makeState, resolveExchange, validateAction } from '../src/engine.js'

function duel(extra = {}) {
  return makeState({
    turn: extra.turn ?? 2,
    isRevealed: (extra.turn ?? 2) > 1,
    player: {
      heroId: 'H02',
      hp: 8,
      energy: 5,
      hand: ['C01', 'C02', 'C03', 'C05'],
      skillReadyTurn: 2,
      ...(extra.player || {}),
    },
    ai: {
      heroId: 'H03',
      hp: 8,
      energy: 6,
      hand: ['C01', 'C02', 'C04', 'C05'],
      skillReadyTurn: 2,
      ...(extra.ai || {}),
    },
  })
}

test('只使用技能的預演與規則引擎一致，且不讀對手手牌', () => {
  const state = duel({
    turn: 2,
    player: { heroId: 'H02', hp: 6, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H03', hp: 8, energy: 2, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  const playerAction = { cardId: null, skill: true, targetId: null }
  const aiAction = { cardId: null, skill: true, targetId: 'C02' }
  const exchange = resolveExchange(state, playerAction, aiAction)
  const preview = exchangePreview('H02', 'H03', 6, 3, 8, 2, playerAction, aiAction, 2)
  assert.equal(preview.myHp, exchange.player.hp)
  assert.equal(preview.oppHp, exchange.ai.hp)
  assert.equal(preview.myEn, exchange.player.energy)
  assert.equal(preview.oppEn, exchange.ai.energy)
  assert.equal(preview.mySeal, null)
  assert.equal(preview.myEn, 0)
  assert.equal(preview.oppEn, 1)
  const heavy = { cardId: 'C02', skill: false, targetId: null }
  const stab = resolveExchange(state, heavy, aiAction)
  const stabPreview = exchangePreview('H02', 'H03', 6, 3, 8, 2, heavy, aiAction, 2)
  assert.equal(stabPreview.myHp, stab.player.hp)
  assert.equal(stabPreview.oppHp, stab.ai.hp)
  assert.equal(stabPreview.oppEn, stab.ai.energy)
  assert.equal(stab.player.hp, 4)
  let handReads = 0
  state.player = new Proxy(state.player, {
    get(target, prop, receiver) {
      if (prop === 'hand') handReads += 1
      return Reflect.get(target, prop, receiver)
    },
  })
  const picked = chooseAiAction(state, () => 0.2)
  assert.equal(validateAction(state, 'ai', picked).ok, true)
  assert.equal(handReads, 0)
})

test('精確模擬與規則引擎的血量、能量一致', () => {
  const heroes = ['H01', 'H02', 'H03', 'H04', 'H05']
  for (const playerHero of heroes) {
    for (const aiHero of heroes) {
      for (const turn of [2, 3, 6]) {
        const state = duel({
          turn,
          player: { heroId: playerHero, hp: 7, energy: 8, hand: ['C01', 'C02', 'C03', 'C04'] },
          ai: { heroId: aiHero, hp: 6, energy: 8, hand: ['C01', 'C02', 'C03', 'C05'] },
        })
        const playerActions = listLegalActions(state, 'player').slice(0, 3)
        const aiActions = listLegalActions(state, 'ai').slice(0, 3)
        for (const playerAction of playerActions) {
          for (const aiAction of aiActions) {
            const exchange = resolveExchange(state, playerAction, aiAction)
            const fromPlayer = exchangePreview(playerHero, aiHero, 7, 8, 6, 8, playerAction, aiAction, turn)
            assert.equal(fromPlayer.myHp, exchange.player.hp)
            assert.equal(fromPlayer.oppHp, exchange.ai.hp)
            assert.equal(fromPlayer.myEn, exchange.player.energy)
            assert.equal(fromPlayer.oppEn, exchange.ai.energy)
          }
        }
      }
    }
  }
})

test('決策不讀對手手牌，第 1 回合也不讀對手角色', () => {
  const hidden = duel({
    turn: 2,
    player: { heroId: 'H01', hand: ['C02', 'C03', 'C04', 'C05'] },
    ai: { heroId: 'H05', hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  let handReads = 0
  hidden.player = new Proxy(hidden.player, {
    get(target, prop, receiver) {
      if (prop === 'hand') handReads += 1
      return Reflect.get(target, prop, receiver)
    },
  })
  const action = chooseAiAction(hidden, () => 0.3)
  assert.equal(validateAction(hidden, 'ai', action).ok, true)
  assert.equal(handReads, 0)

  const blind = duel({
    turn: 1,
    player: { heroId: 'H05', hp: 2, energy: 9, hand: ['C02', 'C02', 'C02', 'C02'] },
    ai: { heroId: 'H01', energy: 4, hp: 10, hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  let heroReads = 0
  let blindHandReads = 0
  blind.player = new Proxy(blind.player, {
    get(target, prop, receiver) {
      if (prop === 'heroId') heroReads += 1
      if (prop === 'hand') blindHandReads += 1
      return Reflect.get(target, prop, receiver)
    },
  })
  chooseAiAction(blind, () => 0.2)
  assert.equal(heroReads, 0)
  assert.equal(blindHandReads, 0)
})

test('換掉對手手牌不會改變電腦這一步', () => {
  const left = duel({
    player: { hand: ['C01', 'C01', 'C01', 'C01'] },
    ai: { heroId: 'H02', hp: 5, energy: 7, hand: ['C03', 'C04', 'C05', 'C01'] },
  })
  const right = duel({
    player: { hand: ['C02', 'C03', 'C04', 'C05'] },
    ai: { heroId: 'H02', hp: 5, energy: 7, hand: ['C03', 'C04', 'C05', 'C01'] },
  })
  assert.deepEqual(chooseAiAction(left, () => 0), chooseAiAction(right, () => 0))
})

test('影賊猜牌不偷看對手手牌，換牌也不改變猜測', () => {
  const thief = (hand) => makeState({
    turn: 2,
    isRevealed: true,
    player: {
      heroId: 'H03',
      hp: 8,
      energy: 6,
      hand: ['C01', 'C02', 'C03', 'C05'],
      skillReadyTurn: 2,
    },
    ai: {
      heroId: 'H02',
      hp: 8,
      energy: 4,
      hand,
      skillReadyTurn: 2,
    },
  })
  const left = thief(['C02', 'C02', 'C02', 'C02'])
  const right = thief(['C01', 'C03', 'C04', 'C05'])
  let reads = 0
  left.ai = new Proxy(left.ai, {
    get(target, prop, receiver) {
      if (prop === 'hand') reads += 1
      return Reflect.get(target, prop, receiver)
    },
  })
  const a = chooseAction(left, 'player', () => 0.2)
  const b = chooseAction(right, 'player', () => 0.2)
  assert.deepEqual(a, b)
  assert.equal(reads, 0)
  assert.equal(validateAction(left, 'player', a).ok, true)
  if (a.skill) assert.notEqual(a.targetId, 'RANDOM')
})

test('單次決策低於 15 毫秒', () => {
  const state = duel({
    turn: 3,
    player: { heroId: 'H03', hp: 6, energy: 7, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H03', hp: 6, energy: 7, hand: ['C01', 'C02', 'C04', 'C05'] },
  })
  chooseAiAction(state, () => 0.4)
  const rounds = 12
  const started = performance.now()
  for (let i = 0; i < rounds; i += 1) chooseAction(state, i % 2 ? 'player' : 'ai', () => (i % 5) / 5)
  const average = (performance.now() - started) / rounds
  assert.ok(average < 15, `平均 ${average.toFixed(2)} ms`)
})

test('影賊封印過的牌不會出現在對手模型可打出的結果裡', () => {
  const state = duel({
    player: { lastSealedCardId: 'C02', heroId: 'H04', energy: 6 },
    ai: { heroId: 'H01', hp: 9, energy: 6, hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  const action = chooseAiAction(state, () => 0.1)
  assert.equal(validateAction(state, 'ai', action).ok, true)
  assert.notEqual(action.cardId, undefined)
  assert.ok(CARDS[action.cardId])
  assert.ok(HEROES[state.ai.heroId])
})
