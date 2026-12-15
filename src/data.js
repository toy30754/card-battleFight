/**
 * 《單機回合制卡牌對戰》企畫書 v0.2 的靜態資料。
 * 角色 ID 以企畫書 5.2 表為準：
 * H01 狂戰士、H02 聖騎士、H03 影賊、H04 時空法師、H05 荊棘守衛。
 */

export const MAX_HP = 10
export const MAX_ENERGY = 10
export const START_HP = 10
export const START_ENERGY = 4

export const CARDS = {
  C01: {
    id: 'C01',
    name: '輕擊',
    cost: 1,
    energyGain: 0,
    attack: 1,
    defense: 0,
    isAttackCard: true,
    effect: '無',
    blurb: '零損耗試探，穩定壓血',
  },
  C02: {
    id: 'C02',
    name: '重擊',
    cost: 3,
    energyGain: 0,
    attack: 3,
    defense: 0,
    isAttackCard: true,
    effect: '無',
    blurb: '高費爆發，重創發呆',
  },
  C03: {
    id: 'C03',
    name: '大防禦',
    cost: 1,
    energyGain: 0,
    attack: 0,
    defense: 3,
    isAttackCard: false,
    effect: '無',
    blurb: '1 費克重擊，殘血保命',
  },
  C04: {
    id: 'C04',
    name: '反擊架勢',
    cost: 2,
    energyGain: 0,
    attack: 1,
    defense: 1,
    isAttackCard: true,
    effect: '無',
    blurb: '攻防一體，專克輕擊',
  },
  C05: {
    id: 'C05',
    name: '發呆',
    cost: 0,
    energyGain: 1,
    attack: 0,
    defense: 0,
    isAttackCard: false,
    effect: '能量 +1',
    blurb: '承擔挨打，快速蓄能',
  },
}

export const CARD_LIST = ['C01', 'C02', 'C03', 'C04', 'C05'].map((id) => CARDS[id])

/** 影賊【暗影背刺】可猜的牌：五種基礎牌（含發呆）5 選 1。SEALABLE_IDS 是舊名別名。 */
export const SEALABLE_IDS = ['C01', 'C02', 'C03', 'C04', 'C05']
export const GUESS_IDS = SEALABLE_IDS
/** 暗影背刺：猜中時的穿透傷害與回能。 */
export const BACKSTAB_DAMAGE = 2
export const BACKSTAB_ENERGY = 1

export const HEROES = {
  H01: {
    id: 'H01',
    name: '狂戰士',
    role: '爆發破防',
    triggerType: 'ACTIVE_HP',
    skillName: '燃血破擊',
    skillDesc: '限搭配攻擊類牌（輕擊、重擊、反擊架勢）。本回合攻擊力 +1，且無視對手 1 點防禦。',
    energyCost: 0,
    hpCost: 1,
    cooldown: 2,
    passiveEvery: 0,
    requiresAttackCard: true,
    quote: '以血換破防，一擊定乾坤。',
    reaction: '原來是狂戰士…這股殺氣藏不住。',
    costLabel: '扣 1 血 · CD 2',
  },
  H02: {
    id: 'H02',
    name: '聖騎士',
    role: '續航反打',
    triggerType: 'ACTIVE_ENERGY',
    skillName: '聖光祝禱',
    skillDesc: '於傷害結算前回復 2 點血量（不可超過上限 10）。',
    energyCost: 3,
    hpCost: 0,
    cooldown: 3,
    passiveEvery: 0,
    requiresAttackCard: false,
    quote: '聖光續航，把血線拉回來。',
    reaction: '原來是聖騎士…',
    costLabel: '3 能量 · CD 3',
  },
  H03: {
    id: 'H03',
    name: '影賊',
    role: '控場讀心',
    triggerType: 'ACTIVE_ENERGY',
    skillName: '暗影背刺',
    skillDesc: '預測對手本回合打出的牌（5 選 1，含發呆）。猜中時在攻防之後造成 2 點穿透傷害（無視防禦），並回復 1 能量。猜錯，或對手沒有出牌，則沒有效果。',
    energyCost: 1,
    hpCost: 0,
    cooldown: 2,
    passiveEvery: 0,
    requiresAttackCard: false,
    quote: '讀你這一手，從影子裡刺過去。',
    reaction: '原來是影賊…出牌別被讀到。',
    costLabel: '1 能量 · CD 2',
  },
  H04: {
    id: 'H04',
    name: '時空法師',
    role: '減費節奏',
    triggerType: 'PASSIVE_TURN',
    skillName: '時光折躍',
    skillDesc: '第 3、6、9… 回合，本回合手牌中所有卡牌的能量消耗 -1（最低降至 0）。',
    energyCost: 0,
    hpCost: 0,
    cooldown: 0,
    passiveEvery: 3,
    requiresAttackCard: false,
    quote: '每三回合，費用為我折腰。',
    reaction: '原來是時空法師…第 3 回合要小心。',
    costLabel: '每 3 回合被動',
  },
  H05: {
    id: 'H05',
    name: '荊棘守衛',
    role: '防禦反傷',
    triggerType: 'PASSIVE_TURN',
    skillName: '荊棘力場',
    skillDesc: '第 3、6、9… 回合自動獲得 +1 防禦；若對手本回合出牌具攻擊力且你未受任何傷害，反彈 1 點穿透傷害。',
    energyCost: 0,
    hpCost: 0,
    cooldown: 0,
    passiveEvery: 3,
    requiresAttackCard: false,
    quote: '攻不破的人，會被刺回來。',
    reaction: '原來是荊棘守衛…硬碰硬會吃虧。',
    costLabel: '每 3 回合被動',
  },
}

export const HERO_LIST = ['H01', 'H02', 'H03', 'H04', 'H05'].map((id) => HEROES[id])

/** 企畫書 4.2 的損益矩陣（玩家視角，血量淨差 / 能量淨差）。測試會再用公式覆核。 */
export const MATCHUP_TABLE = {
  C01: { C01: [0, 0], C02: [-2, 2], C03: [0, 0], C04: [-1, 1], C05: [1, -2] },
  C02: { C01: [2, -2], C02: [0, 0], C03: [0, -2], C04: [1, -1], C05: [3, -4] },
  C03: { C01: [0, 0], C02: [0, 2], C03: [0, 0], C04: [0, 1], C05: [0, -2] },
  C04: { C01: [1, -1], C02: [-1, 1], C03: [0, -1], C04: [0, 0], C05: [1, -3] },
  C05: { C01: [-1, 2], C02: [-3, 4], C03: [0, 2], C04: [-1, 3], C05: [0, 0] },
}
