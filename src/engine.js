/**
 * 純規則引擎。不碰 DOM、不讀寫儲存。
 *
 * 結算嚴格遵守企畫書 6 道優先序：
 * ① 消耗與回能（先套用時空法師減費）
 * ② 戰前回復與數值修正
 * ③ 攻防傷害、雙方同步扣血
 * ④ 荊棘反傷、影賊暗影背刺（猜中：2 點穿透傷害、回 1 能量）
 * ⑤ 狀態預約與冷卻啟動
 * ⑥ 勝負檢查
 *
 * 冷卻：CD N 表示施放後需完整間隔 N 個回合。
 * 例：CD 2 於第 2 回合施放，第 3、4 回合冷卻，第 5 回合可再用。
 * 實作上記 skillReadyTurn = 施放回合 + N + 1。
 *
 * 只使用技能：能量主動技且不綁特定牌（聖騎士、影賊）可以不打出卡牌。
 * 該方攻 0、防 0，不獲得發呆的能量。狂戰士仍須搭配攻擊牌；被動角色沒有此動作。
 */

import {
  BACKSTAB_DAMAGE,
  BACKSTAB_ENERGY,
  CARDS,
  CARD_LIST,
  HEROES,
  HERO_LIST,
  MAX_ENERGY,
  MAX_HP,
  SEALABLE_IDS,
  START_ENERGY,
  START_HP,
} from './data.js'

export { CARDS, CARD_LIST, HEROES, HERO_LIST, SEALABLE_IDS }

export function shuffle(list, rng) {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

export function isPassiveTurn(turn) {
  return turn >= 3 && turn % 3 === 0
}

export function passiveCountdown(turn) {
  if (turn % 3 === 0) {
    return { active: true, remaining: 0, nextTurn: turn, text: '本回合發動' }
  }
  const nextTurn = turn + (3 - (turn % 3))
  const remaining = nextTurn - turn
  return { active: false, remaining, nextTurn, text: `距發動尚餘 ${remaining} 回合` }
}

export function adjustedCost(heroId, cardId, turn) {
  const card = CARDS[cardId]
  if (!card) return 0
  if (heroId === 'H04' && isPassiveTurn(turn)) return Math.max(0, card.cost - 1)
  return card.cost
}

/** 第 2 回合起才有冷卻語意；第 1 回合的鎖定另計。 */
export function cooldownRemaining(fighter, turn) {
  if (!fighter || turn < 2) return 0
  return Math.max(0, fighter.skillReadyTurn - turn)
}

export function makeFighter(heroId, overrides = {}) {
  if (!HEROES[heroId]) throw new Error(`未知角色：${heroId}`)
  return {
    heroId,
    hp: START_HP,
    maxHp: MAX_HP,
    energy: START_ENERGY,
    maxEnergy: MAX_ENERGY,
    skillReadyTurn: 2,
    skillCooldownRemaining: 0,
    sealedCardNextTurn: null,
    guaranteedCardNextTurn: null,
    lastSealedCardId: null,
    lastGuaranteedCardId: null,
    hand: [],
    ...overrides,
  }
}

export function makeState({ turn = 1, isRevealed = false, player, ai, log = [] } = {}) {
  const fighter = (value) => {
    if (typeof value === 'string') return makeFighter(value)
    return makeFighter(value.heroId, value)
  }
  return {
    turn,
    isRevealed,
    phase: 'action',
    outcome: null,
    log: [...log],
    publicHistory: [],
    turnNotice: '',
    player: fighter(player),
    ai: fighter(ai),
  }
}

function fail(code, message) {
  return { ok: false, code, message }
}

function pass() {
  return { ok: true, code: 'OK', message: '' }
}

/** 能量主動技、且技能本身不要求搭配某一類牌，才可以不打出卡牌。 */
export function allowsSkillOnly(hero) {
  return Boolean(
    hero
    && hero.triggerType === 'ACTIVE_ENERGY'
    && hero.energyCost > 0
    && !hero.requiresAttackCard,
  )
}

export function skillAvailability(state, side) {
  const self = state[side]
  const hero = HEROES[self.heroId]
  if (hero.triggerType === 'PASSIVE_TURN') {
    const countdown = passiveCountdown(state.turn)
    return { state: 'passive', message: countdown.text, countdown }
  }
  if (state.turn < 2) return { state: 'locked', message: '第 2 回合解鎖' }
  const remaining = cooldownRemaining(self, state.turn)
  if (remaining > 0) {
    return {
      state: 'cooldown',
      message: `冷卻 ${remaining}`,
      remaining,
      readyTurn: self.skillReadyTurn,
    }
  }
  if (hero.id === 'H02' && self.hp >= self.maxHp) return { state: 'locked', message: '血量已滿' }
  if (hero.hpCost > 0 && self.hp <= hero.hpCost) return { state: 'locked', message: '血量不足' }
  if (allowsSkillOnly(hero)) {
    const paired = self.hand.some((id) => self.energy >= adjustedCost(self.heroId, id, state.turn) + hero.energyCost)
    if (!paired && self.energy < hero.energyCost) return { state: 'locked', message: '能量不足' }
    return { state: 'ready', message: hero.skillName }
  }
  if (self.hand.length === 0) return { state: 'locked', message: '沒有手牌' }
  const minCard = Math.min(...self.hand.map((id) => adjustedCost(self.heroId, id, state.turn)))
  if (self.energy < minCard + hero.energyCost) return { state: 'locked', message: '能量不足' }
  return { state: 'ready', message: hero.skillName }
}

function validateSkillOnly(state, side, action) {
  const self = state[side]
  const hero = HEROES[self.heroId]
  if (state.turn < 2) return fail('TURN1_LOCK', '第 2 回合解鎖')
  if (hero.triggerType === 'PASSIVE_TURN') return fail('PASSIVE', '此角色沒有可發動的主動技能')
  if (!allowsSkillOnly(hero)) {
    return fail('NEED_CARD', hero.requiresAttackCard ? '燃血破擊必須搭配攻擊牌' : '此技能不能單獨使用')
  }
  if (cooldownRemaining(self, state.turn) > 0) return fail('COOLDOWN', '技能冷卻中')
  if (hero.hpCost > 0 && self.hp <= hero.hpCost) return fail('LOW_HP', '血量不足以施放技能')
  if (hero.id === 'H02' && self.hp >= self.maxHp) return fail('FULL_HP', '血量已滿')
  if (self.energy < hero.energyCost) return fail('LOW_ENERGY', '能量不足')
  if (hero.id === 'H03') {
    if (!action.targetId) return fail('NEED_TARGET', '請選擇要猜的牌')
    if (!SEALABLE_IDS.includes(action.targetId)) return fail('BAD_TARGET', '未知的卡牌')
  }
  return pass()
}

export function validateAction(state, side, action) {
  if (!action || (!action.cardId && !action.skill)) return fail('NO_CARD', '請選擇一張卡牌')
  if (!action.cardId) return validateSkillOnly(state, side, action)
  const self = state[side]
  const hero = HEROES[self.heroId]
  const card = CARDS[action.cardId]
  if (!card) return fail('NO_CARD', '未知的卡牌')
  if (!self.hand.includes(action.cardId)) return fail('NOT_IN_HAND', '手牌中沒有這張牌')

  const cardCost = adjustedCost(self.heroId, card.id, state.turn)
  if (!action.skill) {
    if (self.energy < cardCost) return fail('LOW_ENERGY', '能量不足')
    return pass()
  }

  if (state.turn < 2) return fail('TURN1_LOCK', '第 2 回合解鎖')
  if (hero.triggerType === 'PASSIVE_TURN') return fail('PASSIVE', '此角色沒有可發動的主動技能')
  if (cooldownRemaining(self, state.turn) > 0) return fail('COOLDOWN', '技能冷卻中')
  if (hero.requiresAttackCard && !card.isAttackCard) {
    return fail('NOT_ATTACK_CARD', '燃血破擊僅能搭配輕擊、重擊或反擊架勢')
  }
  if (hero.hpCost > 0 && self.hp <= hero.hpCost) return fail('LOW_HP', '血量不足以施放技能')
  if (hero.id === 'H02' && self.hp >= self.maxHp) return fail('FULL_HP', '血量已滿')
  if (self.energy < cardCost + hero.energyCost) return fail('LOW_ENERGY', '能量不足')
  if (hero.id === 'H03') {
    if (!action.targetId) return fail('NEED_TARGET', '請選擇要猜的牌')
    if (!SEALABLE_IDS.includes(action.targetId)) return fail('BAD_TARGET', '未知的卡牌')
  }
  return pass()
}

export function reconcileIntent(state, side, intent) {
  const self = state[side]
  const hero = HEROES[self.heroId]
  let skill = Boolean(intent?.skill)
  let targetId = intent?.targetId || null
  let notice = null
  const card = intent?.cardId ? CARDS[intent.cardId] : null

  if (skill && state.turn < 2) {
    skill = false
    notice = '第 2 回合解鎖'
  }
  if (skill && hero.triggerType === 'PASSIVE_TURN') {
    skill = false
    notice = '此角色的技能會自動發動'
  }
  if (skill && cooldownRemaining(self, state.turn) > 0) {
    skill = false
    notice = '技能冷卻中'
  }
  if (skill && hero.requiresAttackCard && card && !card.isAttackCard) {
    skill = false
    notice = '燃血破擊僅能搭配輕擊、重擊或反擊架勢，已取消技能勾選'
  }
  if (skill && hero.id === 'H02' && self.hp >= self.maxHp) {
    skill = false
    notice = '血量已滿'
  }
  if (skill && hero.hpCost > 0 && self.hp <= hero.hpCost) {
    skill = false
    notice = '血量不足以施放技能'
  }
  if (skill && card) {
    const total = adjustedCost(self.heroId, card.id, state.turn) + hero.energyCost
    if (self.energy < total) {
      skill = false
      notice = '能量不足，已取消技能勾選'
    }
  }
  if (skill && !card && allowsSkillOnly(hero) && self.energy < hero.energyCost) {
    skill = false
    notice = '能量不足，已取消技能勾選'
  }
  if (skill && hero.id === 'H03' && targetId && !SEALABLE_IDS.includes(targetId)) {
    skill = false
    targetId = null
    notice = '未知的卡牌'
  }
  if (!skill) targetId = null
  return { cardId: intent?.cardId || null, skill, targetId, notice }
}

export function listLegalActions(state, side) {
  const self = state[side]
  const hero = HEROES[self.heroId]
  const actions = []
  for (const cardId of self.hand) {
    const plain = { cardId, skill: false, targetId: null }
    if (validateAction(state, side, plain).ok) actions.push(plain)
    if (hero.triggerType === 'PASSIVE_TURN') continue
    if (hero.id === 'H03') {
      for (const targetId of SEALABLE_IDS) {
        const aimed = { cardId, skill: true, targetId }
        if (validateAction(state, side, aimed).ok) actions.push(aimed)
      }
    } else {
      const skilled = { cardId, skill: true, targetId: null }
      if (validateAction(state, side, skilled).ok) actions.push(skilled)
    }
  }
  if (allowsSkillOnly(hero)) {
    if (hero.id === 'H03') {
      for (const targetId of SEALABLE_IDS) {
        const aimed = { cardId: null, skill: true, targetId }
        if (validateAction(state, side, aimed).ok) actions.push(aimed)
      }
    } else {
      const only = { cardId: null, skill: true, targetId: null }
      if (validateAction(state, side, only).ok) actions.push(only)
    }
  }
  return actions
}

export function drawHand(sealed, guaranteed, rng) {
  let seal = sealed || null
  let guar = guaranteed || null
  if (seal && guar && seal === guar) {
    seal = null
    guar = null
  }
  const pool = CARD_LIST.map((card) => card.id).filter((id) => id !== seal)
  let hand
  if (guar && pool.includes(guar)) {
    const rest = pool.filter((id) => id !== guar)
    hand = [guar, ...shuffle(rest, rng).slice(0, 3)]
  } else {
    hand = shuffle(pool, rng).slice(0, 4)
  }
  return shuffle(hand, rng)
}

export function beginTurn(state, rng) {
  const notices = []
  if (state.turn >= 2) {
    let gained = false
    for (const side of ['player', 'ai']) {
      const before = state[side].energy
      state[side].energy = Math.min(MAX_ENERGY, state[side].energy + 1)
      if (state[side].energy !== before) gained = true
      state[side].skillCooldownRemaining = cooldownRemaining(state[side], state.turn)
    }
    notices.push(gained ? '雙方自然回能 +1。' : '能量已達上限 10，自然回能被捨棄。')
  }

  for (const side of ['player', 'ai']) {
    const fighter = state[side]
    const sealed = fighter.sealedCardNextTurn
    const guaranteed = fighter.guaranteedCardNextTurn
    fighter.hand = drawHand(sealed, guaranteed, rng)
    fighter.lastSealedCardId = sealed
    fighter.lastGuaranteedCardId = guaranteed
    fighter.sealedCardNextTurn = null
    fighter.guaranteedCardNextTurn = null
    if (side === 'player' && sealed) {
      notices.push(`你被封印：本回合抽不到「${CARDS[sealed].name}」。`)
    }
    if (side === 'player' && guaranteed && guaranteed !== sealed) {
      notices.push(`你本回合必定持有「${CARDS[guaranteed].name}」。`)
    }
    if (side === 'ai' && sealed) {
      notices.push(`對手被封印：本回合沒有「${CARDS[sealed].name}」。`)
    }
  }

  state.turnNotice = notices.join('')
  if (state.turn >= 2 && notices.length) {
    state.log.push(`第 ${state.turn} 回合開始：${notices.join('')}`)
  }
  return state
}

/**
 * 開局對手從五名角色均勻隨機，允許與玩家同角。
 * 再來一局傳入上一局的對手 id 時，從其餘角色均勻重抽，保證換人。
 * 鏡像是否允許只沿用開局規則，不另外排除玩家本人。
 */
export function pickOpponentId(rng, { excludeId } = {}) {
  const pool = HERO_LIST.map((hero) => hero.id).filter((id) => id !== excludeId)
  if (!pool.length) throw new Error('沒有可選的對手')
  return pool[Math.floor(rng() * pool.length)]
}

export function createMatch({ playerHeroId, aiHeroId, rng }) {
  const state = makeState({ turn: 1, isRevealed: false, player: playerHeroId, ai: aiHeroId })
  beginTurn(state, rng)
  state.log.push('對局開始。第 1 回合為盲局，雙方隱藏身分，主動技能鎖定。')
  return state
}

function combatStats(hero, action, card, turn) {
  let attack = card ? card.attack : 0
  let defense = card ? card.defense : 0
  let pierce = 0
  if (action.skill && card && hero.id === 'H01') {
    attack += 1
    pierce += 1
  }
  if (hero.id === 'H05' && isPassiveTurn(turn)) defense += 1
  return { attack, defense, pierce }
}

function strikeDamage(attacker, defender) {
  const effectiveDef = Math.max(0, defender.defense - attacker.pierce)
  const damage = Math.max(0, attacker.attack - effectiveDef)
  return { effectiveDef, damage }
}

/**
 * 純函數：給定雙方行動，回傳結算後的雙方狀態與事件。
 * 不抽下一回合的牌、不推進回合數。
 */
export function resolveExchange(state, playerAction, aiAction) {
  const playerCheck = validateAction(state, 'player', playerAction)
  const aiCheck = validateAction(state, 'ai', aiAction)
  if (!playerCheck.ok || !aiCheck.ok) {
    const error = new Error(playerCheck.ok ? aiCheck.message : playerCheck.message)
    error.code = playerCheck.ok ? aiCheck.code : playerCheck.code
    error.player = playerCheck
    error.ai = aiCheck
    throw error
  }

  const turn = state.turn
  const player = {
    ...state.player,
    hand: [...state.player.hand],
  }
  const ai = {
    ...state.ai,
    hand: [...state.ai.hand],
  }
  const pHero = HEROES[player.heroId]
  const aHero = HEROES[ai.heroId]
  const pCard = playerAction.cardId ? CARDS[playerAction.cardId] : null
  const aCard = aiAction.cardId ? CARDS[aiAction.cardId] : null
  const events = []

  events.push({
    step: 0,
    type: 'show',
    playerCard: pCard ? pCard.id : null,
    aiCard: aCard ? aCard.id : null,
    playerSkill: Boolean(playerAction.skill),
    aiSkill: Boolean(aiAction.skill),
    playerSkillOnly: Boolean(playerAction.skill) && !pCard,
    aiSkillOnly: Boolean(aiAction.skill) && !aCard,
    playerTarget: playerAction.targetId || null,
    aiTarget: aiAction.targetId || null,
  })

  const paySide = (fighter, hero, action, card) => {
    const baseCost = card ? card.cost : 0
    const cardCost = card ? adjustedCost(hero.id, card.id, turn) : 0
    fighter.energy -= cardCost
    let skillEnergy = 0
    let skillHp = 0
    if (action.skill && hero.triggerType !== 'PASSIVE_TURN') {
      skillEnergy = hero.energyCost
      skillHp = hero.hpCost
      fighter.energy -= skillEnergy
      fighter.hp -= skillHp
    }
    let gained = 0
    if (card && card.energyGain) {
      const before = fighter.energy
      fighter.energy = Math.min(MAX_ENERGY, fighter.energy + card.energyGain)
      gained = fighter.energy - before
    }
    return {
      baseCost,
      cardCost,
      discounted: Boolean(card) && cardCost !== baseCost,
      skillEnergy,
      skillHp,
      gained,
      skillOnly: !card,
      energy: fighter.energy,
      hp: fighter.hp,
    }
  }

  const playerPay = paySide(player, pHero, playerAction, pCard)
  const aiPay = paySide(ai, aHero, aiAction, aCard)
  events.push({ step: 1, type: 'pay', player: playerPay, ai: aiPay })

  let playerHeal = 0
  let aiHeal = 0
  if (playerAction.skill && pHero.id === 'H02') {
    const before = player.hp
    player.hp = Math.min(MAX_HP, player.hp + 2)
    playerHeal = player.hp - before
  }
  if (aiAction.skill && aHero.id === 'H02') {
    const before = ai.hp
    ai.hp = Math.min(MAX_HP, ai.hp + 2)
    aiHeal = ai.hp - before
  }
  const playerMods = combatStats(pHero, playerAction, pCard, turn)
  const aiMods = combatStats(aHero, aiAction, aCard, turn)
  events.push({
    step: 2,
    type: 'mods',
    player: { ...playerMods, heal: playerHeal, hp: player.hp },
    ai: { ...aiMods, heal: aiHeal, hp: ai.hp },
  })

  const hitAi = strikeDamage(playerMods, aiMods)
  const hitPlayer = strikeDamage(aiMods, playerMods)
  player.hp -= hitPlayer.damage
  ai.hp -= hitAi.damage
  events.push({
    step: 3,
    type: 'damage',
    toPlayer: hitPlayer.damage,
    toAi: hitAi.damage,
    playerHp: player.hp,
    aiHp: ai.hp,
    playerEffectiveDef: hitPlayer.effectiveDef,
    aiEffectiveDef: hitAi.effectiveDef,
    playerAttack: playerMods.attack,
    aiAttack: aiMods.attack,
    playerDefense: playerMods.defense,
    aiDefense: aiMods.defense,
    playerPierce: playerMods.pierce,
    aiPierce: aiMods.pierce,
  })

  let reflectToPlayer = 0
  let reflectToAi = 0
  const cardAttack = (card) => (card ? card.attack : 0)
  if (pHero.id === 'H05' && isPassiveTurn(turn) && cardAttack(aCard) > 0 && hitPlayer.damage === 0) {
    reflectToAi = 1
  }
  if (aHero.id === 'H05' && isPassiveTurn(turn) && cardAttack(pCard) > 0 && hitAi.damage === 0) {
    reflectToPlayer = 1
  }
  player.hp -= reflectToPlayer
  ai.hp -= reflectToAi

  // 暗影背刺：與荊棘同在步驟 ④，攻防傷害之後、勝負檢查之前。只技能的對手沒有出牌，必定猜錯。
  const backstab = (fighter, hero, action, oppCard) => {
    if (!action.skill || hero.id !== 'H03') return null
    const hit = Boolean(oppCard) && oppCard.id === action.targetId
    let gained = 0
    if (hit) {
      const before = fighter.energy
      fighter.energy = Math.min(MAX_ENERGY, fighter.energy + BACKSTAB_ENERGY)
      gained = fighter.energy - before
    }
    return { guess: action.targetId, hit, damage: hit ? BACKSTAB_DAMAGE : 0, gained }
  }
  const playerBackstab = backstab(player, pHero, playerAction, aCard)
  const aiBackstab = backstab(ai, aHero, aiAction, pCard)
  if (playerBackstab) ai.hp -= playerBackstab.damage
  if (aiBackstab) player.hp -= aiBackstab.damage
  events.push({
    step: 4,
    type: 'reflect',
    toPlayer: reflectToPlayer,
    toAi: reflectToAi,
    playerBackstab,
    aiBackstab,
    playerHp: player.hp,
    aiHp: ai.hp,
  })

  let playerSeal = null
  let playerGuarantee = null
  let aiSeal = null
  let aiGuarantee = null
  const cancelled = Boolean(playerSeal && aiSeal && playerSeal === aiSeal)
  if (cancelled) {
    playerSeal = null
    playerGuarantee = null
    aiSeal = null
    aiGuarantee = null
  }
  player.sealedCardNextTurn = playerSeal
  player.guaranteedCardNextTurn = playerGuarantee
  ai.sealedCardNextTurn = aiSeal
  ai.guaranteedCardNextTurn = aiGuarantee

  if (playerAction.skill && pHero.triggerType !== 'PASSIVE_TURN') {
    player.skillReadyTurn = turn + pHero.cooldown + 1
  }
  if (aiAction.skill && aHero.triggerType !== 'PASSIVE_TURN') {
    ai.skillReadyTurn = turn + aHero.cooldown + 1
  }
  events.push({
    step: 5,
    type: 'status',
    cancelled,
    playerSeal,
    playerGuarantee,
    aiSeal,
    aiGuarantee,
    playerReadyTurn: player.skillReadyTurn,
    aiReadyTurn: ai.skillReadyTurn,
  })

  let outcome = null
  if (player.hp <= 0 && ai.hp <= 0) outcome = 'draw'
  else if (ai.hp <= 0) outcome = 'victory'
  else if (player.hp <= 0) outcome = 'defeat'
  events.push({ step: 6, type: 'outcome', outcome })

  return {
    player,
    ai,
    events,
    outcome,
    playerAction: {
      cardId: playerAction.cardId || null,
      skill: Boolean(playerAction.skill),
      targetId: playerAction.targetId || null,
      skillOnly: Boolean(playerAction.skill) && !playerAction.cardId,
    },
    aiAction: {
      cardId: aiAction.cardId || null,
      skill: Boolean(aiAction.skill),
      targetId: aiAction.targetId || null,
      skillOnly: Boolean(aiAction.skill) && !aiAction.cardId,
    },
  }
}

function copyResolved(target, resolved) {
  target.hp = resolved.hp
  target.energy = resolved.energy
  target.skillReadyTurn = resolved.skillReadyTurn
  target.sealedCardNextTurn = resolved.sealedCardNextTurn
  target.guaranteedCardNextTurn = resolved.guaranteedCardNextTurn
}

function playClause(who, hero, action) {
  const card = action.cardId ? CARDS[action.cardId] : null
  if (!card && action.skill) return `${who}只使用【${hero.skillName}】（攻 0、防 0，不加能量）`
  const skill = action.skill ? `，並施放【${hero.skillName}】` : ''
  return `${who}打出「${card.name}」${skill}`
}

export function formatExchangeLog(turn, playerHeroId, aiHeroId, exchange) {
  const pHero = HEROES[playerHeroId]
  const aHero = HEROES[aiHeroId]
  const lines = [`第 ${turn} 回合：${playClause('你', pHero, exchange.playerAction)}；${playClause('對手', aHero, exchange.aiAction)}。`]

  const pay = exchange.events.find((event) => event.type === 'pay')
  const costBits = []
  const describePay = (label, info) => {
    const parts = []
    if (info.discounted) parts.push(`卡費 ${info.baseCost}→${info.cardCost}`)
    else if (info.cardCost) parts.push(`卡費 ${info.cardCost}`)
    if (info.skillOnly) parts.push('只使用技能')
    if (info.skillEnergy) parts.push(`技能 ${info.skillEnergy}`)
    if (info.skillHp) parts.push(`技能扣血 ${info.skillHp}`)
    if (info.gained) parts.push(`發呆 +${info.gained} 能量`)
    if (info.skillOnly && !info.gained) parts.push('不加能量')
    if (!parts.length) parts.push('無消耗')
    costBits.push(`${label}${parts.join('、')}`)
  }
  describePay('你', pay.player)
  describePay('對手', pay.ai)
  lines.push(`消耗與回能：${costBits.join('；')}。`)

  const mods = exchange.events.find((event) => event.type === 'mods')
  if (mods.player.heal || mods.ai.heal) {
    const bits = []
    if (mods.player.heal) bits.push(`你回復 ${mods.player.heal} 點血量`)
    if (mods.ai.heal) bits.push(`對手回復 ${mods.ai.heal} 點血量`)
    lines.push(`聖光祝禱：${bits.join('，')}。`)
  }

  const damage = exchange.events.find((event) => event.type === 'damage')
  lines.push(`攻防結算：你受到 ${damage.toPlayer} 點傷害，對手受到 ${damage.toAi} 點傷害。`)

  const reflect = exchange.events.find((event) => event.type === 'reflect')
  if (reflect.toPlayer || reflect.toAi) {
    const bits = []
    if (reflect.toPlayer) bits.push('你受到 1 點荊棘穿透傷害')
    if (reflect.toAi) bits.push('對手受到 1 點荊棘穿透傷害')
    lines.push(`荊棘力場：${bits.join('，')}。`)
  }
  const stabLine = (who, target, info) => {
    if (!info) return
    const guess = CARDS[info.guess]?.name || info.guess
    if (info.hit) {
      const refund = info.gained ? `${who}回復 ${info.gained} 能量` : `${who}能量已達上限`
      lines.push(`暗影背刺：${who}猜中「${guess}」，${target}受到 ${info.damage} 點穿透傷害，${refund}。`)
    }
    else lines.push(`暗影背刺：${who}猜「${guess}」，沒有猜中。`)
  }
  stabLine('你', '對手', reflect.playerBackstab)
  stabLine('對手', '你', reflect.aiBackstab)

  if (exchange.outcome === 'victory') lines.push('勝負：你獲勝。')
  else if (exchange.outcome === 'defeat') lines.push('勝負：你落敗。')
  else if (exchange.outcome === 'draw') lines.push('勝負：平手。')
  return lines
}

export function applyActions(state, playerAction, aiAction, rng, options = {}) {
  const advance = options.advance !== false
  const exchange = resolveExchange(state, playerAction, aiAction)
  const turn = state.turn
  if (!state.publicHistory) state.publicHistory = []
  state.publicHistory.push({
    turn,
    playerCard: playerAction.cardId || null,
    playerSkill: Boolean(playerAction.skill),
    playerTarget: playerAction.targetId || null,
    aiCard: aiAction.cardId || null,
    aiSkill: Boolean(aiAction.skill),
    aiTarget: aiAction.targetId || null,
  })
  copyResolved(state.player, exchange.player)
  copyResolved(state.ai, exchange.ai)
  state.log.push(...formatExchangeLog(turn, state.player.heroId, state.ai.heroId, exchange))

  if (exchange.outcome) {
    state.phase = 'gameover'
    state.outcome = exchange.outcome
    state.turnNotice = ''
    return { state, exchange, reveal: false, aiAction: exchange.aiAction }
  }

  if (!advance) {
    state.turnNotice = ''
    return { state, exchange, reveal: false, aiAction: exchange.aiAction }
  }

  let reveal = false
  if (turn === 1) {
    state.isRevealed = true
    reveal = true
    state.log.push('第 1 回合結束，雙方身分揭露。主動技能自第 2 回合起解鎖。')
  }

  state.player.hand = []
  state.ai.hand = []
  state.turn += 1
  beginTurn(state, rng)
  return { state, exchange, reveal, aiAction: exchange.aiAction }
}

/** 不含角色技能的基礎對撞損益。發呆的能量消耗記為 -1。 */
export function baseExchangeDelta(playerCardId, aiCardId) {
  const player = CARDS[playerCardId]
  const ai = CARDS[aiCardId]
  const toAi = Math.max(0, player.attack - ai.defense)
  const toPlayer = Math.max(0, ai.attack - player.defense)
  const spend = (card) => (card.id === 'C05' ? -1 : card.cost)
  return { hp: toAi - toPlayer, energy: spend(ai) - spend(player) }
}

export function cheapestPlayable(hand, heroId, energy, turn) {
  const affordable = hand.filter((id) => adjustedCost(heroId, id, turn) <= energy)
  affordable.sort((a, b) => adjustedCost(heroId, a, turn) - adjustedCost(heroId, b, turn) || a.localeCompare(b))
  return affordable[0] || null
}
