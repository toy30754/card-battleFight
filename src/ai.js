/**
 * 同時出牌的均衡電腦。
 * 只讀公開資訊：自己的手牌與角色、雙方血量／能量／冷卻／被動倒數、
 * 第 2 回合起已揭露的對手角色、能量能負擔的牌、角色傾向，以及已經打出的公開牌史。
 * 影賊的暗影背刺只依這些公開資訊猜牌。不讀對手當前手牌、不讀第 1 回合尚未揭露的角色、也不讀本回合尚未結算的出牌。
 *
 * 每一手都用與規則相同的六步結算做精確模擬，組成收益矩陣後跑後悔值配對，
 * 得到接近納許的混合策略；再依公開牌史把對手先驗稍微傾斜，但大部分權重留在均衡上。
 */

import { BACKSTAB_DAMAGE, BACKSTAB_ENERGY, CARDS, GUESS_IDS, HEROES } from './data.js'

/**
 * 影賊【暗影背刺】的猜牌方式：
 * informed（預設）：每個猜測都進收益矩陣，依公開的對手模型（可負擔的牌、角色傾向、公開牌史）求解，不偷看對手手牌與本回合出牌。
 * random：要不要施放仍由矩陣以「1/5 猜中」的期望值決定，施放時再從 5 張牌均勻抽一張來猜。
 */
let THIEF_GUESS = 'informed'
export function setThiefGuessMode(mode) {
  if (mode !== 'informed' && mode !== 'random') throw new Error(`未知的影賊猜牌方式：${mode}`)
  THIEF_GUESS = mode
}
export function getThiefGuessMode() {
  return THIEF_GUESS
}
/** 對手模型與隨機猜牌用的標記：猜哪張還沒決定，以 1/5 猜中計算期望值。 */
export const RANDOM_GUESS = 'RANDOM'
import { allowsSkillOnly, listLegalActions } from './engine.js'

const BASE = { C01: 52, C02: 48, C03: 40, C04: 50, C05: 36 }
const PERSONALITY = {
  H01: { C01: 8, C02: 18, C03: -6, C04: 2, C05: -10 },
  H02: { C01: -6, C02: -12, C03: 12, C04: 4, C05: 22 },
  H03: { C01: 6, C02: 0, C03: 2, C04: 4, C05: 10 },
  H04: { C01: 8, C02: 2, C03: 0, C04: 6, C05: 8 },
  H05: { C01: -2, C02: -8, C03: 24, C04: 10, C05: 6 },
}

/** 第 1 回合的輕微性格，只調整混合比例，不看對手身分。 */
const TURN1_BIAS = {
  H01: { C01: 1.05, C02: 2.7, C03: 0.38, C04: 0.9, C05: 0.28 },
  H02: { C01: 0.92, C02: 0.78, C03: 1.05, C04: 1.08, C05: 2.45 },
  H03: { C01: 1.16, C02: 0.96, C03: 0.92, C04: 1.04, C05: 1.08 },
  H04: { C01: 1.12, C02: 1.02, C03: 0.9, C04: 1.1, C05: 1.04 },
  H05: { C01: 0.9, C02: 0.8, C03: 1.28, C04: 1.12, C05: 0.96 },
}

/**
 * 自我對弈調過的權重。血量差與斬殺仍由精確模擬主導，
 * 下面的情境項只在模擬打平時計入角色節奏。
 */
export const WEIGHTS = {
  hp: 58,
  energy: 9,
  win: 680,
  loss: -680,
  draw: -6,
  nextLethal: 42,
  threat: 24,
  sealGuard: 118,
  sealHeavy: 146,
  sealedSelf: 28,
  chronoSetup: 14,
  thornSetup: 12,
  skillSoon: 9,
  vsChronoDef: 46,
  vsThornBank: 46,
  vsThornCaution: 48,
  vsZerker: 52,
  thornGuard: 24,
  thornCounter: 12,
  thornIdle: 52,
  chronoHeavy: 24,
  chronoCounter: 14,
  antiBurst: 82,
  guardWaste: 62,
  healthyChip: 18,
  lowHpSkill: 220,
  adapt: 0.18,
  iters: 32,
  epsilon: 0.04,
}

const MAX_ACT = 36
const EMPTY_CARD = { id: '', cost: 0, energyGain: 0, attack: 0, defense: 0, isAttackCard: false }

function playedCard(action) {
  return action?.cardId ? CARDS[action.cardId] : EMPTY_CARD
}
const PAY = new Float64Array(MAX_ACT * MAX_ACT)
const ROW_R = new Float64Array(MAX_ACT)
const COL_R = new Float64Array(MAX_ACT)
const ROW_SUM = new Float64Array(MAX_ACT)
const COL_SUM = new Float64Array(MAX_ACT)
const ROW_P = new Float64Array(MAX_ACT)
const COL_P = new Float64Array(MAX_ACT)
const ROW_V = new Float64Array(MAX_ACT)
const COL_V = new Float64Array(MAX_ACT)

export function setWeights(partial) {
  Object.assign(WEIGHTS, partial)
}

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

function passiveNow(turn) {
  return turn >= 3 && turn % 3 === 0
}

function cardCostOf(heroId, card, turn) {
  if (!card?.id) return 0
  if (heroId === 'H04' && passiveNow(turn)) return card.cost > 0 ? card.cost - 1 : 0
  return card.cost
}

/**
 * 與引擎相同的六步結算，但不配置事件物件。
 * me / opp 都是純數值視角，呼叫端決定哪一邊是「自己」。
 */
export function exchangePreview(myHeroId, oppHeroId, myHp, myEn, oppHp, oppEn, myAction, oppAction, turn) {
  const myCard = playedCard(myAction)
  const oppCard = playedCard(oppAction)
  const myHero = myHeroId ? HEROES[myHeroId] : null
  const oppHero = oppHeroId ? HEROES[oppHeroId] : null
  const passive = passiveNow(turn)
  let mHp = myHp
  let oHp = oppHp
  let mEn = myEn - cardCostOf(myHeroId, myCard, turn)
  let oEn = oppEn - cardCostOf(oppHeroId, oppCard, turn)
  const mySkill = Boolean(myAction.skill) && myHero && myHero.triggerType !== 'PASSIVE_TURN'
  const oppSkill = Boolean(oppAction.skill) && oppHero && oppHero.triggerType !== 'PASSIVE_TURN'
  if (mySkill) {
    mEn -= myHero.energyCost
    mHp -= myHero.hpCost
  }
  if (oppSkill) {
    oEn -= oppHero.energyCost
    oHp -= oppHero.hpCost
  }
  if (myCard.energyGain) mEn = Math.min(10, mEn + myCard.energyGain)
  if (oppCard.energyGain) oEn = Math.min(10, oEn + oppCard.energyGain)
  if (mySkill && myHeroId === 'H02') mHp = Math.min(10, mHp + 2)
  if (oppSkill && oppHeroId === 'H02') oHp = Math.min(10, oHp + 2)

  let myAtk = myCard.attack
  let myDef = myCard.defense
  let myPierce = 0
  let oppAtk = oppCard.attack
  let oppDef = oppCard.defense
  let oppPierce = 0
  if (mySkill && myHeroId === 'H01') {
    myAtk += 1
    myPierce = 1
  }
  if (oppSkill && oppHeroId === 'H01') {
    oppAtk += 1
    oppPierce = 1
  }
  if (passive && myHeroId === 'H05') myDef += 1
  if (passive && oppHeroId === 'H05') oppDef += 1
  const dmgToMe = Math.max(0, oppAtk - Math.max(0, myDef - oppPierce))
  const dmgToOpp = Math.max(0, myAtk - Math.max(0, oppDef - myPierce))
  mHp -= dmgToMe
  oHp -= dmgToOpp
  if (myHeroId === 'H05' && passive && oppCard.attack > 0 && dmgToMe === 0) oHp -= 1
  if (oppHeroId === 'H05' && passive && myCard.attack > 0 && dmgToOpp === 0) mHp -= 1

  if (mySkill && myHeroId === 'H03' && oppCard.id && oppCard.id === myAction.targetId) {
    oHp -= BACKSTAB_DAMAGE
    mEn = Math.min(10, mEn + BACKSTAB_ENERGY)
  }
  if (oppSkill && oppHeroId === 'H03' && myCard.id && myCard.id === oppAction.targetId) {
    mHp -= BACKSTAB_DAMAGE
    oEn = Math.min(10, oEn + BACKSTAB_ENERGY)
  }
  const mySeal = null
  const oppSeal = null
  return { myHp: mHp, oppHp: oHp, myEn: mEn, oppEn: oEn, mySeal, oppSeal }
}

function valueOf(preview, myHeroId, oppHeroId, myAction, turn, startHp, skillReadyTurn, oppEnergy, oppSkillReady) {
  const W = WEIGHTS
  const myCard = playedCard(myAction)
  if (preview.myHp <= 0 && preview.oppHp <= 0) return W.draw
  if (preview.oppHp <= 0 && preview.myHp > 0) return W.win + preview.myHp * 3
  if (preview.myHp <= 0) return W.loss

  const nextTurn = turn + 1
  const nextPassive = passiveNow(nextTurn)
  const myNextE = Math.min(10, preview.myEn + 1)
  const oppNextE = Math.min(10, preview.oppEn + 1)
  const heavyCost = myHeroId === 'H04' && nextPassive ? 2 : 3
  let burst = myNextE >= heavyCost ? 3 : (myNextE >= (myHeroId === 'H04' && nextPassive ? 0 : 1) ? 1 : 0)
  const skillStillUp = !myAction.skill && skillReadyTurn <= nextTurn
  if (myHeroId === 'H01' && skillStillUp && preview.myHp > 1 && myNextE >= heavyCost) burst += 1
  let score = (preview.myHp - preview.oppHp) * W.hp
  score += (myNextE - oppNextE) * W.energy
  if (preview.oppHp <= burst) score += W.nextLethal
  const incoming = oppNextE >= 3 && preview.oppSeal !== 'C02' ? 3 : (oppNextE >= 1 ? 1 : 0)
  if (preview.myHp <= incoming) score -= W.threat
  if (preview.oppSeal === 'C03' && preview.oppHp > 4 && myNextE >= heavyCost) score += W.sealGuard
  if (preview.oppSeal === 'C02' && oppEnergy >= 4 && startHp <= 5) score += W.sealHeavy
  if (!myAction.cardId && myAction.skill && preview.oppSeal && myNextE < heavyCost) {
    if (preview.oppSeal === 'C02' && oppEnergy >= 3) score += 36
    else if (preview.oppSeal === 'C03') score += 28
    else score += 12
  }
  if (preview.mySeal === 'C02') score -= W.sealedSelf
  if (skillStillUp && myHeroId && HEROES[myHeroId].triggerType !== 'PASSIVE_TURN') score += W.skillSoon
  if (nextPassive && myHeroId === 'H04' && myNextE >= 2) score += W.chronoSetup
  if (nextPassive && myHeroId === 'H05' && preview.myHp >= 4) score += W.thornSetup
  if (myHeroId === 'H01' && myAction.skill && startHp < 3) score -= W.lowHpSkill

  if (oppHeroId === 'H04' && passiveNow(turn) && myCard.id === 'C03') score += W.vsChronoDef
  if (oppHeroId === 'H05' && passiveNow(turn)) {
    if (myCard.id === 'C05') score += W.vsThornBank
    if (myCard.attack >= 3 && !myAction.skill) score -= W.vsThornCaution
  }
  if (oppSkillReady && (myCard.id === 'C03' || myCard.id === 'C04')) {
    score += myCard.id === 'C03' ? W.vsZerker : W.vsZerker * 0.45
  }
  if (myHeroId === 'H05' && passiveNow(turn)) {
    if (oppEnergy >= 3 && myCard.id === 'C03') score += W.thornGuard
    if (oppEnergy >= 3 && myCard.id === 'C04') score += W.thornCounter
    if (oppEnergy < 3 && myCard.id === 'C05') score += W.thornIdle
  }
  if (myHeroId === 'H04' && passiveNow(turn)) {
    if (myCard.id === 'C02') score += W.chronoHeavy
    if (myCard.id === 'C04') score += W.chronoCounter
  }
  return score
}

function canSkillOnly(model, turn) {
  if (!model || model.hidden || !model.heroId || turn < 2) return false
  const hero = HEROES[model.heroId]
  if (!allowsSkillOnly(hero)) return false
  if (model.skillReadyTurn > turn) return false
  if (hero.id === 'H02' && model.hp >= 10) return false
  if (hero.hpCost > 0 && model.hp <= hero.hpCost) return false
  return model.energy >= hero.energyCost
}

function canDeclare(heroId, hp, energy, card, turn, skillReadyTurn) {
  if (!heroId || turn < 2) return false
  const hero = HEROES[heroId]
  if (hero.triggerType === 'PASSIVE_TURN') return false
  if (skillReadyTurn > turn) return false
  if (hero.requiresAttackCard && !card.isAttackCard) return false
  if (hero.hpCost > 0 && hp <= hero.hpCost) return false
  if (hero.id === 'H02' && hp >= 10) return false
  const cost = cardCostOf(heroId, card, turn)
  return energy >= cost + hero.energyCost
}

function otherSide(side) {
  return side === 'ai' ? 'player' : 'ai'
}

function historyTilt(state, mySide) {
  const hist = state.publicHistory || []
  const counts = { C01: 0, C02: 0, C03: 0, C04: 0, C05: 0 }
  let n = 0
  for (let i = 0; i < hist.length; i += 1) {
    const cardId = mySide === 'ai' ? hist[i].playerCard : hist[i].aiCard
    if (counts[cardId] !== undefined) {
      counts[cardId] += 1
      n += 1
    }
  }
  return { counts, n }
}

/**
 * 對手模型只使用公開欄位。第 1 回合連對手物件都不讀，避免偷看身分、血量或手牌。
 */
function publicOpponent(state, mySide) {
  if (state.turn < 2) {
    return {
      heroId: null,
      hp: 10,
      energy: 4,
      skillReadyTurn: 99,
      lastSealedCardId: null,
      lastGuaranteedCardId: null,
      hidden: true,
    }
  }
  const opp = state[otherSide(mySide)]
  return {
    heroId: opp.heroId,
    hp: opp.hp,
    energy: opp.energy,
    skillReadyTurn: opp.skillReadyTurn,
    lastSealedCardId: opp.lastSealedCardId,
    lastGuaranteedCardId: opp.lastGuaranteedCardId,
    hidden: false,
  }
}

function opponentActions(model, turn, tilt) {
  const actions = []
  const weights = []
  const sealed = model.lastSealedCardId
  const guaranteed = model.lastGuaranteedCardId
  const ids = ['C01', 'C02', 'C03', 'C04', 'C05']
  for (let i = 0; i < ids.length; i += 1) {
    const cardId = ids[i]
    if (sealed && cardId === sealed) continue
    const card = CARDS[cardId]
    const cost = cardCostOf(model.heroId, card, turn)
    if (model.energy < cost) continue
    let inclusion = sealed ? 1 : 0.8
    if (!sealed && guaranteed && cardId === guaranteed) inclusion = 1
    else if (!sealed && guaranteed) inclusion = 0.75
    let habit = 1
    if (tilt.n >= 1) {
      const rate = (tilt.counts[cardId] || 0) / tilt.n
      habit = Math.max(0.4, Math.min(2.6, 1 + 1.8 * (rate - 0.2)))
    }
    const plain = inclusion * habit
    actions.push({ cardId, skill: false, targetId: null })
    weights.push(plain)
    if (!canDeclare(model.heroId, model.hp, model.energy, card, turn, model.skillReadyTurn)) continue
    if (model.heroId === 'H03') {
      actions.push({ cardId, skill: true, targetId: RANDOM_GUESS })
      weights.push(plain * 0.6)
    } else {
      let skillW = 0.45
      if (model.heroId === 'H01') skillW = model.hp > 4 ? 0.7 : 0.2
      if (model.heroId === 'H02') skillW = model.hp <= 6 ? 0.75 : 0.15
      actions.push({ cardId, skill: true, targetId: null })
      weights.push(plain * skillW)
    }
  }
  if (canSkillOnly(model, turn)) {
    const hero = HEROES[model.heroId]
    const tight = model.energy < hero.energyCost + 1
    if (hero.id === 'H03') {
      actions.push({ cardId: null, skill: true, targetId: RANDOM_GUESS })
      weights.push(tight ? 0.4 : 0.12)
    } else {
      let weight = tight ? 0.45 : 0.12
      if (hero.id === 'H02') {
        if (model.hp <= 3) weight = tight ? 1.15 : 0.5
        else if (model.hp <= 6) weight = tight ? 0.8 : 0.22
        else weight = tight ? 0.16 : 0.05
      }
      actions.push({ cardId: null, skill: true, targetId: null })
      weights.push(weight)
    }
  }
  if (!actions.length) {
    actions.push({ cardId: 'C05', skill: false, targetId: null })
    weights.push(1)
  }
  return { actions, weights }
}

function normalizeInto(src, dest, n) {
  let sum = 0
  for (let i = 0; i < n; i += 1) {
    const v = src[i] > 0 ? src[i] : 0
    dest[i] = v
    sum += v
  }
  if (sum <= 0) {
    const u = 1 / n
    for (let i = 0; i < n; i += 1) dest[i] = u
    return
  }
  for (let i = 0; i < n; i += 1) dest[i] /= sum
}

function regretMatch(rows, cols) {
  const iters = WEIGHTS.iters
  ROW_R.fill(0, 0, rows)
  COL_R.fill(0, 0, cols)
  ROW_SUM.fill(0, 0, rows)
  COL_SUM.fill(0, 0, cols)
  for (let t = 0; t < iters; t += 1) {
    normalizeInto(ROW_R, ROW_P, rows)
    normalizeInto(COL_R, COL_P, cols)
    let rowExp = 0
    for (let i = 0; i < rows; i += 1) {
      let v = 0
      const base = i * cols
      for (let j = 0; j < cols; j += 1) v += COL_P[j] * PAY[base + j]
      ROW_V[i] = v
      rowExp += ROW_P[i] * v
    }
    let colExp = 0
    for (let j = 0; j < cols; j += 1) {
      let v = 0
      for (let i = 0; i < rows; i += 1) v += ROW_P[i] * PAY[i * cols + j]
      COL_V[j] = v
      colExp += COL_P[j] * v
    }
    for (let i = 0; i < rows; i += 1) {
      ROW_R[i] += ROW_V[i] - rowExp
      ROW_SUM[i] += ROW_P[i]
    }
    for (let j = 0; j < cols; j += 1) {
      COL_R[j] += colExp - COL_V[j]
      COL_SUM[j] += COL_P[j]
    }
  }
  normalizeInto(ROW_SUM, ROW_P, rows)
  normalizeInto(COL_SUM, COL_P, cols)
}

function softmaxBlend(values, n, temp) {
  let max = values[0]
  for (let i = 1; i < n; i += 1) if (values[i] > max) max = values[i]
  let sum = 0
  for (let i = 0; i < n; i += 1) {
    const e = Math.exp((values[i] - max) / temp)
    ROW_V[i] = e
    sum += e
  }
  for (let i = 0; i < n; i += 1) ROW_V[i] /= sum
}

/** 猜牌還沒決定（RANDOM）時，把猜中與猜錯以 1/5、4/5 加權。 */
function guessBranches(action, targetCard) {
  if (!action.skill || action.targetId !== RANDOM_GUESS) return [[action, 1]]
  const miss = { ...action, targetId: targetCard === GUESS_IDS[0] ? GUESS_IDS[1] : GUESS_IDS[0] }
  if (!targetCard) return [[miss, 1]]
  const p = 1 / GUESS_IDS.length
  return [[{ ...action, targetId: targetCard }, p], [miss, 1 - p]]
}

function expectedCell(cell, myAction, oppAction) {
  if (myAction.targetId !== RANDOM_GUESS && oppAction.targetId !== RANDOM_GUESS) return cell(myAction, oppAction)
  let total = 0
  for (const [m, pm] of guessBranches(myAction, oppAction.cardId)) {
    for (const [o, po] of guessBranches(oppAction, myAction.cardId)) total += pm * po * cell(m, o)
  }
  return total
}

function analyze(state, side) {
  const self = state[side]
  let mine = listLegalActions(state, side)
  if (self.heroId === 'H03' && THIEF_GUESS === 'random') {
    mine = mine
      .filter((action) => !action.skill || action.targetId === GUESS_IDS[0])
      .map((action) => (action.skill ? { ...action, targetId: RANDOM_GUESS } : action))
  }
  if (!mine.length) {
    return {
      actions: [{ cardId: self.hand[0] || 'C05', skill: false, targetId: null }],
      probabilities: [1],
      ev: [0],
    }
  }
  const model = publicOpponent(state, side)
  const tilt = state.turn < 2 ? { counts: {}, n: 0 } : historyTilt(state, side)
  const opp = opponentActions(model, state.turn, tilt)
  const rows = mine.length
  const cols = opp.actions.length
  if (rows > MAX_ACT || cols > MAX_ACT) {
    mine.length = Math.min(mine.length, MAX_ACT)
    opp.actions.length = Math.min(opp.actions.length, MAX_ACT)
  }
  const rowN = mine.length
  const colN = opp.actions.length
  const oppEnergyForBurst = model.energy
  const oppSkillReady = model.heroId === 'H01' && state.turn >= 2 && model.skillReadyTurn <= state.turn && model.hp > 1
  for (let i = 0; i < rowN; i += 1) {
    for (let j = 0; j < colN; j += 1) {
      const cell = (myAction, oppAction) => valueOf(
        exchangePreview(
          self.heroId,
          model.heroId,
          self.hp,
          self.energy,
          model.hp,
          model.energy,
          myAction,
          oppAction,
          state.turn,
        ),
        self.heroId,
        model.heroId,
        myAction,
        state.turn,
        self.hp,
        self.skillReadyTurn,
        oppEnergyForBurst,
        oppSkillReady,
      )
      let score = expectedCell(cell, mine[i], opp.actions[j])
      const acted = mine[i].cardId ? CARDS[mine[i].cardId] : null
      if (oppEnergyForBurst >= 3 && self.hp <= 5 && mine[i].cardId === 'C03') score += WEIGHTS.antiBurst
      if (oppEnergyForBurst < 3 && mine[i].cardId === 'C03') score -= WEIGHTS.guardWaste
      if (acted && self.hp >= 8 && oppEnergyForBurst < 3 && acted.attack > 0 && !(self.heroId === 'H05' && (state.turn % 3 === 0))) {
        score += WEIGHTS.healthyChip
      }
      PAY[i * colN + j] = score
    }
  }
  regretMatch(rowN, colN)
  let adapt = 0
  if (tilt.n >= 1) {
    let maxRate = 0
    const keys = ['C01', 'C02', 'C03', 'C04', 'C05']
    for (let k = 0; k < keys.length; k += 1) {
      const rate = (tilt.counts[keys[k]] || 0) / tilt.n
      if (rate > maxRate) maxRate = rate
    }
    adapt = Math.min(0.55, WEIGHTS.adapt + Math.max(0, maxRate - 0.28) * 0.9)
  }
  if (adapt > 0) {
    let priorSum = 0
    for (let j = 0; j < colN; j += 1) priorSum += opp.weights[j]
    for (let i = 0; i < rowN; i += 1) {
      let v = 0
      const base = i * colN
      for (let j = 0; j < colN; j += 1) v += (opp.weights[j] / priorSum) * PAY[base + j]
      ROW_V[i] = v
    }
    softmaxBlend(ROW_V, rowN, 8)
    for (let i = 0; i < rowN; i += 1) ROW_P[i] = (1 - adapt) * ROW_P[i] + adapt * ROW_V[i]
  }
  if (state.turn < 2) {
    const bias = TURN1_BIAS[self.heroId] || {}
    for (let i = 0; i < rowN; i += 1) ROW_P[i] *= bias[mine[i].cardId] || 1
  }
  const eps = WEIGHTS.epsilon
  let mass = 0
  for (let i = 0; i < rowN; i += 1) {
    ROW_P[i] = (1 - eps) * ROW_P[i] + eps / rowN
    mass += ROW_P[i]
  }
  const probabilities = new Array(rowN)
  const ev = new Array(rowN)
  for (let i = 0; i < rowN; i += 1) {
    probabilities[i] = ROW_P[i] / mass
    let expected = 0
    const base = i * colN
    for (let j = 0; j < colN; j += 1) expected += COL_P[j] * PAY[base + j]
    ev[i] = expected
  }
  return { actions: mine, probabilities, ev }
}

function sameAction(a, b) {
  return a.cardId === b.cardId && Boolean(a.skill) === Boolean(b.skill) && (a.targetId || null) === (b.targetId || null)
}

function predictsDefense(opp, turn) {
  if (!opp || opp.hidden) return false
  if (opp.hp <= 4) return true
  if (opp.heroId === 'H05' && passiveNow(turn)) return true
  if (opp.energy >= 3 && opp.hp <= 6) return true
  return false
}

function reasonsFor(state, action) {
  const self = state.ai
  const hero = HEROES[self.heroId]
  const card = action.cardId ? CARDS[action.cardId] : null
  const turn = state.turn
  const opp = turn < 2 ? null : state.player
  if (!card) {
    const reasons = []
    if (action.skill) reasons.push('skill-only')
    if (hero.id === 'H02' && action.skill && self.hp <= 6) reasons.push('paladin-heal')
    if (hero.id === 'H02' && action.skill && opp && opp.energy < 3) reasons.push('paladin-safe-window')
    if (hero.id === 'H03' && action.skill) {
      if (opp && opp.energy >= 4 && self.hp <= 5 && action.targetId === 'C02') reasons.push('seal-heavy')
      else if (action.targetId === 'C03') reasons.push('seal-guard')
    }
    return reasons
  }
  const reasons = []
  const attack = card.attack + (action.skill && hero.id === 'H01' ? 1 : 0)
  if (opp && opp.hp <= 1 && attack >= opp.hp) reasons.push('lethal')
  else if (opp && opp.hp <= 3 && attack >= opp.hp) reasons.push('lethal-swing')
  else if (opp && opp.hp <= 3 && card.attack > 0) reasons.push('pressure-low-hp')
  if (opp && opp.energy >= 3 && self.hp <= 5 && card.id === 'C03') reasons.push('anti-burst')
  if (opp && opp.energy < 3 && card.id === 'C03') reasons.push('guard-low-value')
  if (hero.id === 'H01' && action.skill) {
    if (self.hp < 3) reasons.push('berserker-conserve')
    else if (self.hp > 4 && (card.id === 'C02' || predictsDefense(opp, turn))) reasons.push('berserker-break')
    else if (self.hp > 4 && card.isAttackCard) reasons.push('berserker-press')
  }
  if (hero.id === 'H02' && action.skill && self.hp <= 6) {
    reasons.push('paladin-heal')
    if (card.id === 'C03' || card.id === 'C04') reasons.push('paladin-with-defense')
    if (opp && opp.energy < 3) reasons.push('paladin-safe-window')
  }
  if (hero.id === 'H03' && action.skill) {
    const high = opp && opp.energy >= 4 && self.hp <= 5
    if (high && action.targetId === 'C02') reasons.push('seal-heavy')
    else if (action.targetId === 'C03') reasons.push('seal-guard')
  }
  if (hero.id === 'H04' && passiveNow(turn)) {
    if (card.id === 'C02') reasons.push('chrono-heavy')
    if (card.id === 'C04') reasons.push('chrono-counter')
    if (card.id === 'C01') reasons.push('chrono-light-base')
  }
  if (hero.id === 'H05' && passiveNow(turn)) {
    if (opp && opp.energy >= 3 && card.id === 'C03') reasons.push('thorn-guard')
    if (opp && opp.energy >= 3 && card.id === 'C04') reasons.push('thorn-counter')
    if (opp && opp.energy < 3 && card.id === 'C05') reasons.push('thorn-idle')
  }
  if (opp && passiveNow(turn) && opp.heroId === 'H04' && card.id === 'C03') reasons.push('vs-chrono-def')
  if (opp && passiveNow(turn) && opp.heroId === 'H05') {
    if (card.id === 'C05') reasons.push('vs-thorn-bank')
    if (card.attack >= 3) reasons.push('vs-thorn-caution')
  }
  if (opp && opp.heroId === 'H01' && turn >= 2 && opp.skillReadyTurn <= turn && opp.hp > 1 && opp.energy >= 1) {
    if (card.id === 'C03') reasons.push('vs-zerker-guard')
    if (card.id === 'C04') reasons.push('vs-zerker-counter')
  }
  return reasons
}

function sampleMix(actions, probabilities, rng) {
  const order = actions.map((_, index) => index)
  const actionKey = (action) => `${action.cardId || 'skill'}:${action.targetId || ''}`
  order.sort((a, b) => probabilities[b] - probabilities[a] || actionKey(actions[a]).localeCompare(actionKey(actions[b])))
  let cursor = rng()
  for (let k = 0; k < order.length; k += 1) {
    cursor -= probabilities[order[k]]
    if (cursor < 0) return actions[order[k]]
  }
  return actions[order[0]]
}

export function decisionProfile(state, side = 'ai') {
  const solved = analyze(state, side)
  return {
    actions: solved.actions.map((action) => ({ ...action })),
    probabilities: solved.probabilities.slice(),
    ev: solved.ev.slice(),
  }
}

export function scoreAction(state, action) {
  const solved = analyze(state, 'ai')
  let score = -1e9
  for (let i = 0; i < solved.actions.length; i += 1) {
    if (sameAction(solved.actions[i], action)) {
      score = solved.ev[i]
      break
    }
  }
  return { score, reasons: reasonsFor(state, action) }
}

export function chooseAction(state, side, rng = Math.random) {
  const solved = analyze(state, side)
  const picked = sampleMix(solved.actions, solved.probabilities, rng)
  if (picked.targetId === RANDOM_GUESS) {
    return { ...picked, targetId: GUESS_IDS[Math.floor(rng() * GUESS_IDS.length)] }
  }
  return picked
}

export function chooseAiAction(state, rng = Math.random) {
  return chooseAction(state, 'ai', rng)
}

export { PERSONALITY, BASE }
