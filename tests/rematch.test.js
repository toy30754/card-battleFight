import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blindView, chooseAiAction } from '../src/ai.js'
import { musicForView } from '../src/audio-cues.js'
import { HEROES, HERO_LIST } from '../src/data.js'
import {
  cooldownRemaining,
  createMatch,
  makeState,
  pickOpponentId,
  skillAvailability,
  validateAction,
} from '../src/engine.js'
import { skillPopupHtml } from '../src/skill-popup.js'

const HERO_IDS = HERO_LIST.map((hero) => hero.id)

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

function scripted(values) {
  let index = 0
  return () => {
    const value = values[index]
    index += 1
    return value
  }
}

function dirtyMatch(aiHeroId) {
  const state = makeState({
    turn: 7,
    isRevealed: true,
    player: {
      heroId: 'H01',
      hp: 1,
      energy: 0,
      skillReadyTurn: 12,
      skillCooldownRemaining: 4,
      sealedCardNextTurn: 'C02',
      lastSealedCardId: 'C04',
      hand: ['C01'],
    },
    ai: {
      heroId: aiHeroId,
      hp: 2,
      energy: 9,
      skillReadyTurn: 11,
      skillCooldownRemaining: 3,
      sealedCardNextTurn: 'C03',
      guaranteedCardNextTurn: 'C01',
      lastSealedCardId: 'C04',
      lastGuaranteedCardId: 'C02',
      hand: ['C05'],
    },
    log: ['舊戰況不該留到下一局'],
  })
  state.phase = 'gameover'
  state.outcome = 'victory'
  state.publicHistory = [{ turn: 6, playerCard: 'C02', aiCard: 'C01' }]
  state.turnNotice = '舊回合提示'
  return state
}

test('再來一局重抽不同對手，且新對手的對局狀態是乾淨的', () => {
  for (const previous of HERO_IDS) {
    const pool = HERO_IDS.filter((id) => id !== previous)
    const picks = [0, 0.25, 0.5, 0.75].map((n) => pickOpponentId(scripted([n]), { excludeId: previous }))
    assert.deepEqual(picks, pool, previous)
  }

  const counts = Object.fromEntries(HERO_IDS.map((id) => [id, 0]))
  const checked = new Set()
  const iterations = 200
  for (let i = 0; i < iterations; i += 1) {
    const previous = HERO_IDS[i % HERO_IDS.length]
    const dirty = dirtyMatch(previous)
    const rng = mulberry32(i + 1)
    const aiHeroId = pickOpponentId(rng, { excludeId: dirty.ai.heroId })
    assert.notEqual(aiHeroId, previous)
    assert.ok(HERO_IDS.includes(aiHeroId))
    counts[aiHeroId] += 1

    const fresh = createMatch({ playerHeroId: dirty.player.heroId, aiHeroId, rng })
    assert.equal(fresh.player.heroId, 'H01')
    assert.equal(fresh.ai.heroId, aiHeroId)
    assert.equal(fresh.turn, 1)
    assert.equal(fresh.isRevealed, false)
    assert.equal(fresh.phase, 'action')
    assert.equal(fresh.outcome, null)
    assert.equal(fresh.turnNotice, '')
    assert.deepEqual(fresh.publicHistory, [])
    assert.equal(fresh.log.some((line) => line.includes('舊戰況')), false)
    assert.match(fresh.log.join('\n'), /盲局/)

    for (const side of ['player', 'ai']) {
      const fighter = fresh[side]
      assert.equal(fighter.hp, 10)
      assert.equal(fighter.energy, 4)
      assert.equal(fighter.skillReadyTurn, 2)
      assert.equal(fighter.skillCooldownRemaining, 0)
      assert.equal(cooldownRemaining(fighter, fresh.turn), 0)
      assert.equal(fighter.sealedCardNextTurn, null)
      assert.equal(fighter.guaranteedCardNextTurn, null)
      assert.equal(fighter.lastSealedCardId, null)
      assert.equal(fighter.lastGuaranteedCardId, null)
      assert.equal(fighter.hand.length, 4)
      assert.equal(new Set(fighter.hand).size, 4)
    }
    const availability = skillAvailability(fresh, 'ai')
    if (HEROES[aiHeroId].triggerType === 'PASSIVE_TURN') {
      assert.equal(availability.state, 'passive')
      assert.equal(availability.countdown.nextTurn, 3)
      assert.equal(availability.countdown.remaining, 2)
    } else {
      assert.equal(availability.state, 'locked')
      assert.equal(availability.message, '第 2 回合解鎖')
    }

    const view = blindView(fresh)
    assert.equal(view.aiHeroId, aiHeroId)
    assert.equal(view.hp, 10)
    assert.equal(view.energy, 4)
    assert.equal(view.opponentHp, 10)
    assert.equal('opponentHeroId' in view, false)

    const blindPopup = skillPopupHtml({ blind: !fresh.isRevealed, who: '對手' })
    assert.match(blindPopup, /身分未揭曉/)
    assert.equal(blindPopup.includes(HEROES[aiHeroId].name), false)
    assert.equal(blindPopup.includes(HEROES[aiHeroId].skillName), false)
    assert.equal(blindPopup.includes(HEROES[previous].name), false)

    const revealedPopup = skillPopupHtml({
      hero: HEROES[fresh.ai.heroId],
      fighter: fresh.ai,
      turn: fresh.turn,
      who: '對手',
    })
    assert.ok(revealedPopup.includes(HEROES[aiHeroId].skillName))
    if (aiHeroId !== previous) assert.equal(revealedPopup.includes(HEROES[previous].skillName), false)
    if (HEROES[aiHeroId].triggerType === 'PASSIVE_TURN') {
      assert.match(revealedPopup, /被動/)
    } else {
      assert.match(revealedPopup, /尚未解鎖/)
      assert.equal(revealedPopup.includes('尚餘'), false)
    }

    const restarted = musicForView({
      screen: 'battle',
      turn: fresh.turn,
      playerHp: fresh.player.hp,
      aiHp: fresh.ai.hp,
      climax: false,
    })
    assert.equal(restarted.track, 'M02')
    assert.equal(restarted.climax, false)

    if (!checked.has(aiHeroId)) {
      const action = chooseAiAction(fresh, mulberry32(99))
      assert.equal(validateAction(fresh, 'ai', action).ok, true)
      assert.equal(action.skill, false)
      assert.equal(HEROES[fresh.ai.heroId].id, aiHeroId)
      checked.add(aiHeroId)
    }
  }

  for (const id of HERO_IDS) assert.ok(counts[id] >= 15, `${id} 只出現 ${counts[id]} 次`)
  assert.equal(checked.size, HERO_IDS.length)
})

test('重新選角後的開局仍從全部角色隨機抽，包含鏡像與上一局對手', () => {
  const full = [0, 0.2, 0.4, 0.6, 0.8].map((n) => pickOpponentId(scripted([n])))
  assert.deepEqual(full, HERO_IDS)

  const seen = new Set()
  for (let i = 0; i < 400; i += 1) seen.add(pickOpponentId(mulberry32(1000 + i)))
  assert.deepEqual([...seen].sort(), [...HERO_IDS].sort())
})
