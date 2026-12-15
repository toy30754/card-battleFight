import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { applyActions, makeState } from '../src/engine.js'
import { rulesModalHtml } from '../src/rules-view.js'
import {
  DEFAULT_PRESET_ID,
  SUDDEN_RESULT_TEXT,
  TIME_UP_RESULT_TEXT,
  TIMER_PRESETS,
  beginSuddenDeath,
  createClock,
  effectivePreset,
  formatClock,
  legalAffordableCards,
  matchUrgent,
  presetById,
  resetTurnClock,
  selectionPaused,
  settingsTimingNote,
  suddenDeathStep,
  tickClock,
  timeUpDecision,
  timeoutAction,
  turnUrgent,
} from '../src/timers.js'

function fighter(heroId, extra = {}) {
  return {
    heroId,
    hp: 10,
    energy: 4,
    hand: ['C01', 'C02', 'C03', 'C04'],
    skillReadyTurn: 2,
    ...extra,
  }
}

test('計時方案與預設是每回合 20 秒、總時間 3 分 30 秒', () => {
  assert.equal(TIMER_PRESETS.length, 3)
  assert.equal(DEFAULT_PRESET_ID, 't20')
  assert.deepEqual(TIMER_PRESETS.map((item) => item.label), [
    '每回合 15 秒，總時間 2 分 30 秒',
    '每回合 20 秒，總時間 3 分 30 秒',
    '每回合 30 秒，總時間 5 分鐘',
  ])
  assert.deepEqual(TIMER_PRESETS.map((item) => [item.turnSeconds, item.matchSeconds]), [
    [15, 150],
    [20, 210],
    [30, 300],
  ])
  const standard = presetById(DEFAULT_PRESET_ID)
  assert.equal(standard.turnSeconds, 20)
  assert.equal(standard.matchSeconds, 210)
  assert.equal(presetById('missing').id, 't20')
  const clock = createClock()
  assert.equal(clock.presetId, 't20')
  assert.equal(clock.turnRemainingMs, 20000)
  assert.equal(clock.matchRemainingMs, 210000)
  assert.equal(clock.suddenDeath, false)
  assert.equal(formatClock(150000), '2:30')
  assert.equal(formatClock(210000), '3:30')
  assert.equal(formatClock(300000), '5:00')
  assert.equal(formatClock(20000), '0:20')
  assert.equal(turnUrgent(5000), true)
  assert.equal(turnUrgent(5001), false)
  assert.equal(matchUrgent(30000), true)
  assert.equal(matchUrgent(30001), false)
})

test('對局中的計時沿用開局方案，下一局才改用新的選擇', () => {
  assert.equal(effectivePreset('t30', 't20', true).id, 't20')
  assert.equal(effectivePreset('t30', 't20', true).turnSeconds, 20)
  assert.equal(effectivePreset('t30', 't20', true).matchSeconds, 210)
  assert.equal(effectivePreset('t15', 't20', false).id, 't15')
  assert.equal(effectivePreset('t30', null, false).matchSeconds, 300)
  const active = presetById('t20')
  assert.equal(settingsTimingNote({ inMatch: false, chosenId: 't20', activeId: null, activeLabel: active.label }), '將套用在即將開始的對局。重新整理後回到預設。')
  assert.match(settingsTimingNote({
    inMatch: true,
    chosenId: 't30',
    activeId: 't20',
    activeLabel: active.label,
  }), /本局仍使用「每回合 20 秒，總時間 3 分 30 秒」。更改會從下一局開始套用。/)
  assert.equal(settingsTimingNote({
    inMatch: true,
    chosenId: 't20',
    activeId: 't20',
    activeLabel: active.label,
  }), '更改會從下一局開始套用。')
})

test('結算與視窗開啟時兩個計時都暫停', () => {
  const clock = createClock()
  const paused = tickClock(clock, 5000, { paused: true })
  assert.equal(paused.clock, clock)
  assert.equal(paused.turnExpired, false)
  assert.equal(paused.matchExpired, false)
  assert.equal(clock.turnRemainingMs, 20000)
  assert.equal(clock.matchRemainingMs, 210000)
  assert.equal(selectionPaused({ presenting: true, modalOpen: false }), true)
  assert.equal(selectionPaused({ presenting: false, modalOpen: true }), true)
  assert.equal(selectionPaused({ phase: 'gameover' }), true)
  assert.equal(selectionPaused({ phase: 'action', presenting: false, modalOpen: false }), false)

  const running = tickClock(clock, 1000)
  assert.equal(running.clock.turnRemainingMs, 19000)
  assert.equal(running.clock.matchRemainingMs, 209000)
  assert.equal(running.turnExpired, false)
  assert.equal(running.matchExpired, false)
  assert.equal(tickClock(running.clock, 0).clock, running.clock)
})

test('總時間先歸零時這一手不打，回合先歸零時只自動結束該回合', () => {
  const clock = createClock(presetById('t15'))
  const both = tickClock({ ...clock, turnRemainingMs: 4000, matchRemainingMs: 4000 }, 9000)
  assert.equal(both.matchExpired, true)
  assert.equal(both.turnExpired, false)
  assert.equal(both.clock.matchRemainingMs, 0)
  assert.equal(both.clock.turnRemainingMs, 0)

  const matchFirst = tickClock({ ...clock, turnRemainingMs: 8000, matchRemainingMs: 2000 }, 5000)
  assert.equal(matchFirst.matchExpired, true)
  assert.equal(matchFirst.turnExpired, false)
  assert.equal(matchFirst.clock.turnRemainingMs, 6000)
  assert.equal(matchFirst.clock.matchRemainingMs, 0)

  const turnFirst = tickClock({ ...clock, turnRemainingMs: 1000, matchRemainingMs: 5000 }, 4000)
  assert.equal(turnFirst.turnExpired, true)
  assert.equal(turnFirst.matchExpired, false)
  assert.equal(turnFirst.clock.turnRemainingMs, 0)
  assert.equal(turnFirst.clock.matchRemainingMs, 4000)
  assert.equal(tickClock(turnFirst.clock, 500).turnExpired, false)
})

test('總時間到依血量分勝負，血量相同進入驟死', () => {
  assert.deepEqual(timeUpDecision(7, 4), { suddenDeath: false, outcome: 'victory', reason: 'time' })
  assert.deepEqual(timeUpDecision(4, 7), { suddenDeath: false, outcome: 'defeat', reason: 'time' })
  assert.deepEqual(timeUpDecision(6, 6), { suddenDeath: true, outcome: null, reason: null })
  assert.equal(TIME_UP_RESULT_TEXT, '時間到，血量較多者獲勝')
})

test('驟死在血量仍相同時繼續，分出高下或擊倒才結束', () => {
  const tied = []
  let hp = 8
  for (let i = 0; i < 4; i += 1) {
    const step = suddenDeathStep(hp, hp)
    tied.push(step.continue)
    assert.equal(step.outcome, null)
  }
  assert.deepEqual(tied, [true, true, true, true])
  assert.deepEqual(suddenDeathStep(6, 5), { continue: false, outcome: 'victory', reason: 'sudden' })
  assert.deepEqual(suddenDeathStep(5, 6), { continue: false, outcome: 'defeat', reason: 'sudden' })
  assert.deepEqual(suddenDeathStep(0, 4), { continue: false, outcome: 'defeat', reason: 'sudden' })
  assert.deepEqual(suddenDeathStep(4, 0), { continue: false, outcome: 'victory', reason: 'sudden' })
  assert.deepEqual(suddenDeathStep(0, 0), { continue: false, outcome: 'draw', reason: 'sudden' })
  assert.equal(SUDDEN_RESULT_TEXT, '驟死戰分出勝負')

  const clock = beginSuddenDeath(resetTurnClock(createClock()))
  assert.equal(clock.suddenDeath, true)
  assert.equal(clock.matchRemainingMs, 0)
  assert.equal(clock.turnRemainingMs, 20000)
  const ticked = tickClock(clock, 1500)
  assert.equal(ticked.matchExpired, false)
  assert.equal(ticked.turnExpired, false)
  assert.equal(ticked.clock.matchRemainingMs, 0)
  assert.equal(ticked.clock.turnRemainingMs, 18500)
  const held = tickClock(ticked.clock, 4000, { paused: true })
  assert.equal(held.clock.turnRemainingMs, 18500)
})

test('回合時間到只從合法且付得起的牌裡隨機選，並放下技能', () => {
  const rich = makeState({
    turn: 2,
    isRevealed: true,
    player: fighter('H01', { hp: 8, energy: 4, hand: ['C02', 'C05', 'C01'] }),
    ai: fighter('H02'),
  })
  assert.deepEqual(legalAffordableCards(rich, 'player'), ['C02', 'C05', 'C01'])
  const seen = []
  for (const roll of [0, 0.34, 0.67, 0.99]) {
    const action = timeoutAction(rich, 'player', () => roll)
    assert.equal(action.skill, false)
    assert.equal(action.targetId, null)
    assert.ok(legalAffordableCards(rich, 'player').includes(action.cardId))
    seen.push(action.cardId)
  }
  assert.deepEqual(seen, ['C02', 'C05', 'C01', 'C01'])

  const poor = makeState({
    turn: 2,
    isRevealed: true,
    player: fighter('H02', { energy: 1, hand: ['C02', 'C04', 'C01', 'C03'] }),
    ai: fighter('H01'),
  })
  assert.deepEqual(legalAffordableCards(poor, 'player'), ['C01', 'C03'])
  for (let i = 0; i < 12; i += 1) {
    const action = timeoutAction(poor, 'player', () => i / 12)
    assert.equal(action.skill, false)
    assert.ok(['C01', 'C03'].includes(action.cardId))
    assert.equal(action.cardId === 'C02' || action.cardId === 'C04', false)
  }

  const discounted = makeState({
    turn: 3,
    isRevealed: true,
    player: fighter('H04', { energy: 0, hand: ['C02', 'C04', 'C01', 'C03'] }),
    ai: fighter('H05'),
  })
  assert.deepEqual(legalAffordableCards(discounted, 'player'), ['C01', 'C03'])

  const broke = makeState({
    turn: 2,
    isRevealed: true,
    player: fighter('H01', { energy: 0, hand: ['C02', 'C04'] }),
    ai: fighter('H02'),
  })
  assert.deepEqual(legalAffordableCards(broke, 'player'), [])
  assert.equal(timeoutAction(broke, 'player', () => 0), null)

  const skillOnly = makeState({
    turn: 2,
    isRevealed: true,
    player: fighter('H02', { hp: 8, energy: 3, hand: ['C02'] }),
    ai: fighter('H01', { hp: 8 }),
  })
  const plain = timeoutAction(skillOnly, 'player', () => 0)
  assert.deepEqual(plain, { cardId: 'C02', skill: false, targetId: null })
})

test('驟死已分出勝負時不再發下一回合的牌', () => {
  const state = makeState({
    turn: 3,
    isRevealed: true,
    player: fighter('H05', { hp: 6, energy: 4, hand: ['C01', 'C03', 'C04', 'C05'] }),
    ai: fighter('H04', { hp: 5, energy: 4, hand: ['C01', 'C03', 'C04', 'C05'] }),
  })
  const result = applyActions(
    state,
    { cardId: 'C05', skill: false, targetId: null },
    { cardId: 'C05', skill: false, targetId: null },
    () => 0.2,
    { advance: false },
  )
  assert.equal(result.exchange.outcome, null)
  assert.equal(state.phase, 'action')
  assert.equal(state.turn, 3)
  assert.equal(state.player.hp, 6)
  assert.equal(state.ai.hp, 5)
  assert.deepEqual(state.player.hand, ['C01', 'C03', 'C04', 'C05'])
  assert.equal(suddenDeathStep(state.player.hp, state.ai.hp).continue, false)
})

test('規則圖解說明計時、時間到與驟死', () => {
  const html = rulesModalHtml()
  assert.match(html, /data-rules-section="time"/)
  assert.match(html, /data-testid="rules-timer-presets"/)
  for (const preset of TIMER_PRESETS) assert.ok(html.includes(preset.label), preset.label)
  assert.ok(html.includes(TIME_UP_RESULT_TEXT))
  assert.ok(html.includes('驟死'))
  assert.ok(html.includes(SUDDEN_RESULT_TEXT))
  assert.ok(html.includes('0:20'))
  assert.ok(html.includes('3:30'))
  assert.equal(html.includes('localStorage') || html.includes('sessionStorage'), false)
})

test('單檔建置會收進計時模組', () => {
  const source = readFileSync(new URL('../scripts/build-single.js', import.meta.url), 'utf8')
  assert.match(source, /timers\.js/)
  const timers = readFileSync(new URL('../src/timers.js', import.meta.url), 'utf8')
  assert.equal(timers.includes('localStorage'), false)
  assert.equal(timers.includes('sessionStorage'), false)
})
