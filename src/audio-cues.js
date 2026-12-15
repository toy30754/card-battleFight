/**
 * 音效與配樂的純對應。不建立 AudioContext，node 測試可以直接呼叫。
 * 觸發以音檔索引為準：M01–M04 循環，M05–M07 單次；S01–S29 對到操作與六步結算。
 * 配樂增益約為音效的 0.55，對應規格裡 BGM 比 SFX 更安靜的混音。
 */

import { isPassiveTurn } from './engine.js'

export const MUSIC_GAIN = 0.55
export const SFX_GAIN = 1

export const SFX = {
  S01: { id: 'S01', file: 'sfx_ui_hero_select', mp3: './assets/audio/sfx/sfx_ui_hero_select.mp3' },
  S02: { id: 'S02', file: 'sfx_ui_start_match', mp3: './assets/audio/sfx/sfx_ui_start_match.mp3' },
  S03: { id: 'S03', file: 'sfx_ui_card_select', mp3: './assets/audio/sfx/sfx_ui_card_select.mp3' },
  S04: { id: 'S04', file: 'sfx_ui_card_deselect', mp3: './assets/audio/sfx/sfx_ui_card_deselect.mp3' },
  S05: { id: 'S05', file: 'sfx_ui_skill_toggle', mp3: './assets/audio/sfx/sfx_ui_skill_toggle.mp3' },
  S06: { id: 'S06', file: 'sfx_ui_confirm', mp3: './assets/audio/sfx/sfx_ui_confirm.mp3' },
  S07: { id: 'S07', file: 'sfx_ui_error', mp3: './assets/audio/sfx/sfx_ui_error.mp3' },
  S08: { id: 'S08', file: 'sfx_ui_panel', mp3: './assets/audio/sfx/sfx_ui_panel.mp3' },
  S09: { id: 'S09', file: 'sfx_turn_draw', mp3: './assets/audio/sfx/sfx_turn_draw.mp3' },
  S10: { id: 'S10', file: 'sfx_turn_energy_gain', mp3: './assets/audio/sfx/sfx_turn_energy_gain.mp3' },
  S11: { id: 'S11', file: 'sfx_turn_energy_cap', mp3: './assets/audio/sfx/sfx_turn_energy_cap.mp3' },
  S12: { id: 'S12', file: 'sfx_card_flip', mp3: './assets/audio/sfx/sfx_card_flip.mp3' },
  S13: { id: 'S13', file: 'sfx_blind_reveal', mp3: './assets/audio/sfx/sfx_blind_reveal.mp3' },
  S14: { id: 'S14', file: 'sfx_card_c01_light', mp3: './assets/audio/sfx/sfx_card_c01_light.mp3' },
  S15: { id: 'S15', file: 'sfx_card_c02_heavy', mp3: './assets/audio/sfx/sfx_card_c02_heavy.mp3' },
  S16: { id: 'S16', file: 'sfx_card_c03_guard', mp3: './assets/audio/sfx/sfx_card_c03_guard.mp3' },
  S17: { id: 'S17', file: 'sfx_card_c04_counter', mp3: './assets/audio/sfx/sfx_card_c04_counter.mp3' },
  S18: { id: 'S18', file: 'sfx_card_c05_idle', mp3: './assets/audio/sfx/sfx_card_c05_idle.mp3' },
  S19: { id: 'S19', file: 'sfx_hit_light', mp3: './assets/audio/sfx/sfx_hit_light.mp3' },
  S20: { id: 'S20', file: 'sfx_hit_heavy', mp3: './assets/audio/sfx/sfx_hit_heavy.mp3' },
  S21: { id: 'S21', file: 'sfx_block_full', mp3: './assets/audio/sfx/sfx_block_full.mp3' },
  S22: { id: 'S22', file: 'sfx_armor_break', mp3: './assets/audio/sfx/sfx_armor_break.mp3' },
  S23: { id: 'S23', file: 'sfx_skill_h01_berserk', mp3: './assets/audio/sfx/sfx_skill_h01_berserk.mp3' },
  S24: { id: 'S24', file: 'sfx_skill_h02_paladin', mp3: './assets/audio/sfx/sfx_skill_h02_paladin.mp3' },
  S25: { id: 'S25', file: 'sfx_skill_h03_thief_seal', mp3: './assets/audio/sfx/sfx_skill_h03_thief_seal.mp3' },
  S26: { id: 'S26', file: 'sfx_skill_h03_seal_cancel', mp3: './assets/audio/sfx/sfx_skill_h03_seal_cancel.mp3' },
  S27: { id: 'S27', file: 'sfx_skill_h04_chrono', mp3: './assets/audio/sfx/sfx_skill_h04_chrono.mp3' },
  S28: { id: 'S28', file: 'sfx_skill_h05_thorn_aura', mp3: './assets/audio/sfx/sfx_skill_h05_thorn_aura.mp3' },
  S29: { id: 'S29', file: 'sfx_skill_h05_thorn_reflect', mp3: './assets/audio/sfx/sfx_skill_h05_thorn_reflect.mp3' },
}

export const MUSIC = {
  M01: {
    id: 'M01',
    file: 'bgm_hero_select',
    loop: true,
    ogg: './assets/audio/music/bgm_hero_select.ogg',
    mp3: './assets/audio/music/bgm_hero_select.mp3',
  },
  M02: {
    id: 'M02',
    file: 'bgm_battle_blind',
    loop: true,
    ogg: './assets/audio/music/bgm_battle_blind.ogg',
    mp3: './assets/audio/music/bgm_battle_blind.mp3',
  },
  M03: {
    id: 'M03',
    file: 'bgm_battle_skill',
    loop: true,
    ogg: './assets/audio/music/bgm_battle_skill.ogg',
    mp3: './assets/audio/music/bgm_battle_skill.mp3',
  },
  M04: {
    id: 'M04',
    file: 'bgm_battle_climax',
    loop: true,
    ogg: './assets/audio/music/bgm_battle_climax.ogg',
    mp3: './assets/audio/music/bgm_battle_climax.mp3',
  },
  M05: { id: 'M05', file: 'jingle_victory', loop: false, mp3: './assets/audio/music/jingle_victory.mp3' },
  M06: { id: 'M06', file: 'jingle_defeat', loop: false, mp3: './assets/audio/music/jingle_defeat.mp3' },
  M07: { id: 'M07', file: 'jingle_draw', loop: false, mp3: './assets/audio/music/jingle_draw.mp3' },
}

export const CARD_CUES = {
  C01: 'S14',
  C02: 'S15',
  C03: 'S16',
  C04: 'S17',
  C05: 'S18',
}

/** 舊合成音效名稱仍可呼叫，改接到對應的音檔。 */
const LEGACY = {
  select: 'S03',
  confirm: 'S06',
  hit: 'S20',
  heal: 'S24',
  reflect: 'S29',
  seal: 'S25',
  reveal: 'S13',
  victory: 'M05',
  defeat: 'M06',
  draw: 'M07',
}

const PANEL_ACTIONS = new Set([
  'rules',
  'close-rules',
  'rules-jump',
  'settings',
  'close-settings',
  'log',
  'skip',
  'open-seal',
  'close-seal',
  'hero-info',
  'close-skill-info',
])

export const RESOLUTION_STEPS = ['show', 'pay', 'mods', 'damage', 'reflect', 'status']

export function resolveCue(name) {
  if (!name) return null
  if (LEGACY[name]) return LEGACY[name]
  if (SFX[name] || MUSIC[name]) return name
  return null
}

export function isMusicCue(id) {
  return Boolean(MUSIC[id])
}

export function catalogUrls() {
  const urls = []
  for (const item of Object.values(SFX)) urls.push(item.mp3)
  for (const item of Object.values(MUSIC)) {
    if (item.ogg) urls.push(item.ogg)
    if (item.mp3) urls.push(item.mp3)
  }
  return urls
}

/**
 * 介面操作 → 音效。rejected 代表這次動作不被規則允許。
 * deselect 是再點已選的手牌；arm 是影賊第一次指定預測並武裝技能。
 */
export function uiCue(action, detail = {}) {
  if (PANEL_ACTIONS.has(action)) return 'S08'
  if (action === 'pick') return 'S01'
  if (action === 'start' || action === 'again') return 'S02'
  if (action === 'card') return detail.deselect ? 'S04' : 'S03'
  if (action === 'skill') return detail.rejected ? 'S07' : 'S05'
  if (action === 'confirm') return detail.rejected ? 'S07' : 'S06'
  if (action === 'seal') return detail.arm ? 'S05' : 'S03'
  if (action === 'reveal') return 'S13'
  if (action === 'error') return 'S07'
  return null
}

export function noteClimax(latched, playerHp, aiHp) {
  return Boolean(latched) || playerHp <= 3 || aiHp <= 3
}

/** 選角 M01、盲局 M02、技能戰 M03、任一方 ≤3 血後鎖在 M04、結算短樂 M05–M07。 */
export function musicTrackFor({ screen, turn, playerHp, aiHp, climax, outcome }) {
  if (outcome === 'victory') return 'M05'
  if (outcome === 'defeat') return 'M06'
  if (outcome === 'draw') return 'M07'
  if (screen !== 'battle') return 'M01'
  if (climax || playerHp <= 3 || aiHp <= 3) return 'M04'
  if ((turn || 1) <= 1) return 'M02'
  return 'M03'
}

/**
 * 演出進行中先不要切結算短樂，讓血量打到 3 以下時先交叉淡入 M04。
 * 回傳的 climax 一旦為真就保持，回血不會退回 M03。
 */
export function musicForView(view) {
  const climax = noteClimax(view.climax, view.playerHp, view.aiHp)
  const track = musicTrackFor({
    screen: view.screen || 'select',
    turn: view.turn,
    playerHp: view.playerHp,
    aiHp: view.aiHp,
    climax,
    outcome: view.presenting ? null : (view.outcome || null),
  })
  return { track, climax }
}

/** 回合開始：發牌，第 2 回合起回能或溢能，第 3/6/9 回合的被動技能。 */
export function turnStartCues(state) {
  const turn = state.turn
  const notice = state.turnNotice || ''
  const cues = ['S09']
  if (turn >= 2) cues.push(notice.includes('被捨棄') ? 'S11' : 'S10')
  if (isPassiveTurn(turn)) {
    const heroes = [state.player?.heroId, state.ai?.heroId]
    if (heroes.includes('H04')) cues.push('S27')
    if (heroes.includes('H05')) cues.push('S28')
  }
  return cues
}

/** 有攻擊但傷害 0 是完全格擋；沒有攻擊就不播格擋。1 點輕擊，其餘重創。 */
export function strikeCue(attack, damage) {
  if (!(attack > 0)) return null
  if (!(damage > 0)) return 'S21'
  if (damage === 1) return 'S19'
  return 'S20'
}

function eventOf(exchange, type) {
  return exchange.events.find((item) => item.type === type)
}

/**
 * 依六步結算排出音效。同一步的陣列由播放器依序錯開，
 * 破防在命中的前一步，重擊揮空與重創命中分屬翻牌與攻防。
 * 主動技能即使搭配發呆、防禦牌，或完全不打出卡牌，仍會在它生效的那一步出聲。
 * 只使用技能的那一方沒有出牌聲；雙方都沒出牌時也不播翻牌聲。
 */
export function resolutionCues(exchange) {
  const show = eventOf(exchange, 'show')
  const pay = eventOf(exchange, 'pay')
  const mods = eventOf(exchange, 'mods')
  const damage = eventOf(exchange, 'damage')
  const reflect = eventOf(exchange, 'reflect')
  const status = eventOf(exchange, 'status')
  const playerCard = show?.playerCard ?? exchange.playerAction?.cardId ?? null
  const aiCard = show?.aiCard ?? exchange.aiAction?.cardId ?? null
  const showSounds = []
  if (playerCard || aiCard) showSounds.push('S12')
  if (CARD_CUES[playerCard]) showSounds.push(CARD_CUES[playerCard])
  if (CARD_CUES[aiCard]) showSounds.push(CARD_CUES[aiCard])

  const paySounds = []
  if (pay?.player?.skillHp > 0) paySounds.push('S23')
  if (pay?.ai?.skillHp > 0) paySounds.push('S23')

  const modSounds = []
  if (mods?.player?.pierce > 0) modSounds.push('S22')
  if (mods?.ai?.pierce > 0) modSounds.push('S22')
  if ((mods?.player?.heal || 0) > 0 || (mods?.ai?.heal || 0) > 0) modSounds.push('S24')

  const damageSounds = [strikeCue(damage?.aiAttack, damage?.toPlayer), strikeCue(damage?.playerAttack, damage?.toAi)]
    .filter(Boolean)

  const reflectSounds = []
  if ((reflect?.toPlayer || 0) > 0) reflectSounds.push('S29')
  if ((reflect?.toAi || 0) > 0) reflectSounds.push('S29')
  // 暗影背刺在步驟 ④ 生效：施放就播影賊技能聲（猜中或猜錯都播）。
  if (reflect?.playerBackstab) reflectSounds.push('S25')
  if (reflect?.aiBackstab) reflectSounds.push('S25')

  let statusSounds = []
  if (status?.cancelled) statusSounds = ['S26']
  else {
    // 舊封印音效留在狀態步；暗影背刺改在步驟 ④ 播放。
    if (status?.playerGuarantee) statusSounds.push('S25')
    if (status?.aiGuarantee) statusSounds.push('S25')
  }

  return {
    show: showSounds,
    pay: paySounds,
    mods: modSounds,
    damage: damageSounds,
    reflect: reflectSounds,
    status: statusSounds,
  }
}
