import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_LIST, CARDS, MATCHUP_TABLE } from '../src/data.js'
import {
  adjustedCost,
  applyActions,
  baseExchangeDelta,
  beginTurn,
  cheapestPlayable,
  cooldownRemaining,
  createMatch,
  drawHand,
  formatExchangeLog,
  listLegalActions,
  makeState,
  passiveCountdown,
  reconcileIntent,
  resolveExchange,
  skillAvailability,
  validateAction,
} from '../src/engine.js'

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function duel({
  turn = 2,
  isRevealed = true,
  player = {},
  ai = {},
} = {}) {
  return makeState({
    turn,
    isRevealed,
    player: {
      heroId: 'H01',
      hp: 10,
      energy: 8,
      hand: ['C01', 'C02', 'C03', 'C04'],
      skillReadyTurn: 2,
      ...player,
    },
    ai: {
      heroId: 'H02',
      hp: 10,
      energy: 8,
      hand: ['C01', 'C03', 'C04', 'C05'],
      skillReadyTurn: 2,
      ...ai,
    },
  })
}

function act(cardId, skill = false, targetId = null) {
  return { cardId, skill, targetId }
}

function event(exchange, type) {
  return exchange.events.find((item) => item.type === type)
}

test('開局：血量 10、能量 4、第 1 回合、身分未揭露、各 4 張不重複牌', () => {
  const rng = mulberry32(7)
  const state = createMatch({ playerHeroId: 'H01', aiHeroId: 'H03', rng })
  assert.equal(state.turn, 1)
  assert.equal(state.isRevealed, false)
  assert.equal(state.phase, 'action')
  assert.equal(state.outcome, null)
  for (const side of ['player', 'ai']) {
    assert.equal(state[side].hp, 10)
    assert.equal(state[side].maxHp, 10)
    assert.equal(state[side].energy, 4)
    assert.equal(state[side].maxEnergy, 10)
    assert.equal(state[side].hand.length, 4)
    assert.equal(new Set(state[side].hand).size, 4)
    assert.equal(state[side].skillReadyTurn, 2)
  }
  assert.equal(skillAvailability(state, 'player').message, '第 2 回合解鎖')
  const again = createMatch({ playerHeroId: 'H01', aiHeroId: 'H03', rng: mulberry32(7) })
  assert.deepEqual(again.player.hand, state.player.hand)
  assert.deepEqual(again.ai.hand, state.ai.hand)
})

test('第 1 回合不自然回能；第 2 回合起 +1，上限 10', () => {
  const opened = makeState({ turn: 1, player: 'H01', ai: 'H02' })
  beginTurn(opened, mulberry32(1))
  assert.equal(opened.player.energy, 4)
  assert.equal(opened.ai.energy, 4)

  const later = makeState({
    turn: 2,
    player: { heroId: 'H01', energy: 10 },
    ai: { heroId: 'H02', energy: 0 },
  })
  beginTurn(later, mulberry32(2))
  assert.equal(later.player.energy, 10)
  assert.equal(later.ai.energy, 1)
  assert.match(later.log.at(-1), /自然回能/)
})

test('抽牌：一般抽 4 張；封印後剩下的 4 張全拿；必抽一定入列', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const hand = drawHand(null, null, mulberry32(seed))
    assert.equal(hand.length, 4)
    assert.equal(new Set(hand).size, 4)
  }
  assert.deepEqual(drawHand('C02', null, mulberry32(3)).sort(), ['C01', 'C03', 'C04', 'C05'])
  for (let seed = 1; seed <= 15; seed += 1) {
    const hand = drawHand(null, 'C02', mulberry32(seed))
    assert.ok(hand.includes('C02'))
    assert.equal(new Set(hand).size, 4)
  }
  assert.deepEqual(drawHand('C02', 'C03', mulberry32(9)).sort(), ['C01', 'C03', 'C04', 'C05'])
})

test('8.1 抽牌防卡死：任意排除 1 張後，手牌仍有費用 <= 1 的牌', () => {
  for (const excluded of [null, ...CARD_LIST.map((card) => card.id)]) {
    if (excluded === 'C05') continue
    const hand = drawHand(excluded, null, mulberry32(4))
    const minCost = Math.min(...hand.map((id) => CARDS[id].cost))
    assert.ok(minCost <= 1, hand.join(','))
  }
})

test('同卡同時封印又必抽時，抽牌回到一般隨機', () => {
  const excluded = new Set()
  for (let seed = 1; seed <= 40; seed += 1) {
    const hand = drawHand('C02', 'C02', mulberry32(seed))
    const missing = CARD_LIST.map((card) => card.id).filter((id) => !hand.includes(id))
    assert.equal(missing.length, 1)
    excluded.add(missing[0])
  }
  assert.ok(excluded.size > 1)
})

test('4.2 損益矩陣 25 格與公式一致', () => {
  for (const player of CARD_LIST) {
    for (const ai of CARD_LIST) {
      const got = baseExchangeDelta(player.id, ai.id)
      const [hp, energy] = MATCHUP_TABLE[player.id][ai.id]
      assert.deepEqual(got, { hp, energy }, `${player.name} vs ${ai.name}`)
    }
  }
})

test('被動倒數：第 2 回合尚餘 1，第 3 回合發動，第 4 回合尚餘 2', () => {
  assert.equal(passiveCountdown(2).text, '距發動尚餘 1 回合')
  assert.equal(passiveCountdown(3).text, '本回合發動')
  assert.equal(passiveCountdown(4).text, '距發動尚餘 2 回合')
  assert.equal(passiveCountdown(5).text, '距發動尚餘 1 回合')
  assert.equal(passiveCountdown(6).active, true)
  assert.equal(passiveCountdown(9).active, true)
  assert.equal(passiveCountdown(1).remaining, 2)
})

test('結算事件嚴格依 0 到 6 的優先序', () => {
  const state = duel()
  const exchange = resolveExchange(state, act('C01'), act('C05'))
  assert.deepEqual(exchange.events.map((item) => item.step), [0, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(exchange.events.map((item) => item.type), ['show', 'pay', 'mods', 'damage', 'reflect', 'status', 'outcome'])
})

test('時空法師先減費再扣費，最低為 0；非觸發回合不減', () => {
  const discounted = duel({
    turn: 3,
    player: { heroId: 'H04', energy: 2, hand: ['C01', 'C02', 'C04', 'C05'] },
  })
  const paid = resolveExchange(discounted, act('C02'), act('C05'))
  assert.equal(event(paid, 'pay').player.baseCost, 3)
  assert.equal(event(paid, 'pay').player.cardCost, 2)
  assert.equal(event(paid, 'pay').player.discounted, true)
  assert.equal(event(paid, 'pay').player.energy, 0)

  const light = resolveExchange(discounted, act('C01'), act('C05'))
  assert.equal(event(light, 'pay').player.cardCost, 0)
  assert.equal(event(light, 'pay').player.energy, 2)

  const normal = duel({ turn: 4, player: { heroId: 'H04', energy: 3, hand: ['C02', 'C01', 'C04', 'C05'] } })
  assert.equal(validateAction(normal, 'player', act('C02')).ok, true)
  const full = resolveExchange(normal, act('C02'), act('C05'))
  assert.equal(event(full, 'pay').player.cardCost, 3)
  assert.equal(event(full, 'pay').player.energy, 0)
  assert.equal(adjustedCost('H04', 'C05', 6), 0)
})

test('發呆 +1 在扣費之後結算，並截斷於 10', () => {
  const capped = duel({
    player: { heroId: 'H02', hp: 8, energy: 10, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { hand: ['C05', 'C01', 'C03', 'C04'] },
  })
  const withSkill = resolveExchange(capped, act('C05', true), act('C01'))
  assert.equal(event(withSkill, 'pay').player.energy, 8)
  assert.equal(event(withSkill, 'pay').player.gained, 1)

  const fullIdle = resolveExchange(capped, act('C05'), act('C01'))
  assert.equal(event(fullIdle, 'pay').player.energy, 10)
  assert.equal(event(fullIdle, 'pay').player.gained, 0)

  const almost = duel({ player: { heroId: 'H01', energy: 9, hand: ['C05', 'C01', 'C03', 'C04'] } })
  const gained = resolveExchange(almost, act('C05'), act('C05'))
  assert.equal(event(gained, 'pay').player.energy, 10)
  assert.equal(event(gained, 'pay').player.gained, 1)
})

test('聖騎士先補血再吃傷害，補血不超過 10', () => {
  const state = duel({
    player: { heroId: 'H02', hp: 8, energy: 6, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H01', energy: 6, hand: ['C02', 'C01', 'C03', 'C04'] },
  })
  const exchange = resolveExchange(state, act('C05', true), act('C02'))
  assert.equal(event(exchange, 'pay').player.hp, 8)
  assert.equal(event(exchange, 'mods').player.heal, 2)
  assert.equal(event(exchange, 'mods').player.hp, 10)
  assert.equal(event(exchange, 'damage').toPlayer, 3)
  assert.equal(event(exchange, 'damage').playerHp, 7)
  assert.equal(exchange.outcome, null)

  const nearCap = duel({
    player: { heroId: 'H02', hp: 9, energy: 6, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H01', hand: ['C05', 'C01', 'C03', 'C04'] },
  })
  const capped = resolveExchange(nearCap, act('C05', true), act('C05'))
  assert.equal(event(capped, 'mods').player.heal, 1)
  assert.equal(event(capped, 'mods').player.hp, 10)
})

test('狂戰士先扣 1 血，攻擊與破防在傷害步才生效', () => {
  const state = duel({
    player: { heroId: 'H01', hp: 3, energy: 6 },
    ai: { heroId: 'H04', hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  const exchange = resolveExchange(state, act('C01', true), act('C01'))
  assert.equal(event(exchange, 'pay').player.hp, 2)
  assert.equal(event(exchange, 'pay').player.skillHp, 1)
  assert.equal(event(exchange, 'mods').player.attack, 2)
  assert.equal(event(exchange, 'mods').player.pierce, 1)
  assert.equal(event(exchange, 'damage').toAi, 2)
  assert.equal(event(exchange, 'damage').toPlayer, 1)
  assert.equal(event(exchange, 'damage').playerHp, 1)

  const crushed = resolveExchange(state, act('C01', true), act('C02'))
  assert.equal(event(crushed, 'pay').player.hp, 2)
  assert.equal(event(crushed, 'damage').playerHp, -1)
  assert.equal(crushed.outcome, 'defeat')
})

test('有效防禦與同步扣血：單方歸零不會取消另一方的攻擊', () => {
  const trade = duel({
    player: { hp: 2, hand: ['C02', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H04', hp: 2, hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  const victory = resolveExchange(trade, act('C02'), act('C01'))
  assert.equal(event(victory, 'damage').toPlayer, 1)
  assert.equal(event(victory, 'damage').toAi, 3)
  assert.equal(event(victory, 'damage').playerHp, 1)
  assert.equal(event(victory, 'damage').aiHp, -1)
  assert.equal(victory.outcome, 'victory')

  const draw = resolveExchange(trade, act('C02'), act('C02'))
  assert.equal(event(draw, 'damage').playerHp, -1)
  assert.equal(event(draw, 'damage').aiHp, -1)
  assert.equal(draw.outcome, 'draw')
})

test('8.1 同歸於盡在順序 ⑥ 判平手', () => {
  const state = duel({
    turn: 1,
    isRevealed: false,
    player: { hp: 3, energy: 4, hand: ['C02', 'C01', 'C03', 'C04'] },
    ai: { hp: 3, energy: 4, hand: ['C02', 'C01', 'C03', 'C05'] },
  })
  const result = applyActions(state, act('C02'), act('C02'), mulberry32(1))
  assert.equal(result.exchange.outcome, 'draw')
  assert.equal(result.reveal, false)
  assert.equal(state.isRevealed, false)
  assert.equal(state.turn, 1)
  assert.equal(state.phase, 'gameover')
  assert.match(state.log.join('\n'), /平手/)
})

test('荊棘力場只在第 3、6、9 回合 +1 防，且只看卡牌攻擊力與順序 ③ 的傷害', () => {
  const turn2 = duel({
    turn: 2,
    player: { heroId: 'H05', hand: ['C04', 'C01', 'C03', 'C05'] },
    ai: { heroId: 'H01', hand: ['C02', 'C01', 'C03', 'C04'] },
  })
  const early = resolveExchange(turn2, act('C04'), act('C02'))
  assert.equal(event(early, 'mods').player.defense, 1)
  assert.equal(event(early, 'damage').toPlayer, 2)
  assert.equal(event(early, 'reflect').toAi, 0)

  const turn3 = duel({
    turn: 3,
    player: { heroId: 'H05', hand: ['C04', 'C01', 'C03', 'C05'] },
    ai: { heroId: 'H01', hand: ['C02', 'C01', 'C05', 'C04'] },
  })
  const later = resolveExchange(turn3, act('C04'), act('C02'))
  assert.equal(event(later, 'mods').player.defense, 2)
  assert.equal(event(later, 'damage').toPlayer, 1)
  assert.equal(event(later, 'reflect').toAi, 0)

  const blocked = resolveExchange(turn3, act('C03'), act('C01'))
  assert.equal(event(blocked, 'mods').player.defense, 4)
  assert.equal(event(blocked, 'damage').toPlayer, 0)
  assert.equal(event(blocked, 'reflect').toAi, 1)
  assert.equal(event(blocked, 'reflect').aiHp, 9)

  const idle = resolveExchange(turn3, act('C03'), act('C05'))
  assert.equal(event(idle, 'damage').toPlayer, 0)
  assert.equal(event(idle, 'reflect').toAi, 0)

  const guard = resolveExchange(
    duel({
      turn: 3,
      player: { heroId: 'H05', hand: ['C04', 'C01', 'C02', 'C05'] },
      ai: { heroId: 'H04', hand: ['C03', 'C01', 'C02', 'C05'] },
    }),
    act('C04'),
    act('C03'),
  )
  assert.equal(event(guard, 'reflect').toAi, 0)
})

test('8.1 荊棘被打成 0 血時不反傷；反傷本身可以在順序 ⑥ 造成勝敗', () => {
  const dying = duel({
    turn: 3,
    player: { heroId: 'H05', hp: 2, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H01', hp: 5, hand: ['C02', 'C01', 'C03', 'C04'] },
  })
  const noReflect = resolveExchange(dying, act('C01'), act('C02'))
  assert.equal(event(noReflect, 'damage').toPlayer, 2)
  assert.equal(event(noReflect, 'reflect').toAi, 0)
  assert.equal(event(noReflect, 'damage').toAi, 1)
  assert.equal(noReflect.player.hp, 0)
  assert.equal(noReflect.ai.hp, 4)
  assert.equal(noReflect.outcome, 'defeat')

  const lethalReflect = duel({
    turn: 3,
    player: { heroId: 'H05', hp: 8, hand: ['C03', 'C01', 'C04', 'C05'] },
    ai: { heroId: 'H04', hp: 1, hand: ['C01', 'C02', 'C04', 'C05'] },
  })
  const win = resolveExchange(lethalReflect, act('C03'), act('C01'))
  assert.equal(event(win, 'damage').aiHp, 1)
  assert.equal(event(win, 'reflect').aiHp, 0)
  assert.equal(win.outcome, 'victory')
})

test('雙方荊棘同時反傷，一起打到 0 血仍是平手', () => {
  const state = duel({
    turn: 3,
    player: { heroId: 'H05', hp: 1, hand: ['C04', 'C01', 'C02', 'C03'] },
    ai: { heroId: 'H05', hp: 1, hand: ['C04', 'C01', 'C02', 'C03'] },
  })
  const exchange = resolveExchange(state, act('C04'), act('C04'))
  assert.equal(event(exchange, 'damage').toPlayer, 0)
  assert.equal(event(exchange, 'damage').toAi, 0)
  assert.equal(event(exchange, 'reflect').toPlayer, 1)
  assert.equal(event(exchange, 'reflect').toAi, 1)
  assert.equal(exchange.outcome, 'draw')
})

test('狂戰士破防能打斷荊棘的無傷反彈', () => {
  const broken = duel({
    turn: 3,
    player: { heroId: 'H01', energy: 6, hand: ['C02', 'C01', 'C04', 'C05'] },
    ai: { heroId: 'H05', hand: ['C03', 'C01', 'C04', 'C05'] },
  })
  const withSkill = resolveExchange(broken, act('C02', true), act('C03'))
  assert.equal(event(withSkill, 'mods').player.attack, 4)
  assert.equal(event(withSkill, 'mods').player.pierce, 1)
  assert.equal(event(withSkill, 'mods').ai.defense, 4)
  assert.equal(event(withSkill, 'damage').aiEffectiveDef, 3)
  assert.equal(event(withSkill, 'damage').toAi, 1)
  assert.equal(event(withSkill, 'reflect').toPlayer, 0)

  const without = resolveExchange(broken, act('C02'), act('C03'))
  assert.equal(event(without, 'damage').toAi, 0)
  assert.equal(event(without, 'reflect').toPlayer, 1)
})

test('暗影背刺：雙影賊各自猜中，步驟 ④ 互刺 2 點穿透並各回 1 能量', () => {
  const state = duel({
    player: { heroId: 'H03', energy: 8, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H03', energy: 7, hand: ['C02', 'C01', 'C04', 'C05'] },
  })
  const exchange = resolveExchange(state, act('C01', true, 'C02'), act('C02', true, 'C01'))
  assert.equal(event(exchange, 'pay').player.energy, 6)
  assert.equal(event(exchange, 'pay').ai.energy, 3)
  const damage = event(exchange, 'damage')
  assert.equal(damage.toPlayer, 3)
  assert.equal(damage.toAi, 1)
  const reflect = event(exchange, 'reflect')
  assert.equal(reflect.step, 4)
  assert.deepEqual(reflect.playerBackstab, { guess: 'C02', hit: true, damage: 2, gained: 1 })
  assert.deepEqual(reflect.aiBackstab, { guess: 'C01', hit: true, damage: 2, gained: 1 })
  assert.equal(exchange.player.hp, 5)
  assert.equal(exchange.ai.hp, 7)
  assert.equal(exchange.player.energy, 7)
  assert.equal(exchange.ai.energy, 4)
  assert.equal(exchange.player.skillReadyTurn, 5)
  assert.equal(exchange.ai.skillReadyTurn, 5)
  assert.equal(exchange.player.sealedCardNextTurn, null)
  assert.equal(exchange.ai.guaranteedCardNextTurn, null)
  const log = formatExchangeLog(2, 'H03', 'H03', exchange).join('\n')
  assert.match(log, /暗影背刺：你猜中「重擊」，對手受到 2 點穿透傷害/)
  assert.match(log, /暗影背刺：對手猜中「輕擊」/)
})

test('暗影背刺猜錯沒有效果，但能量與冷卻照扣；回能不超過上限 10', () => {
  const state = duel({
    player: { heroId: 'H03', energy: 8, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H01', energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] },
  })
  const miss = resolveExchange(state, act('C01', true, 'C03'), act('C02'))
  const reflect = event(miss, 'reflect')
  assert.deepEqual(reflect.playerBackstab, { guess: 'C03', hit: false, damage: 0, gained: 0 })
  assert.equal(reflect.aiHp, event(miss, 'damage').aiHp)
  assert.equal(miss.player.energy, 6)
  assert.equal(miss.player.skillReadyTurn, 5)
  assert.match(formatExchangeLog(2, 'H03', 'H01', miss).join('\n'), /暗影背刺：你猜「大防禦」，沒有猜中/)

  const capped = duel({
    player: { heroId: 'H03', energy: 10, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H01', energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] },
  })
  const hit = resolveExchange(capped, act('C05', true, 'C04'), act('C04'))
  assert.equal(event(hit, 'reflect').playerBackstab.hit, true)
  assert.equal(hit.player.energy, 10)
  assert.equal(event(hit, 'reflect').playerBackstab.gained, 0)
  assert.equal(hit.ai.hp, event(hit, 'damage').aiHp - 2)
})

test('暗影背刺 CD 2：第 2 回合施放，第 3、4 回合冷卻，第 5 回合才能再用', () => {
  const state = duel({
    player: { heroId: 'H03', energy: 8, hand: ['C01', 'C02', 'C03', 'C05'] },
    ai: { heroId: 'H04', hand: ['C05', 'C01', 'C03', 'C04'] },
  })
  const exchange = resolveExchange(state, act('C01', true, 'C05'), act('C05'))
  assert.equal(exchange.player.skillReadyTurn, 5)
  assert.equal(cooldownRemaining(exchange.player, 3), 2)
  assert.equal(cooldownRemaining(exchange.player, 4), 1)
  assert.equal(cooldownRemaining(exchange.player, 5), 0)
  assert.equal(event(exchange, 'reflect').playerBackstab.hit, true)
  assert.equal(event(exchange, 'reflect').step, 4)
})

test('暗影背刺的 2 點傷害無視防禦', () => {
  const guarded = duel({
    player: { heroId: 'H03', energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] },
    ai: { heroId: 'H02', hp: 10, energy: 4, hand: ['C03', 'C01', 'C04', 'C05'] },
  })
  const blocked = resolveExchange(guarded, act('C01', true, 'C03'), act('C03'))
  assert.equal(event(blocked, 'damage').toAi, 0)
  assert.equal(event(blocked, 'damage').aiEffectiveDef, 3)
  assert.deepEqual(event(blocked, 'reflect').playerBackstab, { guess: 'C03', hit: true, damage: 2, gained: 1 })
  assert.equal(blocked.ai.hp, 8)

  const partial = resolveExchange(
    duel({
      player: { heroId: 'H03', energy: 6, hand: ['C01', 'C02', 'C04', 'C05'] },
      ai: { heroId: 'H01', hp: 10, energy: 4, hand: ['C04', 'C01', 'C03', 'C05'] },
    }),
    act('C02', true, 'C04'),
    act('C04'),
  )
  assert.equal(event(partial, 'damage').toAi, 2)
  assert.equal(event(partial, 'damage').aiEffectiveDef, 1)
  assert.equal(event(partial, 'reflect').playerBackstab.damage, 2)
  assert.equal(partial.ai.hp, 6)
})

test('影賊可以猜發呆，但一定要猜一張牌；第 1 回合不能開技能', () => {
  const shadow = duel({
    turn: 2,
    player: { heroId: 'H03', energy: 8, hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  assert.equal(validateAction(shadow, 'player', act('C01', true, 'C05')).ok, true)
  assert.equal(validateAction(shadow, 'player', act('C01', true, null)).code, 'NEED_TARGET')
  assert.equal(validateAction(shadow, 'player', act('C01', true, 'C09')).code, 'BAD_TARGET')
  assert.equal(validateAction(shadow, 'player', act('C01', true, 'C03')).ok, true)

  const blind = duel({
    turn: 1,
    isRevealed: false,
    player: { heroId: 'H01', energy: 4, skillReadyTurn: 1 },
  })
  assert.equal(validateAction(blind, 'player', act('C01', true)).code, 'TURN1_LOCK')
  assert.equal(listLegalActions(blind, 'player').every((action) => !action.skill), true)
})

test('8.1 狂戰士誤選非攻擊牌會取消技能；血量必須大於 1', () => {
  const state = duel({ player: { heroId: 'H01', hp: 6, hand: ['C03', 'C05', 'C01', 'C02'] } })
  const cancelled = reconcileIntent(state, 'player', { cardId: 'C03', skill: true })
  assert.equal(cancelled.skill, false)
  assert.match(cancelled.notice, /已取消技能勾選/)
  const idle = reconcileIntent(state, 'player', { cardId: 'C05', skill: true })
  assert.equal(idle.skill, false)
  const kept = reconcileIntent(state, 'player', { cardId: 'C04', skill: true })
  assert.equal(kept.skill, true)
  assert.equal(validateAction(state, 'player', act('C03', true)).code, 'NOT_ATTACK_CARD')
  assert.equal(validateAction(state, 'player', act('C02', true)).ok, true)

  const low = duel({ player: { heroId: 'H01', hp: 1 } })
  assert.equal(validateAction(low, 'player', act('C01', true)).code, 'LOW_HP')
  assert.equal(skillAvailability(low, 'player').message, '血量不足')
  const edge = duel({ player: { heroId: 'H01', hp: 2 } })
  assert.equal(validateAction(edge, 'player', act('C01', true)).ok, true)
})

test('8.1 聖騎士滿血鎖定；能量要同時負擔卡費與技能費', () => {
  const full = duel({ player: { heroId: 'H02', hp: 10, energy: 9, hand: ['C05', 'C01', 'C03', 'C04'] } })
  assert.equal(validateAction(full, 'player', act('C05', true)).code, 'FULL_HP')
  assert.equal(skillAvailability(full, 'player').message, '血量已滿')
  const reconciled = reconcileIntent(full, 'player', { cardId: 'C05', skill: true })
  assert.equal(reconciled.skill, false)
  assert.equal(reconciled.notice, '血量已滿')

  const short = duel({ player: { heroId: 'H02', hp: 6, energy: 5, hand: ['C02', 'C01', 'C03', 'C04'] } })
  assert.equal(validateAction(short, 'player', act('C02', true)).code, 'LOW_ENERGY')
  assert.equal(validateAction(short, 'player', act('C02')).ok, true)
  const enough = duel({ player: { heroId: 'H02', hp: 6, energy: 6, hand: ['C02', 'C01', 'C03', 'C04'] } })
  assert.equal(validateAction(enough, 'player', act('C02', true)).ok, true)
  const tight = reconcileIntent(short, 'player', { cardId: 'C02', skill: true })
  assert.equal(tight.skill, false)
  assert.match(tight.notice, /能量不足/)
})

test('被動角色沒有主動技；冷卻中不能再放', () => {
  const chrono = duel({ turn: 3, player: { heroId: 'H04' } })
  assert.equal(skillAvailability(chrono, 'player').state, 'passive')
  assert.equal(validateAction(chrono, 'player', act('C01', true)).code, 'PASSIVE')

  const cooling = duel({ turn: 3, player: { heroId: 'H01', skillReadyTurn: 5 } })
  assert.equal(cooldownRemaining(cooling.player, 3), 2)
  assert.equal(validateAction(cooling, 'player', act('C01', true)).code, 'COOLDOWN')
  assert.equal(skillAvailability(cooling, 'player').message, '冷卻 2')
})

test('CD 2 於第 2 回合施放後，第 3、4 回合冷卻，第 5 回合可用', () => {
  const state = duel({
    player: { heroId: 'H01', hp: 10, energy: 8, hand: ['C01', 'C03', 'C04', 'C05'] },
    ai: { heroId: 'H04', energy: 8, hand: ['C05', 'C01', 'C03', 'C04'] },
  })
  applyActions(state, act('C01', true), act('C05'), mulberry32(1))
  assert.equal(state.turn, 3)
  assert.equal(state.player.skillReadyTurn, 5)
  assert.equal(cooldownRemaining(state.player, state.turn), 2)
  assert.equal(state.player.skillCooldownRemaining, 2)

  const attackOn = (turnState) => turnState.player.hand.find((id) => CARDS[id].isAttackCard)
  assert.equal(validateAction(state, 'player', act(attackOn(state), true)).ok, false)
  playCheap(state)
  assert.equal(state.turn, 4)
  assert.equal(cooldownRemaining(state.player, 4), 1)
  assert.equal(validateAction(state, 'player', act(attackOn(state), true)).ok, false)
  playCheap(state)
  assert.equal(state.turn, 5)
  assert.equal(cooldownRemaining(state.player, 5), 0)
  assert.equal(validateAction(state, 'player', act(attackOn(state), true)).ok, true)
})

test('CD 3 於第 2 回合施放後，最快第 6 回合可用', () => {
  const state = duel({
    player: { heroId: 'H02', hp: 6, energy: 8, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H04', hand: ['C05', 'C01', 'C03', 'C04'] },
  })
  const exchange = resolveExchange(state, act('C05', true), act('C05'))
  assert.equal(exchange.player.skillReadyTurn, 6)
  assert.equal(cooldownRemaining(exchange.player, 3), 3)
  assert.equal(cooldownRemaining(exchange.player, 4), 2)
  assert.equal(cooldownRemaining(exchange.player, 5), 1)
  assert.equal(cooldownRemaining(exchange.player, 6), 0)
})

test('第 1 回合雙方存活才揭露身分，並進入有自然回能的第 2 回合', () => {
  const state = duel({
    turn: 1,
    isRevealed: false,
    player: { heroId: 'H01', energy: 4, hp: 10 },
    ai: { heroId: 'H05', energy: 4, hp: 10, hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  const result = applyActions(state, act('C01'), act('C05'), mulberry32(8))
  assert.equal(result.reveal, true)
  assert.equal(state.isRevealed, true)
  assert.equal(state.turn, 2)
  assert.equal(state.phase, 'action')
  assert.equal(event(result.exchange, 'pay').player.energy, 3)
  assert.equal(state.player.energy, 4)
  assert.equal(state.player.hand.length, 4)
  assert.match(state.log.join('\n'), /身分揭露/)

  const fatal = duel({
    turn: 1,
    isRevealed: false,
    player: { hp: 1, energy: 4, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H04', hp: 10, energy: 4, hand: ['C01', 'C02', 'C03', 'C05'] },
  })
  const ended = applyActions(fatal, act('C05'), act('C01'), mulberry32(1))
  assert.equal(ended.reveal, false)
  assert.equal(fatal.isRevealed, false)
  assert.equal(fatal.outcome, 'defeat')
  assert.equal(fatal.turn, 1)
})

test('臨時攻防不會留到下一回合', () => {
  const first = duel({
    turn: 3,
    player: { heroId: 'H05', hand: ['C04', 'C01', 'C02', 'C03'] },
    ai: { heroId: 'H01', hand: ['C02', 'C01', 'C03', 'C04'] },
  })
  const on = resolveExchange(first, act('C04'), act('C02'))
  assert.equal(event(on, 'damage').toPlayer, 1)

  const second = duel({
    turn: 4,
    player: { heroId: 'H05', hand: ['C04', 'C01', 'C02', 'C03'] },
    ai: { heroId: 'H01', hand: ['C02', 'C01', 'C03', 'C04'] },
  })
  const off = resolveExchange(second, act('C04'), act('C02'))
  assert.equal(event(off, 'damage').toPlayer, 2)
})

test('隨機對局都會結束，且行動當下永遠有合法牌', () => {
  const heroes = ['H01', 'H02', 'H03', 'H04', 'H05']
  for (let seed = 1; seed <= 24; seed += 1) {
    const rng = mulberry32(seed)
    const state = createMatch({
      playerHeroId: heroes[seed % 5],
      aiHeroId: heroes[(seed * 3) % 5],
      rng,
    })
    let guard = 0
    while (state.phase !== 'gameover') {
      guard += 1
      assert.ok(guard < 80, `seed ${seed} 超過 80 回合仍未結束`)
      const actions = listLegalActions(state, 'player')
      assert.ok(actions.length > 0, `seed ${seed} 第 ${state.turn} 回合沒有合法牌`)
      const action = actions[Math.floor(rng() * actions.length)]
      applyActions(state, action, chooseFrom(state, rng), rng)
      if (state.phase === 'action') {
        assert.ok(state.player.hp > 0 && state.ai.hp > 0)
        assert.ok(state.player.energy >= 0 && state.player.energy <= 10)
        assert.ok(state.ai.energy >= 0 && state.ai.energy <= 10)
        assert.equal(new Set(state.player.hand).size, 4)
        assert.equal(new Set(state.ai.hand).size, 4)
      }
    }
    assert.ok(['victory', 'defeat', 'draw'].includes(state.outcome))
  }
})

test('只使用技能：聖騎士 3 能量不打出卡牌，攻 0 防 0 且不加能量', () => {
  const state = duel({
    player: { heroId: 'H02', hp: 6, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H01', hp: 10, energy: 4, hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  const only = { cardId: null, skill: true, targetId: null }
  assert.equal(validateAction(state, 'player', only).ok, true)
  assert.equal(validateAction(state, 'player', act('C01', true)).code, 'LOW_ENERGY')
  assert.equal(skillAvailability(state, 'player').state, 'ready')
  const actions = listLegalActions(state, 'player')
  assert.equal(actions.filter((action) => action.skill && !action.cardId).length, 1)
  assert.equal(actions.some((action) => action.skill && action.cardId), false)
  const exchange = resolveExchange(state, only, act('C01'))
  const damage = event(exchange, 'damage')
  const pay = event(exchange, 'pay')
  assert.equal(damage.playerAttack, 0)
  assert.equal(damage.playerDefense, 0)
  assert.equal(damage.toPlayer, 1)
  assert.equal(damage.toAi, 0)
  assert.equal(pay.player.gained, 0)
  assert.equal(pay.player.skillEnergy, 3)
  assert.equal(pay.player.cardCost, 0)
  assert.equal(pay.player.skillOnly, true)
  assert.equal(exchange.player.energy, 0)
  assert.equal(exchange.player.hp, 7)
  assert.equal(exchange.player.skillReadyTurn, 6)
  assert.equal(exchange.playerAction.skillOnly, true)
  const log = formatExchangeLog(2, 'H02', 'H01', exchange).join('\n')
  assert.match(log, /你只使用【聖光祝禱】（攻 0、防 0，不加能量）/)
  assert.match(log, /對手打出「輕擊」/)
})

test('只使用技能：影賊 1 能量猜中，步驟 ④ 造成 2 點穿透並回 1 能量', () => {
  const state = duel({
    player: { heroId: 'H04', hp: 10, energy: 4, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H03', hp: 8, energy: 1, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  const only = { cardId: null, skill: true, targetId: 'C02' }
  assert.equal(validateAction(state, 'ai', only).ok, true)
  assert.equal(validateAction(state, 'ai', act('C01', true, 'C02')).code, 'LOW_ENERGY')
  const exchange = resolveExchange(state, act('C02'), only)
  const damage = event(exchange, 'damage')
  assert.equal(damage.aiAttack, 0)
  assert.equal(damage.aiDefense, 0)
  assert.equal(damage.toAi, 3)
  assert.equal(damage.toPlayer, 0)
  assert.equal(event(exchange, 'pay').ai.gained, 0)
  assert.equal(event(exchange, 'pay').ai.skillEnergy, 1)
  assert.equal(event(exchange, 'pay').ai.energy, 0)
  assert.equal(event(exchange, 'reflect').aiBackstab.hit, true)
  assert.equal(exchange.ai.energy, 1)
  assert.equal(exchange.ai.hp, 5)
  assert.equal(exchange.player.hp, 8)
  assert.equal(exchange.ai.skillReadyTurn, 5)
  assert.equal(exchange.aiAction.skillOnly, true)
  const log = formatExchangeLog(2, 'H04', 'H03', exchange).join('\n')
  assert.match(log, /對手只使用【暗影背刺】（攻 0、防 0，不加能量）/)
  assert.match(log, /你打出「重擊」/)
  assert.match(log, /暗影背刺：對手猜中「重擊」，你受到 2 點穿透傷害/)
})

test('雙方都只使用技能時沒有卡牌傷害，回復生效，影賊對沒出牌的對手必定猜錯', () => {
  const state = duel({
    player: { heroId: 'H02', hp: 6, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H03', hp: 9, energy: 2, hand: ['C01', 'C02', 'C03', 'C04'] },
  })
  const exchange = resolveExchange(
    state,
    { cardId: null, skill: true, targetId: null },
    { cardId: null, skill: true, targetId: 'C03' },
  )
  const damage = event(exchange, 'damage')
  assert.equal(damage.toPlayer, 0)
  assert.equal(damage.toAi, 0)
  assert.equal(damage.playerDefense, 0)
  assert.equal(damage.aiDefense, 0)
  assert.equal(exchange.player.hp, 8)
  assert.equal(exchange.ai.hp, 9)
  assert.equal(exchange.player.energy, 0)
  assert.equal(exchange.ai.energy, 1)
  assert.equal(event(exchange, 'pay').player.gained, 0)
  assert.equal(event(exchange, 'pay').ai.gained, 0)
  assert.equal(event(exchange, 'reflect').toPlayer, 0)
  assert.equal(event(exchange, 'reflect').toAi, 0)
  assert.equal(event(exchange, 'reflect').aiBackstab.hit, false)
  const log = formatExchangeLog(2, 'H02', 'H03', exchange).join('\n')
  assert.match(log, /你只使用【聖光祝禱】/)
  assert.match(log, /對手只使用【暗影背刺】/)
})

test('只使用技能不加能量；同一回合改搭發呆仍會 +1', () => {
  const spec = {
    player: { heroId: 'H02', hp: 6, energy: 3, hand: ['C05', 'C01', 'C03', 'C04'] },
    ai: { heroId: 'H04', hp: 10, energy: 4, hand: ['C05', 'C01', 'C03', 'C04'] },
  }
  const only = resolveExchange(duel(spec), { cardId: null, skill: true, targetId: null }, act('C05'))
  const idle = resolveExchange(duel(spec), act('C05', true), act('C05'))
  assert.equal(event(only, 'pay').player.gained, 0)
  assert.equal(event(idle, 'pay').player.gained, 1)
  assert.equal(only.player.energy, 0)
  assert.equal(idle.player.energy, 1)
  assert.equal(only.player.hp, idle.player.hp)
})

test('只使用技能不開放給狂戰士、被動角色、盲局或能量不足', () => {
  const berserker = duel({ player: { heroId: 'H01', hp: 8, energy: 6, hand: ['C01', 'C02', 'C03', 'C04'] } })
  assert.equal(validateAction(berserker, 'player', { cardId: null, skill: true, targetId: null }).code, 'NEED_CARD')
  assert.equal(listLegalActions(berserker, 'player').some((action) => !action.cardId), false)

  const passive = duel({ turn: 3, player: { heroId: 'H05', energy: 6 } })
  assert.equal(validateAction(passive, 'player', { cardId: null, skill: true, targetId: null }).code, 'PASSIVE')
  assert.equal(listLegalActions(passive, 'player').some((action) => !action.cardId), false)

  const blind = duel({
    turn: 1,
    isRevealed: false,
    player: { heroId: 'H02', hp: 6, energy: 4, skillReadyTurn: 1 },
  })
  assert.equal(validateAction(blind, 'player', { cardId: null, skill: true, targetId: null }).code, 'TURN1_LOCK')

  const short = duel({ player: { heroId: 'H02', hp: 6, energy: 2, hand: ['C01', 'C02', 'C03', 'C04'] } })
  assert.equal(validateAction(short, 'player', { cardId: null, skill: true, targetId: null }).code, 'LOW_ENERGY')
  assert.equal(skillAvailability(short, 'player').message, '能量不足')

  const full = duel({ player: { heroId: 'H02', hp: 10, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] } })
  assert.equal(validateAction(full, 'player', { cardId: null, skill: true, targetId: null }).code, 'FULL_HP')

  const thief = duel({ player: { heroId: 'H03', energy: 2, hand: ['C01', 'C02', 'C03', 'C04'] } })
  assert.equal(validateAction(thief, 'player', { cardId: null, skill: true, targetId: null }).code, 'NEED_TARGET')
  assert.equal(validateAction(thief, 'player', { cardId: null, skill: true, targetId: 'C09' }).code, 'BAD_TARGET')
  const aimed = listLegalActions(thief, 'player').filter((action) => !action.cardId)
  assert.deepEqual(aimed.map((action) => action.targetId), ['C01', 'C02', 'C03', 'C04', 'C05'])
})

test('只使用技能沒有攻擊力，荊棘力場不會反傷', () => {
  const state = duel({
    turn: 3,
    player: { heroId: 'H02', hp: 6, energy: 3, hand: ['C01', 'C02', 'C03', 'C04'] },
    ai: { heroId: 'H05', hp: 8, energy: 4, hand: ['C01', 'C03', 'C04', 'C05'] },
  })
  const exchange = resolveExchange(state, { cardId: null, skill: true, targetId: null }, act('C03'))
  assert.equal(event(exchange, 'damage').toAi, 0)
  assert.equal(event(exchange, 'reflect').toPlayer, 0)
  assert.equal(event(exchange, 'reflect').toAi, 0)
  assert.equal(exchange.player.hp, 8)
})

function playCheap(state) {
  const playerCard = cheapestPlayable(state.player.hand, state.player.heroId, state.player.energy, state.turn)
  const aiCard = cheapestPlayable(state.ai.hand, state.ai.heroId, state.ai.energy, state.turn)
  return applyActions(state, act(playerCard), act(aiCard), mulberry32(state.turn + 11))
}

function chooseFrom(state, rng) {
  const actions = listLegalActions(state, 'ai')
  assert.ok(actions.length > 0)
  return actions[Math.floor(rng() * actions.length)]
}
