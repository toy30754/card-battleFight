/**
 * 對局計時。不碰 DOM、不讀寫儲存。
 * 回合與總時間都只計算玩家選牌的時間；結算、身分揭露、任何視窗開啟時暫停。
 * 總時間到且血量不同，立刻分勝負、這一手不打。血量相同則進入驟死。
 */

import { validateAction } from './engine.js'

export const TIME_UP_RESULT_TEXT = '時間到，血量較多者獲勝'
export const SUDDEN_RESULT_TEXT = '驟死戰分出勝負'
export const SUDDEN_DRAW_TEXT = '驟死戰中雙方同時倒下'

export const TIMER_PRESETS = [
  { id: 't15', turnSeconds: 15, matchSeconds: 150, label: '每回合 15 秒，總時間 2 分 30 秒' },
  { id: 't20', turnSeconds: 20, matchSeconds: 210, label: '每回合 20 秒，總時間 3 分 30 秒' },
  { id: 't30', turnSeconds: 30, matchSeconds: 300, label: '每回合 30 秒，總時間 5 分鐘' },
]

export const DEFAULT_PRESET_ID = 't20'

export function presetById(id) {
  return TIMER_PRESETS.find((item) => item.id === id)
    || TIMER_PRESETS.find((item) => item.id === DEFAULT_PRESET_ID)
}

/** 對局進行中沿用開局方案；選角與下一局才改用目前的選擇。 */
export function effectivePreset(chosenId, activeId, inMatch) {
  if (inMatch) return presetById(activeId || DEFAULT_PRESET_ID)
  return presetById(chosenId)
}

export function settingsTimingNote({ inMatch, chosenId, activeId, activeLabel }) {
  if (!inMatch) return '將套用在即將開始的對局。重新整理後回到預設。'
  if (chosenId !== activeId) return `本局仍使用「${activeLabel}」。更改會從下一局開始套用。`
  return '更改會從下一局開始套用。'
}

export function createClock(preset = presetById(DEFAULT_PRESET_ID)) {
  const turnLimitMs = preset.turnSeconds * 1000
  const matchLimitMs = preset.matchSeconds * 1000
  return {
    presetId: preset.id,
    turnLimitMs,
    matchLimitMs,
    turnRemainingMs: turnLimitMs,
    matchRemainingMs: matchLimitMs,
    suddenDeath: false,
  }
}

export function resetTurnClock(clock) {
  return { ...clock, turnRemainingMs: clock.turnLimitMs }
}

export function beginSuddenDeath(clock) {
  return {
    ...clock,
    suddenDeath: true,
    matchRemainingMs: 0,
    turnRemainingMs: clock.turnLimitMs,
  }
}

/** 結算演出、身分揭露、或任何視窗開著時，選牌計時暫停。對局已結束也不再走。 */
export function selectionPaused({ phase = 'action', presenting = false, modalOpen = false } = {}) {
  return phase !== 'action' || Boolean(presenting) || Boolean(modalOpen)
}

/**
 * 推進計時。paused 時兩個鐘都不動。
 * 總時間先歸零時，這一手不打（turnExpired 為 false）。
 * 驟死之後總時間停在 0，只走回合鐘，且不會再次判定時間到。
 */
export function tickClock(clock, elapsedMs, { paused = false } = {}) {
  const elapsed = Number.isFinite(elapsedMs) ? elapsedMs : 0
  if (paused || elapsed <= 0) {
    return { clock, turnExpired: false, matchExpired: false }
  }
  const turnLeft = clock.turnRemainingMs
  const matchLeft = clock.matchRemainingMs
  if (!clock.suddenDeath && matchLeft > 0 && matchLeft <= elapsed && matchLeft <= turnLeft) {
    return {
      clock: {
        ...clock,
        matchRemainingMs: 0,
        turnRemainingMs: turnLeft - matchLeft,
      },
      turnExpired: false,
      matchExpired: true,
    }
  }
  const consume = Math.min(elapsed, turnLeft)
  const turnRemainingMs = turnLeft - consume
  const matchRemainingMs = clock.suddenDeath ? 0 : Math.max(0, matchLeft - consume)
  return {
    clock: { ...clock, turnRemainingMs, matchRemainingMs },
    turnExpired: turnLeft > 0 && turnRemainingMs <= 0,
    matchExpired: false,
  }
}

export function formatClock(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(sec / 60)
  const seconds = sec % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function turnUrgent(ms) {
  return ms > 0 && ms <= 5000
}

export function matchUrgent(ms) {
  return ms > 0 && ms <= 30000
}

/** 手牌裡付得起、且不發動技能也合法的牌。維持手牌順序。 */
export function legalAffordableCards(state, side) {
  const hand = state?.[side]?.hand || []
  return hand.filter((cardId) => validateAction(state, side, { cardId, skill: false, targetId: null }).ok)
}

/** 回合時間到：隨機打出一張合法且付得起的牌。已勾選的技能一律放下，也不改走只使用技能。 */
export function timeoutAction(state, side, rng = Math.random) {
  const cards = legalAffordableCards(state, side)
  if (!cards.length) return null
  const roll = rng()
  const index = Math.min(cards.length - 1, Math.max(0, Math.floor(roll * cards.length)))
  return { cardId: cards[index], skill: false, targetId: null }
}

/** 總時間到。血量不同立刻分勝負；相同則進入驟死，這一手不打。 */
export function timeUpDecision(playerHp, aiHp) {
  if (playerHp === aiHp) return { suddenDeath: true, outcome: null, reason: null }
  return {
    suddenDeath: false,
    outcome: playerHp > aiHp ? 'victory' : 'defeat',
    reason: 'time',
  }
}

/**
 * 驟死回合結算之後。
 * 有人倒下依原本勝負（同時倒下為平手）；血量不同就分勝負；仍然相同就再打一回合。
 */
export function suddenDeathStep(playerHp, aiHp) {
  if (playerHp <= 0 || aiHp <= 0) {
    let outcome = 'draw'
    if (playerHp <= 0 && aiHp > 0) outcome = 'defeat'
    else if (aiHp <= 0 && playerHp > 0) outcome = 'victory'
    return { continue: false, outcome, reason: 'sudden' }
  }
  if (playerHp === aiHp) return { continue: true, outcome: null, reason: 'sudden' }
  return {
    continue: false,
    outcome: playerHp > aiHp ? 'victory' : 'defeat',
    reason: 'sudden',
  }
}
